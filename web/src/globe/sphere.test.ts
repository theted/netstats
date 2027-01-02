import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hitSphere, toGlobe, turnTo, type Vec3 } from './sphere.ts';

const near = (got: Vec3, want: Vec3) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${got} is not ${want}`));

test('the middle of the screen is the point facing us, and a corner misses', () => {
  near(hitSphere(0, 0, 4, 40, 1)!, [0, 0, 1]);
  assert.equal(hitSphere(1, 1, 4, 40, 1), null);
});

test('a point taken hold of comes back under the pointer it is turned to', () => {
  const from = { yaw: 0.4, pitch: 0.3 };
  const held = toGlobe(hitSphere(0.2, -0.1, 4, 40, 1.5)!, from.yaw, from.pitch);
  const to = hitSphere(-0.15, 0.25, 3, 40, 1.5)!;
  const turned = turnTo(held, to, from.yaw, from.pitch)!;
  near(toGlobe(to, turned.yaw, turned.pitch), held);
});
