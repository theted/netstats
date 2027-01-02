import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Countries } from './countries.ts';

const countries = new Countries(JSON.parse(readFileSync(new URL('../../public/geo/countries-110m.json', import.meta.url), 'utf8')));

test('a place is in its country, and the sea is in none', () => {
  const at = (lon: number, lat: number) => countries.at(lon, lat);
  assert.deepEqual([at(-3.7, 40.4), at(36.8, -1.3), at(-96.8, 32.8), at(-30, 30)], ['ES', 'KE', 'US', null]);
  assert.deepEqual([at(178, 67), at(-175, 67)], ['RU', 'RU'], 'on both sides of the date line');
  assert.deepEqual([at(28.3, -29.5), at(26, -29)], ['LS', 'ZA'], 'Lesotho is a hole in South Africa');
});

test('a country has an outline unless the map leaves it out', () => {
  assert.ok(countries.outline('KE').flat().length > 10);
  assert.deepEqual(countries.outline('SG'), []);
});
