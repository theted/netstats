import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counted, formatRate, formatSpan } from './format.ts';

test('a rate never takes more than three digits', () => {
  assert.deepEqual([0, 999, 999.6, 9_940, 9_960, 58_400, 999_400, 999_600, 1.25e6, 3e12].map(formatRate), [
    '0 B/s', '999 B/s', '1.0 kB/s', '9.9 kB/s', '10 kB/s', '58 kB/s', '999 kB/s', '1.0 MB/s', '1.3 MB/s', '3.0 TB/s',
  ]);
});

test('counts and spans read as words', () => {
  assert.deepEqual([counted(1, 'country', 'countries'), counted(0, 'host')], ['1 country', '0 hosts']);
  assert.deepEqual([40e3, 11 * 60e3, 5.2 * 3600e3, 76 * 3600e3].map(formatSpan), ['40 s', '11 min', '5 h 12 min', '3 d 4 h']);
});
