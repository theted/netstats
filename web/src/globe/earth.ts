import * as THREE from 'three';
import { ACCENT } from '../theme.ts';
import { FAR_SIDE_GLSL } from './far-side.ts';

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
export const earth = (translucent: boolean, sun: { value: THREE.Vector3 }, land: { value: THREE.Texture | null }) => {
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
export const halo = () => {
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
