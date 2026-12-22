import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePsOutput, collectTree, procLabel, snapshotProcs } from '../lib/memory.mjs';

test('parsePsOutput 解析 ps 行', () => {
  const out = [
    '  PID  PPID   RSS COMMAND',
    '  100     1 10000 /Applications/chrome-headless-shell --remote-debugging-port=9333',
    '  101   100 50000 chrome-headless-shell --type=renderer --foo',
    'bad line',
  ].join('\n');
  const procs = parsePsOutput(out);
  assert.equal(procs.length, 2);
  assert.deepEqual(procs[0], { pid: 100, ppid: 1, rss: 10000, comm: '/Applications/chrome-headless-shell --remote-debugging-port=9333' });
});

test('collectTree 支持多根与递归子进程并去重', () => {
  const procs = [
    { pid: 1, ppid: 0, rss: 10, comm: 'a' },
    { pid: 2, ppid: 1, rss: 20, comm: 'b' },
    { pid: 3, ppid: 2, rss: 30, comm: 'c' },
    { pid: 4, ppid: 0, rss: 40, comm: 'd' },
  ];
  assert.deepEqual(collectTree(procs, 1).map((p) => p.pid), [1, 2, 3]);
  assert.deepEqual(collectTree(procs, [1, 2]).map((p) => p.pid), [1, 2, 3]);
  assert.deepEqual(collectTree(procs, [2, 4]).map((p) => p.pid), [2, 3, 4]);
});

test('procLabel 正确区分 browser/renderer/utility/node/python', () => {
  assert.equal(procLabel('/path/chrome-headless-shell --remote-debugging-port=9333 --user-data-dir=/p'), 'browser');
  assert.equal(procLabel('chrome-headless-shell --type=renderer --foo'), 'renderer');
  assert.equal(procLabel('chrome-headless-shell --type=utility --utility-sub-type=network.mojom.NetworkService --x'), 'utility:NetworkService');
  assert.equal(procLabel('chrome-headless-shell --type=gpu-process'), 'gpu-process');
  assert.equal(procLabel('/usr/local/bin/node recaptcha-solver.mjs --python /tmp/stt.py'), 'node');
  assert.equal(procLabel('/usr/bin/python3 stt.py x.wav'), 'python3');
  assert.equal(procLabel(''), 'unknown');
});

test('snapshotProcs 包含当前 Node 进程', () => {
  const snap = snapshotProcs(process.pid);
  assert.ok(Array.isArray(snap));
  if (snap.length) {
    assert.ok(snap.some((p) => p.pid === process.pid));
    assert.ok(snap.every((p) => typeof p.rss === 'number' && p.rss > 0));
  }
});
