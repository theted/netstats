import * as THREE from 'three';
import { mesh } from 'topojson-client';
import { FAR_SIDE_GLSL, farSide } from './far-side.ts';
import { lonLatToVec3 } from './geo.ts';
import { landTexture, type World } from './land.ts';
import { subsolar } from './sun.ts';
import { ACCENT } from '../theme.ts';

/**
 * The globe itself: an earth lit by the sun as it stands now, so one side is in daylight and the
 * other in night, with coastlines, borders, a sparse graticule, a thin atmosphere and a beacon at
 * home. Everything is drawn in the group's frame, so rotating the group turns all of it, arcs
 * included.
 *
 * A solid globe hides the arcs behind it with the depth buffer. A translucent one writes no depth,
 * and arcs and pulses instead dim where the globe is in the way (see far-side.ts).
 */
export class Globe {
  readonly group = new THREE.Group();
  private readonly home = new THREE.Vector3(0, 0, 1);
  private readonly beacon: THREE.Points;
  private readonly beaconMaterial: THREE.ShaderMaterial;
  private readonly sun = { value: new THREE.Vector3(1, 0, 0) };
  private readonly landMap: { value: THREE.Texture | null } = { value: null };
  private land: THREE.LineSegments[] = [];
  private sunAt = -Infinity;
  /** Motion is reduced: home's ring holds still. */
  still = false;

  constructor(translucent: boolean) {
    this.group.add(earth(translucent, this.sun, this.landMap), halo(), graticule());

    this.beaconMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uColor: { value: ACCENT }, uPixelRatio: { value: 1 }, uFarSide: farSide },
      vertexShader: /* glsl */ `
        ${FAR_SIDE_GLSL}
        uniform float uPixelRatio;
        varying float vShade;
        void main() {
          vShade = farSideShade(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 46.0 * uPixelRatio;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uColor;
        varying float vShade;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float core = exp(-r * r * 160.0);
          // A ring that leaves home every two seconds and fades as it widens.
          float phase = fract(uTime * 0.5);
          float ring = exp(-pow((r - phase) * 18.0, 2.0)) * (1.0 - phase);
          float a = (core * 1.4 + ring * 0.7) * vShade;
          if (a < 0.003) discard;
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 1], 3));
    this.beacon = new THREE.Points(g, this.beaconMaterial);
    this.beacon.renderOrder = 3;
    this.beacon.visible = false; // until it is known where home is
    this.group.add(this.beacon);
  }

  /**
   * Loads continents, coastlines and borders, in place of any loaded before, painting the
   * continents on a map textureWidth wide. The globe is usable before they arrive.
   */
  async loadLand(url: string, textureWidth: number) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    const topo = (await response.json()) as World;
    this.landMap.value?.dispose();
    this.landMap.value = landTexture(topo, textureWidth);
    const coast = mesh(topo, topo.objects.land);
    const borders = mesh(topo, topo.objects.countries, (a, b) => a !== b);
    for (const old of this.land) {
      this.group.remove(old);
      old.geometry.dispose();
      (old.material as THREE.Material).dispose();
    }
    this.land = [lines(coast.coordinates, 1.0015, 0.32), lines(borders.coordinates, 1.0012, 0.12)];
    this.group.add(...this.land);
  }

  setHome(lon: number, lat: number) {
    lonLatToVec3(lon, lat, 1.004, this.home);
    const pos = this.beacon.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, this.home.x, this.home.y, this.home.z);
    pos.needsUpdate = true;
    this.beacon.visible = true;
  }

  update(time: number, pixelRatio: number) {
    // A quarter of the way through its cycle the ring stands clear of the dot. A cycle is two seconds.
    this.beaconMaterial.uniforms.uTime.value = this.still ? 0.5 : time % 2;
    // The sun moves a quarter of a degree a minute.
    const now = Date.now();
    if (Math.abs(now - this.sunAt) > 60_000) {
      this.sunAt = now;
      const { lat, lon } = subsolar(now);
      lonLatToVec3(lon, lat, 1, this.sun.value);
    }
    this.beaconMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }
}

/** Sea and land, by night and by day, as the eye sees them. */
const EARTH = {
  seaNight: new THREE.Color('#08101b'),
  landNight: new THREE.Color('#192634'),
  seaDay: new THREE.Color('#12304a'),
  landDay: new THREE.Color('#3b586a'),
};

/**
 * The body. Daylight is where the sun is overhead or above the horizon, with a soft edge for
 * twilight, faintly tinted with the accent. Solid, it writes depth and hides everything behind it.
 * Translucent, it writes none, and is drawn first so all the lines land on top of it.
 */
const earth = (translucent: boolean, sun: { value: THREE.Vector3 }, land: { value: THREE.Texture | null }) => {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uRim: { value: ACCENT },
      uSun: sun,
      uLand: land,
      uSeaNight: { value: EARTH.seaNight },
      uLandNight: { value: EARTH.landNight },
      uSeaDay: { value: EARTH.seaDay },
      uLandDay: { value: EARTH.landDay },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vSurface;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vUv = uv;
        vSurface = position;
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uRim, uSun, uSeaNight, uLandNight, uSeaDay, uLandDay;
      uniform sampler2D uLand;
      varying vec2 vUv;
      varying vec3 vSurface;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float land = texture2D(uLand, vUv).r;
        float height = dot(normalize(vSurface), uSun); // the sine of the sun's height here
        float day = smoothstep(-0.1, 0.18, height);
        vec3 color = mix(mix(uSeaNight, uLandNight, land), mix(uSeaDay, uLandDay, land), day);
        color += uRim * 0.025 * exp(-height * height * 90.0);
        float facing = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        color *= 0.55 + 0.45 * sqrt(facing);
        color += uRim * pow(1.0 - facing, 4.0) * (0.04 + 0.16 * day);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }`,
    depthWrite: !translucent,
    // Pushed back a hair so lines drawn just above the surface never fight it for depth.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), material);
  body.renderOrder = -1;
  return body;
};

