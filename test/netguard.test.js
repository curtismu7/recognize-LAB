import test from 'node:test';
import assert from 'node:assert/strict';
import { installNetguard } from '../server/src/netguard.js';

test('netguard self-test passes and Mock records no outbound attempts', () => {
  const guard = installNetguard();
  assert.equal(guard.selfTest().ok, true);
  assert.equal(guard.attempts().length, 0);
});
