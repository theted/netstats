import * as THREE from 'three';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { unwrap } from './land-path.ts';

export type World = Topology<{ countries: GeometryCollection; land: GeometryCollection }>;

/**
 * The continents painted onto a map as wide as the texture, white on black, for the globe's shader
 * to colour. Its layout is the equirectangular one the sphere's own uv coordinates follow.
 */
export const landTexture = (topo: World, width: number) => {
  const height = width / 2;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#fff';
  const land = feature(topo, topo.objects.land);
  for (const { geometry } of land.features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    for (const polygon of polygons) {
      const rings = polygon.map(unwrap);
      // Drawn again a whole turn to each side, for what runs off one edge and back on at the other.
      for (const turn of [-360, 0, 360]) {
        ctx.beginPath();
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => ctx[i ? 'lineTo' : 'moveTo'](((lon + turn + 180) / 360) * width, ((90 - lat) / 180) * height));
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  return texture;
};
