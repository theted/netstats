import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { connect } from './feed.ts';

/** An EventSource that does only what a test tells it to. */
class FakeSource {
  static made: FakeSource[] = [];
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeSource.made.push(this);
  }
  close() {
    this.readyState = 2;
  }
  /** The server answered with something other than a stream: the browser gives up for good. */
  refuse() {
    this.readyState = 2;
    this.onerror?.();
  }
}

Object.assign(globalThis, {
  EventSource: FakeSource,
  document: { hidden: false, addEventListener() {}, removeEventListener() {} },
});

test('a refused stream is opened again, backing off', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const stop = connect(
    () => {},
    () => {},
  );
  FakeSource.made[0].refuse();
  mock.timers.tick(1000);
  assert.equal(FakeSource.made.length, 2);
  FakeSource.made[1].refuse();
  mock.timers.tick(1000);
  assert.equal(FakeSource.made.length, 2, 'the second wait is longer');
  mock.timers.tick(1000);
  assert.equal(FakeSource.made.length, 3);

  FakeSource.made[2].refuse();
  stop();
  mock.timers.tick(60_000);
  assert.equal(FakeSource.made.length, 3, 'nothing opens after stop');
  mock.timers.reset();
});
