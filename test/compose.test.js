import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const compose = readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
const dockerfile = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');

test('compose publishes on loopback only and keeps the rule 11 Mock sign-in pair together', () => {
  const ports = compose.match(/^\s*-\s*"([^"]+)"\s*$/gm)?.map((l) => l.trim()) ?? [];
  assert.deepEqual(ports, ['- "127.0.0.1:${HOST_PORT:-7852}:7852"']);
  assert.match(compose, /^\s*- ALLOW_MOCK_SIGNIN=1$/m);
  assert.match(compose, /^\s*- RECOGNIZE_PUBLISH=loopback$/m, 'the wide bind is allowed only because the publish is loopback');
  assert.match(compose, /^\s*- PUBLISHED_PORT=\$\{HOST_PORT:-7852\}$/m);
  assert.match(compose, /^\s*- SHELF_URL=/m);
});

test('compose and the image run hardened: read-only, no capabilities, no new privileges, not root', () => {
  assert.match(compose, /^\s*read_only: true$/m);
  assert.match(compose, /cap_drop:\s*\n\s*- ALL/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /restart: unless-stopped/);
  assert.match(compose, /required: false/, 'no .env means Mock, never a failed start');
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /^USER root$/m);
  assert.match(dockerfile, /^EXPOSE 7852$/m);
});
