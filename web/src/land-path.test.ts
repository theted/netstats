import assert from 'node:assert/strict';
import { test } from 'node:test';
import { unwrap } from './land-path.ts';

test('an outline crossing the date line stays in one piece', () => {
  assert.deepEqual(unwrap([[179, 60], [-179, 61], [-178, 62], [178, 63]]), [[179, 60], [181, 61], [182, 62], [178, 63]]);
});

test('the bottom edge of the map is left as it is', () => {
  const edge = [[-180, -90], [180, -90]];
  assert.deepEqual(unwrap(edge), edge);
});
