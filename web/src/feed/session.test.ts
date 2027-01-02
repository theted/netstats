import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Flow, Stats } from './feed.ts';
import { Session } from './session.ts';

const flow = (id: string, cc: string, down: number, host?: string): Flow => ({ id, cc, city: `${cc} city`, host, lat: 1, lon: 2, proto: 'tcp', port: 443, up: 0, down });
const snap = (t: number, ...flows: Flow[]) => ({ t, up: 0, down: flows.reduce((sum, f) => sum + f.down, 0), flows });
const totals = (since: number, up: number, down: number) => ({ since, up, down }) as Stats;
const session = () => new Session((cc) => `Land of ${cc}`);

test('counts what was moved since the page opened, across a restart of the collector', () => {
  const s = session();
  s.count(totals(1, 100, 1000));
  assert.deepEqual([s.up, s.down], [0, 0]);
  s.count(totals(1, 150, 3000));
  assert.deepEqual([s.up, s.down], [50, 2000]);
  s.count(totals(9, 5, 7)); // everything it has counted since came by while this page was open
  assert.deepEqual([s.up, s.down], [55, 2007]);
  s.count(totals(9, 6, 9));
  assert.deepEqual([s.up, s.down], [56, 2009]);
});

test('who was there when the page opened is not new, and nobody is new twice', () => {
  const s = session();
  const [se, us, jp] = [flow('a', 'SE', 9), flow('b', 'US', 9, 'x.example.com'), flow('c', 'JP', 9, 'y.example.com')];
  assert.deepEqual(s.take(snap(1000, se)).countries, []);
  assert.deepEqual(s.take(snap(5000, se, us)).countries, []);
  assert.deepEqual([s.hasNews([se, us]), s.hasNews([se, jp])], [false, true]);
  assert.deepEqual(s.take(snap(60_000, se, jp)).countries.map((a) => [a.name, a.note, a.t, a.id]), [['Land of JP', 'JP city', 60_000, 'c']]);
  assert.deepEqual(s.take(snap(90_000, us, jp)).countries, []);
  assert.deepEqual(s.newest.networks, [], 'example.com was there from the start');
  assert.deepEqual(s.newest.hosts.map((a) => [a.name, a.note]), [['y.example.com', 'Land of JP']]);
});

test('the busiest moment names whoever made up half of it', () => {
  const s = session();
  s.take(snap(1000, flow('a', 'SE', 10), flow('b', 'US', 30, 'x.example.com')));
  assert.deepEqual(s.peak, { t: 1000, rate: 40, who: 'example.com' });
  s.take(snap(2000, flow('a', 'SE', 5)));
  assert.equal(s.peak.t, 1000);
  s.take(snap(3000, flow('a', 'SE', 30), flow('c', 'SE', 30), flow('b', 'US', 25, 'x.example.com')));
  assert.deepEqual(s.peak, { t: 3000, rate: 85, who: 'Land of SE' });
  s.take(snap(4000, flow('a', 'SE', 40), flow('d', 'DE', 40), flow('b', 'US', 40)));
  assert.equal(s.peak.who, '');
});

test('a burst is far above the usual, and is one burst until it is over', () => {
  const s = session();
  let t = 0;
  const run = (seconds: number, kB: number) => Array.from({ length: seconds }, () => s.take(snap((t += 1000), flow('a', 'SE', kB * 1000), flow('b', 'US', 9000))).burst);
  assert.deepEqual(run(20, 40).filter(Boolean), [], 'the start is not a burst');
  assert.deepEqual(run(1, 90).filter(Boolean), [], 'twice the usual is not one');
  run(5, 40);
  const began = t + 1000;
  const [first, higher, lower] = [run(1, 300)[0], run(1, 800)[0], run(1, 500)[0]];
  assert.deepEqual([first?.t, first?.from?.name, first?.rate], [began, 'Land of SE', 809_000]);
  assert.equal(higher, first, 'it goes on');
  assert.equal(lower, null);
  run(10, 40);
  assert.equal(s.bursts.length, 1);
  assert.deepEqual(s.news('countries').map((n) => n.t), [began]);
  run(60, 700);
  assert.equal(s.bursts.length, 2, 'what goes on is the new usual');
});
