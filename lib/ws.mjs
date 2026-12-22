// 仅用于本机 CDP 的最小 WebSocket 客户端（RFC 6455 客户端掩码、分片、ping/pong）。
// 替代 Node 内置 WebSocket，避免加载 undici 带来的常驻 RSS。
import net from 'node:net';
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(opcode, payload, fin = true) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = (fin ? 0x80 : 0) | opcode;
  const mask = crypto.randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = payload[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

export class LocalWebSocket {
  constructor(url) {
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    this.readyState = 0;
    this.closed = false;
    this._failed = false;
    this._buf = Buffer.alloc(0);
    this._frags = [];
    this._fragOpcode = 0;

    const u = new URL(url);
    if (u.protocol !== 'ws:') {
      queueMicrotask(() => this._fail(new Error('LocalWebSocket 仅支持 ws://')));
      return;
    }
    const key = crypto.randomBytes(16).toString('base64');
    const sock = this._sock = net.connect({ host: u.hostname, port: Number(u.port || 80) });
    sock.setNoDelay(true);
    let handshaking = true;
    let hbuf = Buffer.alloc(0);

    sock.on('connect', () => {
      sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
        `Host: ${u.host}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Key: ${key}\r\n` +
        'Sec-WebSocket-Version: 13\r\n\r\n'
      );
    });
    sock.on('data', (chunk) => {
      if (handshaking) {
        hbuf = hbuf.length ? Buffer.concat([hbuf, chunk]) : chunk;
        const i = hbuf.indexOf('\r\n\r\n');
        if (i < 0) return;
        const head = hbuf.subarray(0, i).toString('latin1');
        const rest = hbuf.subarray(i + 4);
        const ok = /^HTTP\/1\.[01] 101\b/.test(head);
        const accept = (/Sec-WebSocket-Accept:\s*([^\r\n]+)/i.exec(head) || [])[1];
        const expected = crypto.createHash('sha1').update(key + GUID).digest('base64');
        if (!ok || !accept || accept.trim() !== expected) {
          this._fail(new Error('WebSocket 握手失败'));
          return;
        }
        handshaking = false;
        hbuf = null;
        this.readyState = 1;
        if (this.onopen) { try { this.onopen({}); } catch {} }
        // 与标准 WebSocket 一致：open 回调返回后再派发同包到达的首批消息，
        // 让 await connect() 后挂载的 onmessage 能收到它们。
        if (rest.length) queueMicrotask(() => { if (!this.closed && !this._failed) this._onData(rest); });
        return;
      }
      this._onData(chunk);
    });
    sock.on('error', (e) => this._fail(e));
    sock.on('close', () => {
      if (this.closed) return;
      this.closed = true;
      this.readyState = 3;
      if (this.onclose) { try { this.onclose({}); } catch {} }
    });
  }

  _fail(e) {
    if (this._failed || this.closed) return;
    this._failed = true;
    if (this.onerror) { try { this.onerror({ error: e, message: e && e.message }); } catch {} }
    try { if (this._sock) this._sock.destroy(); } catch {}
  }

  _onData(chunk) {
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = !!(b0 & 0x80);
      const opcode = b0 & 0x0f;
      const masked = !!(b1 & 0x80);
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this._buf.length < 4) return;
        len = this._buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this._buf.length < 10) return;
        const big = this._buf.readBigUInt64BE(2);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) { this._fail(new Error('WS 帧过大')); return; }
        len = Number(big);
        off = 10;
      }
      const maskOff = off;
      if (masked) off += 4;
      if (this._buf.length < off + len) return;
      let payload = this._buf.subarray(off, off + len);
      if (masked) {
        const mask = this._buf.subarray(maskOff, maskOff + 4);
        const unmasked = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      this._buf = this._buf.subarray(off + len);
      this._handleFrame(fin, opcode, payload);
      if (this._failed || this.closed) return;
    }
  }

  _handleFrame(fin, opcode, payload) {
    if (opcode === 0x9) {
      this._sendFrame(0xa, payload);
      return;
    }
    if (opcode === 0xa) return;
    if (opcode === 0x8) {
      this.close();
      return;
    }
    if (opcode === 0x0) {
      if (!this._fragOpcode) return;
      this._frags.push(payload);
      if (!fin) return;
      const data = Buffer.concat(this._frags);
      this._frags = [];
      this._fragOpcode = 0;
      this._deliver(data);
      return;
    }
    if (opcode === 0x1 || opcode === 0x2) {
      if (fin) this._deliver(payload);
      else {
        this._fragOpcode = opcode;
        this._frags = [payload];
      }
    }
  }

  _deliver(payload) {
    if (this.onmessage) { try { this.onmessage({ data: payload.toString('utf8') }); } catch {} }
  }

  _sendFrame(opcode, payload) {
    if (!this._sock || this._sock.destroyed) return;
    try { this._sock.write(encodeFrame(opcode, payload)); } catch {}
  }

  send(data) {
    if (this.readyState !== 1 || this.closed) throw new Error('WebSocket 已关闭');
    const text = typeof data === 'string';
    const payload = text ? Buffer.from(data, 'utf8') : Buffer.from(data);
    this._sendFrame(text ? 0x1 : 0x2, payload);
  }

  close() {
    if (this.closed || this.readyState === 3) return;
    const sock = this._sock;
    if (sock && !sock.destroyed && this.readyState === 1) {
      try { sock.write(encodeFrame(0x8, Buffer.alloc(0))); } catch {}
    }
    this.readyState = 2;
    if (!sock || sock.destroyed) return;
    try { sock.end(); } catch {}
    const timer = setTimeout(() => { try { sock.destroy(); } catch {} }, 100);
    if (timer.unref) timer.unref();
  }
}
