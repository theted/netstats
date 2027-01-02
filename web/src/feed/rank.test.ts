import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Flow } from './feed.ts';
import { network, rank, settle } from './rank.ts';

const flow = (id: string, cc: string, down: number, host?: string): Flow => ({ id, cc, host, lat: down, lon: 0, proto: 'tcp', port: 443, up: 0, down });

test('a network is the registered domain', () => {
  assert.equal(network('a.b.Example.com'), 'example.com');
  assert.equal(network('www.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(network('vg.no'), 'vg.no');
});

test('rows are summed, ordered and point at their busiest host', () => {
  const flows = [flow('a', 'SE', 10), flow('b', 'US', 25, 'x.example.com'), flow('c', 'SE', 30, 'y.example.com'), flow('d', 'DE', 0)];
  const rows = rank(flows, 'countries', (cc) => cc);
  assert.deepEqual(rows.map((r) => [r.name, r.down, r.lat]), [['SE', 40, 30], ['US', 25, 25]]);
  assert.deepEqual(rank(flows, 'networks', (cc) => cc).map((r) => [r.name, r.ids]), [['example.com', ['b', 'c']], ['No name seen', ['a', 'd']]]);
});

test('a row takes another\'s place only when it is clearly ahead', () => {
  const order = (rates: Record<string, number>, before: string[]) =>
    settle(rank(Object.entries(rates).map(([cc, rate]) => flow(cc, cc, rate)), 'countries', (cc) => cc), before).map((r) => r.key).join(' ');
  assert.equal(order({ A: 100, B: 110, C: 50 }, ['A', 'B', 'C']), 'A B C');
  assert.equal(order({ A: 100, B: 130, C: 50 }, ['A', 'B', 'C']), 'B A C');
  assert.equal(order({ A: 100, B: 108, C: 115 }, ['A', 'B', 'C']), 'C A B', 'past one it is not clearly ahead of');
  assert.equal(order({ A: 100, B: 90, C: 500 }, ['A', 'B', 'C']), 'C A B');
  assert.equal(order({ A: 100, B: 90, D: 95 }, ['A', 'B', 'C']), 'A B D', 'a new one comes in below its equals');
  assert.equal(order({ A: 3, B: 9, C: 5 }, []), 'B C A');
});
