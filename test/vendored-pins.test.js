import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, cpSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { checkPin as checkStory } from '../scripts/story-checkPin.mjs';
import { checkPin as checkObservability } from '../scripts/run-observability-checkPin.mjs';
const root = new URL('..', import.meta.url).pathname;
const pins = [
  'web/src/top-menu/top-menu.sha256', 'web/src/mode-modal/mode-modal.sha256',
  'web/src/components/JsonPane.sha256', 'web/src/components/JsonPane.css.sha256',
  'web/src/gateway-trace/gateway-trace.sha256', 'web/src/agent-run/agent-run.sha256',
  'web/src/evidence/evidence.sha256', 'web/src/diagram-kit/diagram-kit.sha256',
  'web/src/help-dialog/help-dialog.sha256', 'web/src/talk-track/talk-track.sha256',
  'web/src/th-bridge/th-bridge.sha256', 'web/src/error-boundary/error-boundary.sha256', 'scripts/standalone-ui.sha256', 'web/src/studio-data/studio-data.sha256', 'web/src/safeText.sha256',
  'web/src/signin-dialog/signin-dialog.sha256', 'web/src/floating-dialog/floating-dialog.sha256',
];
test('every shared copy matches its pin, including nested branding files', () => {
  for (const pin of pins) {
    const base = dirname(join(root, pin));
    const entries = readFileSync(join(root, pin), 'utf8').split('\n').filter((line) => /^[0-9a-f]{64}\s/.test(line));
    assert.ok(entries.length > 0, `${pin}: contains no checkable filename entries`);
    for (const line of entries) {
      const [hash, file] = line.trim().split(/\s+/);
      const mappings = { 'shared/json/JsonPane.jsx': join(root, 'web/src/components/JsonPane.jsx'), 'JsonPane.jsx': join(root, 'web/src/components/JsonPane.jsx'), 'JsonPane.css': join(root, 'web/src/components/JsonPane.css'), 'gatewayTrace.js': join(root, 'server/src/gatewayTrace.js') };
      const path = mappings[file] && !existsSync(join(base, file)) ? mappings[file] : pin === 'scripts/standalone-ui.sha256' ? join(root, 'web', file) : join(base, file);
      assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), hash, `${pin}: ${file}`);
    }
  }
});
test('the canonical story and observability pin helpers enforce the lab copies', () => {
  assert.deepEqual(checkStory(root), []);
  assert.deepEqual(checkObservability(root), []);
  const temporary = mkdtempSync(join(tmpdir(), 'sg-pins-'));
  try {
    cpSync(join(root, 'web'), join(temporary, 'web'), { recursive: true });
    cpSync(join(root, 'server'), join(temporary, 'server'), { recursive: true });
    writeFileSync(join(temporary, 'web/src/story/hold.js'), 'changed');
    assert.ok(checkStory(temporary).some((message) => message.includes('modified')));
  } finally { cpSync(join(root, 'web/src/story/hold.js'), join(temporary, 'hold-backup')); }
});

test('the scanner frame loads the same shared stylesheet as the app (web/public copy equals the pinned web/standalone-ui.css)', () => {
  assert.equal(readFileSync(join(root, 'web/public/standalone-ui.css'), 'utf8'), readFileSync(join(root, 'web/standalone-ui.css'), 'utf8'));
});