/** A soft glow just outside the limb. */
const halo = () => {
  const material = new THREE.ShaderMaterial({
    // Its own far-side value, always 0: through a translucent globe the halo's back would wash the
    // whole disc. It only ever glows outside the limb.
    uniforms: { uColor: { value: ACCENT }, uFarSide: { value: 0 } },
    vertexShader: /* glsl */ `
      ${FAR_SIDE_GLSL}
      varying vec3 vNormal;
      varying vec3 vView;
      varying float vShade;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        vShade = farSideShade(position);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec3 vNormal;
      varying vec3 vView;
      varying float vShade;
      void main() {
        float f = dot(normalize(vNormal), normalize(vView));
        float a = pow(clamp(-f, 0.0, 1.0), 2.5) * 0.1 * vShade;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return new THREE.Mesh(new THREE.SphereGeometry(1.14, 64, 48), material);
};

const lineMaterial = (opacity: number) => {
  return new THREE.ShaderMaterial({
    // Lines never show through the earth: far coastlines would read as this side's.
    uniforms: { uColor: { value: ACCENT }, uOpacity: { value: opacity }, uFarSide: { value: 0 } },
    vertexShader: /* glsl */ `
      ${FAR_SIDE_GLSL}
      varying float vShade;
      void main() {
        vShade = farSideShade(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vShade;
      void main() {
        gl_FragColor = vec4(uColor, uOpacity * vShade);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
};

/**
 * Line strings in lon/lat as segments on the sphere. Long edges are split along the great circle,
 * so a straight run in the data bends with the surface instead of cutting under it.
 */
const lines = (strings: number[][][], radius: number, opacity: number) => {
  const positions: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (const line of strings) {
    for (let i = 1; i < line.length; i++) {
      lonLatToVec3(line[i - 1][0], line[i - 1][1], 1, a);
      lonLatToVec3(line[i][0], line[i][1], 1, b);
      const steps = Math.max(1, Math.ceil(a.angleTo(b) / THREE.MathUtils.degToRad(2)));
      p.copy(a);
      for (let s = 1; s <= steps; s++) {
        slerpUnit(a, b, s / steps, q);
        positions.push(p.x * radius, p.y * radius, p.z * radius, q.x * radius, q.y * radius, q.z * radius);
        p.copy(q);
      }
    }
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const segs = new THREE.LineSegments(g, lineMaterial(opacity));
  segs.renderOrder = 1;
  return segs;
};

/** Parallels and meridians every 30°, very faint. */
const graticule = () => {
  const strings: number[][][] = [];
  for (let lat = -60; lat <= 60; lat += 30) {
    const s: number[][] = [];
    for (let lon = -180; lon <= 180; lon += 2) s.push([lon, lat]);
    strings.push(s);
  }
  for (let lon = -180; lon < 180; lon += 30) {
    const s: number[][] = [];
    for (let lat = -88; lat <= 88; lat += 2) s.push([lon, lat]);
    strings.push(s);
  }
  return lines(strings, 1.0008, 0.05);
};

const slerpUnit = (a: THREE.Vector3, b: THREE.Vector3, t: number, out: THREE.Vector3) => {
  const omega = a.angleTo(b);
  if (omega < 1e-6) return out.copy(a);
  const s = Math.sin(omega);
  return out
    .copy(a)
    .multiplyScalar(Math.sin((1 - t) * omega) / s)
    .addScaledVector(b, Math.sin(t * omega) / s);
};
