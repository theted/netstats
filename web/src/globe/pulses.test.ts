import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { Pulses } from './pulses.ts';

const pulses = () => new Pulses(new THREE.Texture());
const geometry = (p: Pulses) => p.mesh.geometry as THREE.InstancedBufferGeometry;
const trip = (p: Pulses) => geometry(p).getAttribute('aTrip') as THREE.InstancedBufferAttribute;
/** How long ago the pulse on an arc left, as the graphics card works it out: in 32-bit floats. */
const age = (p: Pulses, arc: number) => {
  const i = Array.from({ length: trip(p).count }, (_, k) => trip(p).getX(k)).indexOf(arc);
  const now = Math.fround((p.mesh.material as THREE.ShaderMaterial).uniforms.uTime.value);
  return Math.fround(now - trip(p).getY(i));
};

test('pulses still move smoothly after days on screen', () => {
  const p = pulses();
  const day = 86_400;
  for (const [arc, start] of [0, day, 7 * day].entries()) {
    p.update(start, 1, 1, 1);
    p.spawn(arc, start, 2, 1, 2);
    for (let frame = 1; frame < 100; frame++) {
      p.update(start + frame / 60, 1, 1, 1);
      assert.ok(Math.abs(age(p, arc) - frame / 60) < 1e-3, `after ${start / day} days, frame ${frame} shows ${age(p, arc)} s`);
    }
    p.update(start + 3, 1, 1, 1);
  }
});

test('only the pulses in flight are drawn, and a landed one makes room', () => {
  const p = pulses();
  p.update(0, 1, 1, 1);
  assert.equal(geometry(p).instanceCount, 0);
  for (let i = 0; i < 5; i++) p.spawn(i, 0, i === 1 ? 1 : 2, 1, 2);
  p.update(0.5, 1, 1, 1);
  assert.equal(geometry(p).instanceCount, 5);
  p.spawn(9, 1.5, 2, -1, 2); // where the second one was
  assert.equal(trip(p).getX(1), 9);
  p.update(2.5, 1, 1, 1);
  assert.equal(geometry(p).instanceCount, 2);
  p.clearSlot(9);
  p.update(2.6, 1, 1, 1);
  assert.equal(geometry(p).instanceCount, 0);
});

test('a full house takes new pulses in place of old ones', () => {
  const p = pulses();
  for (let i = 0; i < 5000; i++) p.spawn(i, 0, 100, 1, 2);
  p.update(1, 1, 1, 1);
  assert.equal(geometry(p).instanceCount, trip(p).count);
  assert.ok(Array.from({ length: trip(p).count }, (_, i) => trip(p).getX(i)).includes(4999));
});
