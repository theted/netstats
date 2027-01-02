import * as THREE from 'three';
import { ACCENT, DOWN_COLOR, UP_COLOR } from '../theme.ts';
import { ARC_GLSL, flightPath } from './arc-shader.ts';
import { FAR_SIDE_GLSL, farSide } from './far-side.ts';

/** How solid an arc is at rest. Its colour says which way most of its traffic goes. */
const ARC_OPACITY = 0.72;
/** Quads along each arc. */
export const SEGMENTS = 64;

/** What the arcs themselves are drawn with: ribbons whose shape the vertex shader reads from the arc texture. */
export const ribbonMaterial = (texture: THREE.Texture) => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uArcs: { value: texture },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uPixelRatio: { value: 1 },
      uUp: { value: UP_COLOR },
      uDown: { value: DOWN_COLOR },
      uOpacity: { value: ARC_OPACITY },
      uFarSide: farSide,
      uFlight: flightPath,
    },
    vertexShader: /* glsl */ `
      ${ARC_GLSL}
      ${FAR_SIDE_GLSL}
      // position packs (slot, t, side) rather than a point: the shader makes the point.
      uniform vec2 uResolution;
      uniform float uPixelRatio;
      varying float vSide;
      varying float vHalf;
      varying float vShare;
      varying float vAlpha;
      varying float vHighlight;
      varying float vShade;
      void main() {
        int i = int(position.x + 0.5);
        vec4 meta = arcMeta(i);
        if (meta.y < 0.002) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // every vertex of the slot lands here: nothing drawn
          return;
        }
        // Vertices past the drawn fraction pile up on its end, so the arc grows out from home.
        float t = min(position.y, meta.x);
        float dt = 1.0 / ${SEGMENTS}.0;
        float t2 = t + dt <= 1.0 ? t + dt : t - dt;
        mat4 mvp = projectionMatrix * modelViewMatrix;
        vec3 p = arcPoint(i, t);
        vec4 c = mvp * vec4(p, 1.0);
        vec4 c2 = mvp * vec4(arcPoint(i, t2), 1.0);
        vec2 d = (c2.xy / c2.w - c.xy / c.w) * uResolution * sign(t2 - t);
        vec2 dir = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
        vec4 style = arcStyle(i);
        // Half the width, and a pixel to soften the edge in.
        vHalf = (style.x * 0.5 + meta.z) * uPixelRatio + 1.0;
        vShare = style.y;
        c.xy += vec2(-dir.y, dir.x) * position.z * vHalf / uResolution * 2.0 * c.w;
        gl_Position = c;
        vSide = position.z;
        vAlpha = meta.y;
        vHighlight = meta.z;
        vShade = farSideShade(p);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uUp;
      uniform vec3 uDown;
      uniform float uOpacity;
      varying float vHalf;
      varying float vShare;
      varying float vSide;
      varying float vAlpha;
      varying float vHighlight;
      varying float vShade;
      void main() {
        float edge = clamp((1.0 - abs(vSide)) * vHalf, 0.0, 1.0);
        float a = edge * vAlpha * vShade * mix(uOpacity, 1.0, vHighlight);
        gl_FragColor = vec4(mix(uDown, uUp, smoothstep(0.35, 0.65, vShare)), a);
        #include <colorspace_fragment>
      }`,
    // The ribbon is built in screen space, so its winding depends on which way the arc runs.
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });
};

/** The dot at the far end of each arc. */
export const endMaterial = (texture: THREE.Texture) => {
  return new THREE.ShaderMaterial({
    uniforms: {
      uArcs: { value: texture },
      uPixelRatio: { value: 1 },
      uColor: { value: ACCENT },
      uFarSide: farSide,
      uFlight: flightPath,
    },
    vertexShader: /* glsl */ `
      ${ARC_GLSL}
      ${FAR_SIDE_GLSL}
      uniform float uPixelRatio;
      varying float vAlpha;
      void main() {
        int i = int(position.x + 0.5);
        vec4 meta = arcMeta(i);
        vec3 end = texelFetch(uArcs, ivec2(i, 1), 0).xyz * 1.003;
        vAlpha = meta.y * smoothstep(0.85, 1.0, meta.x) * (0.6 + 0.6 * meta.z) * farSideShade(end);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(end, 1.0);
        gl_PointSize = vAlpha < 0.002 ? 0.0 : (5.0 + 7.0 * meta.w + 6.0 * meta.z) * uPixelRatio;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float a = exp(-r * r * 7.0) * vAlpha;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
};

/** A ribbon of SEGMENTS quads for each of count slots. A vertex packs (slot, t, side): the shader makes the point. */
export const ribbonGeometry = (count: number) => {
  const perSlot = (SEGMENTS + 1) * 2;
  const pos = new Float32Array(count * perSlot * 3);
  const index = new Uint32Array(count * SEGMENTS * 6);
  let v = 0;
  let k = 0;
  for (let slot = 0; slot < count; slot++) {
    const base = slot * perSlot;
    for (let j = 0; j <= SEGMENTS; j++) {
      for (const side of [-1, 1]) {
        pos[v++] = slot;
        pos[v++] = j / SEGMENTS;
        pos[v++] = side;
      }
      if (j < SEGMENTS) {
        const a = base + j * 2;
        index.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], k);
        k += 6;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
};
