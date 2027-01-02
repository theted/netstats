import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Flow } from './feed.ts';
import { network, rank } from './rank.ts';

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
