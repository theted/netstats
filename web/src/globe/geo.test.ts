import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lonLatToVec3, vec3ToLonLat } from './geo.ts';

test('a place put on the sphere is found there again', () => {
  for (const [lon, lat] of [[18, 59], [-122, 38], [179, -45], [-179, 10], [0, 0]]) {
    const found = vec3ToLonLat(lonLatToVec3(lon, lat, 1).toArray());
    assert.ok(Math.abs(found.lon - lon) < 1e-9 && Math.abs(found.lat - lat) < 1e-9, `${lon}, ${lat} came back as ${found.lon}, ${found.lat}`);
  }
});
