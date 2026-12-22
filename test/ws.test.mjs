import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import crypto from 'node:crypto';
import { LocalWebSocket } from '../lib/ws.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function frame(opcode, payload, fin = true) {
  const b = Buffer.from(payload);
  let h;
  if (b.length < 126) { h = Buffer.from([0, b.length]); }
  else if (b.length < 65536) { h = Buffer.alloc(4); h[1] = 126; h.writeUInt16BE(b.length, 2); }
  else { h = Buffer.alloc(10); h[1] = 127; h.writeBigUInt64BE(BigInt(b.length), 2); }
  h[0] = (fin ? 0x80 : 0) | opcode;
  return Buffer.concat([h, b]);
}

function parseClientFrame(buf) {
  if (buf.length < 6) return null;
  const opcode = buf[0] & 0x0f;
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) { if (buf.length < 8) return null; len = buf.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (buf.length < 14) return null; len = Number(buf.readBigUInt64BE(2)); off = 10; }
  if (buf.length < off + 4 + len) return null;
  const mask = buf.subarray(off, off + 4);
  const payload = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) payload[i] = buf[off + 4 + i] ^ mask[i & 3];
  return { opcode, payload, rest: buf.subarray(off + 4 + len) };
}

test('LocalWebSocket 握手、分片消息、掩码发送与 ping/pong', async () => {
  let gotPong = false;
  const srv = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let up = false;
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!up) {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) return;
        const head = buf.subarray(0, i).toString('latin1');
        const key = /Sec-WebSocket-Key:\s*(.+)\r\n/i.exec(head)[1].trim();
        const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
        sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
        buf = buf.subarray(i + 4);
        up = true;
        sock.write(frame(0x9, Buffer.from('p')));
        sock.write(frame(0x1, Buffer.from('hel'), false));
        sock.write(frame(0x0, Buffer.from('lo'), true));
      }
      while (up) {
        const f = parseClientFrame(buf);
        if (!f) break;
        buf = f.rest;
        if (f.opcode === 0xa) gotPong = true;
        if (f.opcode === 0x1) sock.write(frame(0x1, f.payload));
        if (f.opcode === 0x8) sock.end();
      }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const ws = new LocalWebSocket(`ws://127.0.0.1:${port}/devtools/page/x`);
  const messages = [];
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('connect failed'));
  });
  ws.onmessage = (ev) => {
    messages.push(ev.data);
    if (ev.data === 'hello') ws.send('echo-1');
    if (ev.data === 'echo-1') resolveDone();
  };
  let done;
  const waitDone = new Promise((r) => { done = r; });
  function resolveDone() { done(); }
  await waitDone;
  assert.deepEqual(messages, ['hello', 'echo-1']);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(gotPong, true);
  await new Promise((resolve) => {
    ws.onclose = resolve;
    ws.close();
    setTimeout(resolve, 300);
  });
  await new Promise((r) => srv.close(r));
});

test('LocalWebSocket 支持 16-bit 与 64-bit 长度帧的双向收发', async () => {
  let gotBin;
  const srv = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let up = false;
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!up) {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) return;
        const head = buf.subarray(0, i).toString('latin1');
        const key = /Sec-WebSocket-Key:\s*(.+)\r\n/i.exec(head)[1].trim();
        const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
        sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
        buf = buf.subarray(i + 4);
        up = true;
      }
      while (up) {
        const f = parseClientFrame(buf);
        if (!f) break;
        buf = f.rest;
        if (f.opcode === 0x1) sock.write(frame(0x2, f.payload));
      }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const ws = new LocalWebSocket(`ws://127.0.0.1:${port}/`);
  const data = 'A'.repeat(70000);
  const received = await new Promise((resolve, reject) => {
    ws.onerror = () => reject(new Error('ws error'));
    ws.onopen = () => ws.send(data);
    ws.onmessage = (ev) => { gotBin = ev.data; resolve(ev.data); };
  });
  assert.equal(received.length, 70000);
  assert.equal(gotBin, data);
  await new Promise((r) => { ws.onclose = r; ws.close(); setTimeout(r, 300); });
  await new Promise((r) => srv.close(r));
});

test('LocalWebSocket 拒绝非法协议与握手失败', async () => {
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new LocalWebSocket('http://127.0.0.1:1/');
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('bad protocol'));
  }));

  const srv = net.createServer((sock) => {
    sock.once('data', () => sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new LocalWebSocket(`ws://127.0.0.1:${port}/`);
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('handshake rejected'));
  }));
  await new Promise((r) => srv.close(r));
});
