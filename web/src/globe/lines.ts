import * as THREE from 'three';
import { ACCENT } from '../theme.ts';
import { FAR_SIDE_GLSL } from './far-side.ts';
import { lonLatToVec3 } from './geo.ts';

const lineMaterial = (opacity: number) =>
  new THREE.ShaderMaterial({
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

/**
 * Line strings in lon/lat as segments on the sphere. Long edges are split along the great circle,
 * so a straight run in the data bends with the surface instead of cutting under it.
 */
export const lines = (strings: number[][][], radius: number, opacity: number) => {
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
export const graticule = () => {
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
