// 证据落盘：每个 case 一个目录（0700），文件 0600，先写临时文件再 link，不覆盖已有文件。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function pad2(n) { return n < 10 ? '0' + n : String(n); }

function privateCreate(file, data) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' +
    crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600 });
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.linkSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

export function newCaseDir(root, key) {
  const now = new Date();
  const ts = String(now.getFullYear()) + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '-' +
    pad2(now.getHours()) + pad2(now.getMinutes()) + pad2(now.getSeconds());
  const hash = crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 8);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(root, 0o700); } catch {}
  for (let n = 0; n < 100; n++) {
    const dir = path.join(root, ts + '-' + hash + (n ? '-' + n : ''));
    try { fs.mkdirSync(dir, { mode: 0o700 }); return dir; } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
  }
  throw new Error('无法创建唯一证据目录: ' + path.join(root, ts + '-' + hash));
}

export function writeJson(file, obj) {
  privateCreate(file, JSON.stringify(obj, null, 2) + String.fromCharCode(10));
}

// 凭据类输出（token / jar）允许覆盖，但始终 0600。
export function writeFile0600(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, data, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {}
}

export function writeTokenOut(file, payload) {
  writeFile0600(file, JSON.stringify(payload, null, 2) + String.fromCharCode(10));
}
