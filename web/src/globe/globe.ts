import * as THREE from 'three';
import { mesh } from 'topojson-client';
import { ACCENT } from '../theme.ts';
import { Countries } from './countries.ts';
import { earth, halo } from './earth.ts';
import { FAR_SIDE_GLSL, farSide } from './far-side.ts';
import { lonLatToVec3 } from './geo.ts';
import { landTexture, type World } from './land.ts';
import { graticule, lines } from './lines.ts';
import { subsolar } from './sun.ts';

/** Time constant, in seconds, of an outline coming and going. */
const OUTLINE_TAU = 0.08;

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
  private land: ReturnType<typeof lines>[] = [];
  private sunAt = -Infinity;
  private countries: Countries | null = null;
  /** The country picked out, and its outline on the globe, which outlasts it while it fades. */
  private picked: string | null = null;
  private outlined: { cc: string; lines: ReturnType<typeof lines> } | null = null;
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
      old.material.dispose();
    }
    this.land = [lines(coast.coordinates, 1.0015, 0.32), lines(borders.coordinates, 1.0012, 0.12)];
    this.group.add(...this.land);
    this.countries = new Countries(topo);
  }

  /** The country at a place, once the map has arrived. */
  countryAt(lon: number, lat: number) {
    return this.countries?.at(lon, lat) ?? null;
  }

  /** Draws the outline of one country brightly; null lets it fade. */
  pick(cc: string | null) {
    this.picked = cc;
    if (!cc || !this.countries || cc === this.outlined?.cc) return;
    this.dropOutline();
    this.outlined = { cc, lines: lines(this.countries.outline(cc), 1.002, 0) };
    this.group.add(this.outlined.lines);
  }

  private dropOutline() {
    if (!this.outlined) return;
    this.group.remove(this.outlined.lines);
    this.outlined.lines.geometry.dispose();
    this.outlined.lines.material.dispose();
    this.outlined = null;
  }

  setHome(lon: number, lat: number) {
    lonLatToVec3(lon, lat, 1.004, this.home);
    const pos = this.beacon.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, this.home.x, this.home.y, this.home.z);
    pos.needsUpdate = true;
    this.beacon.visible = true;
  }

  update(dt: number, time: number, pixelRatio: number) {
    if (this.outlined) {
      const { uOpacity } = this.outlined.lines.material.uniforms;
      const lit = this.picked === this.outlined.cc ? 1 : 0;
      uOpacity.value += (lit - uOpacity.value) * (1 - Math.exp(-dt / OUTLINE_TAU));
      if (!lit && uOpacity.value < 0.01) this.dropOutline();
    }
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
