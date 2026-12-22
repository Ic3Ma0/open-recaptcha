import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newCaseDir, writeJson, writeFile0600, writeTokenOut } from '../lib/evidence.mjs';

test('newCaseDir 0700、writeJson 0600 且不覆盖已有文件', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-ev-'));
  try {
    const dir = newCaseDir(root, 'https://example.test/|123');
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.match(path.basename(dir), /^\d{8}-\d{6}-[0-9a-f]{8}$/);
    const f = path.join(dir, 'summary.json');
    writeJson(f, { ok: true });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { ok: true });
    assert.throws(() => writeJson(f, { ok: false }), (e) => e.code === 'EEXIST');
    const dir2 = newCaseDir(root, 'https://example.test/|123');
    assert.notEqual(dir, dir2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('writeFile0600 / writeTokenOut 可覆盖且保持 0600', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-tok-'));
  try {
    const f = path.join(root, 'nested', 'token.json');
    writeTokenOut(f, { token: 'dummy-token', token_len: 11 });
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).token, 'dummy-token');
    writeTokenOut(f, { token: 'second-token', token_len: 12 });
    assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).token, 'second-token');
    assert.equal(fs.statSync(f).mode & 0o777, 0o600);
    writeFile0600(f, 'x');
    assert.equal(fs.readFileSync(f, 'utf8'), 'x');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
