import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ceiling, guide, History, width } from './history.ts';

const at = (t: number, down = 1) => ({ t, up: 0, down });
const times = (h: History, now: number) => h.runs(now).map((run) => run.map((s) => s.t));

test('keeps one sample a second, the latest', () => {
  const h = new History();
  h.push(at(1000, 1));
  h.push(at(1250, 2));
  assert.deepEqual(h.runs(1250), [[at(1250, 2)]]);
});

test('breaks the line across a gap and forgets what is too old', () => {
  const h = new History();
  h.push(at(1000));
  h.push(at(2000));
  h.push(at(60_000));
  assert.deepEqual(times(h, 60_000), [[1000, 2000], [60_000]]);
  assert.deepEqual(times(h, 150_000), [[60_000]]);
  h.push(at(500_000)); // woken after sleeping
  assert.deepEqual(times(h, 500_000), [[500_000]]);
});

test('starts again when the clock is set back', () => {
  const h = new History();
  h.push(at(50_000));
  h.push(at(10_000));
  assert.deepEqual(times(h, 10_000), [[10_000]]);
});

test('rounds the scale up to a clean figure', () => {
  assert.deepEqual([0, 1001, 3000, 6e6].map(ceiling), [1000, 2000, 5000, 1e7]);
});

test('the measuring line is a clean figure about halfway out', () => {
  const tops = [1e3, 2e3, 5e3, 1e7];
  assert.deepEqual(tops.map(guide), [200, 500, 1000, 2e6]);
  for (const top of tops) assert.ok(Math.abs(width(guide(top), top) - 0.47) < 0.04);
});
