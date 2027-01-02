import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subsolar } from './sun.ts';

const near = (got: number, want: number, within: number) => assert.ok(Math.abs(got - want) < within, `${got} is not ${want}±${within}`);

test('the sun is over the equator at the equinox and the tropics at the solstices', () => {
  near(subsolar(Date.UTC(2026, 2, 20, 14, 46)).lat, 0, 0.1);
  near(subsolar(Date.UTC(2026, 5, 21, 12)).lat, 23.44, 0.1);
  near(subsolar(Date.UTC(2026, 11, 21, 12)).lat, -23.44, 0.1);
});

test('noon UTC puts the sun near Greenwich, midnight near the date line', () => {
  near(subsolar(Date.UTC(2026, 11, 27, 12)).lon, 0, 4.5);
  near(Math.abs(subsolar(Date.UTC(2026, 11, 27, 0)).lon), 180, 4.5);
  near(subsolar(Date.UTC(2026, 11, 27, 18)).lon, -90, 4.5);
});
