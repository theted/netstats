import assert from 'node:assert/strict';
import { test } from 'node:test';
import { words, type Standing } from './state.ts';

const say = (s: Partial<Standing>) => words({ status: 'live', t: 1e6, pausedAt: null, ...s });

test('the owner hears which interface and why; a stranger hears neither', () => {
  assert.equal(say({ capture: { iface: 'wlan0' } }).state, 'Live on wlan0');
  const down = { capture: { iface: 'wlan0', down: 'the interface disappeared' } };
  assert.equal(say(down).state, 'Not capturing: the interface disappeared. Trying again.');
  const stranger = say({ ...down, public: true });
  assert.doesNotMatch(JSON.stringify(stranger), /wlan0|disappeared/);
  assert.equal(stranger.tone, 'lost');
});

test('what matters most is said over the globe', () => {
  assert.equal(say({}).over, '');
  assert.match(say({ status: 'lost' }).over, /No word/);
  assert.match(say({ status: 'lost', pausedAt: 5 }).over, /Paused/);
});

test('a move to another interface and missing names are noted', () => {
  assert.equal(say({ capture: { iface: 'eth0', from: 'wlan0', moved: 9e5, names: 'no rights' } }).notes.length, 2);
});
