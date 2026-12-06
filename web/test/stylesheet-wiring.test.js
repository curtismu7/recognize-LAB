import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every vendored stylesheet must be imported by some non-test source file, or its rules
// never reach the page (the step detail's Form | JSON pane drew with browser-default dl
// layout, and the Topology view lost its --th-* token fallbacks). This is wiring, not pin
// checking: the pins assert bytes, this asserts the files are loaded.
const root = process.cwd();

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const css = walk(join(root, 'web/src')).filter((f) => f.endsWith('.css'));
const sources = walk(join(root, 'web/src'))
  .filter((f) => /\.(jsx|js)$/.test(f) && !/\.test\.(jsx|js)$/.test(f))
  .map((f) => readFileSync(f, 'utf8'));

// The optional diagram controls (D7) are vendored but not mounted by this lab; their
// stylesheet is only needed when StepperBar renders. Exclude the package, not silently.
const OPTIONAL = ['diagram-kit/controls/'];

describe('stylesheet wiring', () => {
  it('imports every vendored stylesheet from a non-test source file', () => {
    const orphaned = css.filter((file) => {
      const base = relative(join(root, 'web/src'), file);
      if (OPTIONAL.some((dir) => base.startsWith(dir))) return false;
      // matched by the path fragment a lab would import (e.g. "components/JsonPane.css")
      return !sources.some((text) => text.includes(base) || text.includes(`./${base.split('/').pop()}"`));
    });
    expect(orphaned.map((f) => relative(root, f))).toEqual([]);
  });
});
