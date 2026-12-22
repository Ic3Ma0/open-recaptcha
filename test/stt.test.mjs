import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  parseSttNdjson, sttKeyInfo, sttKey, systemProxy, httpFollow, downloadAudioNode, ffmpegBin,
} from '../lib/stt.mjs';

test('parseSttNdjson 取首个非空 result 的 transcript', () => {
  const nd = '{"result":[]}\n' +
    '{"result":[{"alternative":[{"transcript":"hello world","confidence":0.91}]}],"result_index":0}\n';
  assert.equal(parseSttNdjson(nd), 'hello world');
  assert.equal(parseSttNdjson(''), '');
  assert.equal(parseSttNdjson('not json\n'), '');
  assert.equal(parseSttNdjson('{"result":[{"alternative":[]}]}\n'), '');
  assert.equal(parseSttNdjson('{"result":[{"alternative":[{"transcript":123}]}]}\n'), '');
});

test('sttKeyInfo 优先级：ORC_STT_KEY > RECAPTCHA_STT_KEY > 文件', () => {
  const envKey = 'dummy-env-key-for-test';
  const legacyKey = 'dummy-legacy-key-for-test';
  assert.equal(sttKeyInfo({ env: { ORC_STT_KEY: envKey, RECAPTCHA_STT_KEY: legacyKey } }).key, envKey);
  assert.equal(sttKeyInfo({ env: { ORC_STT_KEY: envKey, RECAPTCHA_STT_KEY: legacyKey } }).source, 'env');
  assert.equal(sttKeyInfo({ env: { RECAPTCHA_STT_KEY: legacyKey } }).key, legacyKey);
  assert.equal(sttKey({ env: { ORC_STT_KEY: 'k' } }), 'k');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-stt-'));
  try {
    const f = path.join(tmp, 'key.txt');
    fs.writeFileSync(f, 'dummy-file-key-for-test\n');
    const info = sttKeyInfo({ env: { ORC_STT_KEY_FILE: f } });
    assert.equal(info.key, 'dummy-file-key-for-test');
    assert.equal(info.source, 'file');
    assert.equal(info.file, f);
    assert.equal(sttKeyInfo({ env: {}, keyFile: f }).key, 'dummy-file-key-for-test');
    assert.equal(sttKeyInfo({ env: {}, keyFile: path.join(tmp, 'missing.txt') }).source, 'none');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('systemProxy 读取环境代理并支持禁用', () => {
  assert.deepEqual(systemProxy({ HTTPS_PROXY: 'http://127.0.0.1:8080' }, 'linux'), { host: '127.0.0.1', port: 8080 });
  assert.deepEqual(systemProxy({ http_proxy: 'http://proxy.test:3128/' }, 'linux'), { host: 'proxy.test', port: 3128 });
  assert.equal(systemProxy({ HTTPS_PROXY: 'http://127.0.0.1:8080', ORC_NO_PROXY: '1' }, 'linux'), null);
  assert.equal(systemProxy({ HTTPS_PROXY: 'http://127.0.0.1:8080', RECAPTCHA_NO_PROXY: '1' }, 'linux'), null);
  assert.equal(systemProxy({ HTTPS_PROXY: 'not a url' }, 'linux'), null);
});

test('httpFollow 跟随相对重定向下载到本地文件（纯 127.0.0.1 fixture）', async () => {
  const srv = http.createServer((req, res) => {
    if (req.url === '/audio') {
      res.writeHead(302, { Location: '/audio-final' });
      res.end();
      return;
    }
    if (req.url === '/audio-final') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.end(Buffer.from('ID3-fake-audio'));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-http-'));
  try {
    const res = await httpFollow(`http://127.0.0.1:${port}/audio`, { proxy: null, timeoutMs: 3000 });
    assert.equal(res.status, 200);
    assert.equal(res.body.toString(), 'ID3-fake-audio');
    const dest = path.join(tmp, 'a.mp3');
    const buf = await downloadAudioNode(`http://127.0.0.1:${port}/audio`, dest, { proxy: null });
    assert.equal(buf.toString(), 'ID3-fake-audio');
    assert.equal(fs.readFileSync(dest, 'utf8'), 'ID3-fake-audio');
  } finally {
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ffmpegBin 支持 ORC_FFMPEG / RECAPTCHA_FFMPEG', () => {
  assert.equal(ffmpegBin({}), 'ffmpeg');
  assert.equal(ffmpegBin({ ORC_FFMPEG: '/opt/ffmpeg' }), '/opt/ffmpeg');
  assert.equal(ffmpegBin({ RECAPTCHA_FFMPEG: '/old/ffmpeg' }), '/old/ffmpeg');
});
