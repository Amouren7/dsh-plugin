'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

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
