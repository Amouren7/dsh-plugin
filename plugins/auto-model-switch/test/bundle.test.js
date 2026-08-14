'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const MARK_START = '// === bundle-start ===';
const MARK_END = '// === bundle-end ===';
const SRC_FILES = ['decider.js', 'router.js', 'plugin.js'];
const REQUIRED_FEATURES = [
  'function decideMode',
  'function shouldJudge',
  'function foldPlanActive',
  'function routeModel',
  'function createPlugin',
  'function safeLog',
  'function firstText',
  'const PROVIDER',
  'MODEL_BY_MODE',
  'KEYWORDS',
];

// Replicates bundle.js extraction so a missing/empty section is caught here
// instead of silently producing a plugin body whose helpers are undefined.
function extractSection(name) {
  const text = fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
  const start = text.indexOf(MARK_START);
  const end = text.indexOf(MARK_END);
  const body = start >= 0 && end > start ? text.slice(start + MARK_START.length, end) : '';
  return { name, start, end, body };
}

test('bundle markers enclose non-empty sections in every src file', () => {
  for (const name of SRC_FILES) {
    const { start, end, body } = extractSection(name);
    assert.ok(start >= 0, `${name}: bundle-start marker missing`);
    assert.ok(end >= 0, `${name}: bundle-end marker missing`);
    assert.ok(end > start, `${name}: bundle-end must follow bundle-start`);
    assert.ok(body.trim().length > 0, `${name}: bundle section is empty`);
  }
});

test('bundle body contains every src section and required feature symbols', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'bundle.js')], { cwd: ROOT });
  const body = fs.readFileSync(path.join(ROOT, 'dist', 'code.host.js'), 'utf8');
  for (const name of SRC_FILES) {
    const section = extractSection(name).body.trim();
    assert.ok(body.includes(section), `${name}: section not present in dist/code.host.js`);
  }
  for (const feature of REQUIRED_FEATURES) {
    assert.ok(body.includes(feature), `missing feature: ${feature}`);
  }
});

test('bundle.js generates a callable plugin body', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'bundle.js')], { cwd: ROOT });
  const body = fs.readFileSync(path.join(ROOT, 'dist', 'code.host.js'), 'utf8');
  assert.match(body, /return createPlugin\(\{ decideMode, shouldJudge, foldPlanActive, routeModel, MODEL_BY_MODE, PROVIDER \}\);/);
  const plugin = new Function(body)();
  assert.equal(typeof plugin.apply, 'function');
});

test('bundle body contains no import/require', () => {
  const body = fs.readFileSync(path.join(ROOT, 'dist', 'code.host.js'), 'utf8');
  assert.ok(!body.includes('require('));
  assert.ok(!body.includes('import '));
});
