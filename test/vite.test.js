import test from 'node:test';
import assert from 'node:assert/strict';
import config from '../vite.config.js';

test('the development server avoids GraphQL port 7853 and preserves the Recognize API', () => {
  assert.equal(config.server.host, '127.0.0.1');
  assert.equal(config.server.port, 5173);
  assert.equal(config.server.strictPort, true);
  assert.equal(config.server.proxy['/api'], 'http://127.0.0.1:7852');
});
