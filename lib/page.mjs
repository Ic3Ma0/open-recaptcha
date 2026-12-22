// 页面操作：同源 iframe 走 contentDocument 直接坐标点击，跨域 iframe 走 OOPIF session。
import { sleep } from './cli.mjs';
import { STEALTH_SOURCE } from './stealth.mjs';

export const FIND_FRAME_JS = (srcPart) => `[...document.querySelectorAll('iframe')].find((f) => String(f.src || '').includes(${JSON.stringify(srcPart)}))`;

export class Page {
  constructor(cdp, identity) {
    this.cdp = cdp;
    this.identity = identity;
    this.sessions = []; // 跨域 OOPIF 时由 Target.attachedToTarget 填充
    this.frameContexts = new Map(); // 同进程跨域 iframe 的 frameId -> 隔离世界 executionContextId
  }

  async setup() {
    const { cdp, identity } = this;
    await cdp.send('Page.enable', {}, 8000);
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STEALTH_SOURCE }, 8000);
    await cdp.send('Emulation.setUserAgentOverride', {
      userAgent: identity.ua,
      acceptLanguage: 'en-US',
      platform: identity.navigatorPlatform,
      userAgentMetadata: identity.meta,
    }, 8000);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 800, deviceScaleFactor: 2, mobile: false,
      screenWidth: 1920, screenHeight: 1080, screenOrientation: { type: 'landscapePrimary', angle: 0 },
    }, 8000);
    cdp.on('Target.attachedToTarget', (p) => { this._handleAttached(p); });
    cdp.on('Target.targetInfoChanged', (p) => {
      const info = p && p.targetInfo;
      if (!info) return;
      const e = this.sessions.find((s) => s.targetId === info.targetId);
      if (e && info.url) e.url = info.url;
    });
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, 8000);
  }

  async _handleAttached(p) {
    const sid = p && p.sessionId;
    if (!sid) return;
    const info = (p && p.targetInfo) || {};
    if (info.type === 'iframe') this.sessions.push({ sid, targetId: info.targetId, url: info.url || '', type: info.type });
    try {
      if (info.type === 'iframe') {
        await this.cdp.send('Page.enable', {}, 8000, sid);
        await this.cdp.send('Emulation.setUserAgentOverride', {
          userAgent: this.identity.ua,
          acceptLanguage: 'en-US',
          platform: this.identity.navigatorPlatform,
          userAgentMetadata: this.identity.iframeMeta,
        }, 8000, sid);
        await this.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: STEALTH_SOURCE }, 8000, sid);
      }
    } catch {} finally {
      if (p.waitingForDebugger) {
        try { await this.cdp.send('Runtime.runIfWaitingForDebugger', {}, 8000, sid); } catch {}
      }
    }
  }

  async eval(expression, sessionId, timeoutMs = 8000) {
    const r = await this.cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    }, timeoutMs, sessionId);
    if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result ? r.result.value : undefined;
  }

  async waitExpr(expression, predicate = Boolean, timeoutMs = 10000, sessionId = undefined, intervalMs = 150) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = await this.eval(expression, sessionId, 3000);
        if (predicate(last)) return last;
      } catch {}
      await sleep(intervalMs);
    }
    throw new Error('等待条件超时: ' + expression.slice(0, 80) + ' (last=' + JSON.stringify(last) + ')');
  }

  async mouseClick(x, y) {
    const cdp = this.cdp;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, 5000);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, 5000);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, 5000);
  }

  // 同源 iframe（demo 与 reCAPTCHA 均为 www.google.com）：直接 contentDocument 取元素坐标
  async clickDirect(srcPart, selector, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    let last = null;
    while (Date.now() < deadline) {
      try {
        const r = await this.eval(`(() => {
          const f = ${FIND_FRAME_JS(srcPart)};
          if (!f) return null;
          const d = f.contentDocument;
          if (!d) return { cross: true };
          const el = d.querySelector(${JSON.stringify(selector)});
          if (!el) return { noEl: true, body: d.body ? String(d.body.innerText || '').replace(/\s+/g, ' ').slice(0, 120) : '', visible: !!(f.getBoundingClientRect().width) };
          // 挑战框只有 280x275，按钮可能在子文档滚动区下方，先滚进 iframe 可视区
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const fr = f.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          if (!(er.width > 0 && er.height > 0)) return null;
          // iframe 可能被 CSS transform 缩放，子文档坐标需按 offsetWidth/Height 与 rect 的比例换算
          const sx = fr.width / (f.offsetWidth || fr.width);
          const sy = fr.height / (f.offsetHeight || fr.height);
          if (!(fr.width > 0 && fr.height > 0) || fr.y + fr.height <= 0 || fr.x + fr.width <= 0) return { offscreen: true, fr: [fr.x, fr.y, fr.width, fr.height] };
          return { x: fr.x + er.x * sx + (er.width * sx) / 2, y: fr.y + er.y * sy + (er.height * sy) / 2 };
        })()`);
        if (r && r.cross) throw new Error('cross-origin iframe（需要 OOPIF 会话路径）');
        if (r && Number.isFinite(r.x)) { await this.mouseClick(r.x, r.y); return; }
        last = r;
      } catch (e) { throw e; }
      await sleep(200);
    }
    throw new Error('点击失败 ' + selector + ' (last=' + JSON.stringify(last) + ')');
  }

  async clickMain(selector, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const r = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const b = el.getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      })()`).catch(() => null);
      if (r && r.w > 0 && r.h > 0) { await this.mouseClick(r.x + r.w / 2, r.y + r.h / 2); return; }
      await sleep(200);
    }
    throw new Error('主文档元素点击超时: ' + selector);
  }

  // 跨域 OOPIF 路径的坐标点击（iframe 在主文档的矩形 + 元素在子 frame 内的矩形）
  async rectInMain(srcPart) {
    return this.eval(`(() => {
      const f = ${FIND_FRAME_JS(srcPart)};
      if (!f) return null;
      const r = f.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`);
  }

  async clickOopif(sessionId, srcPart, selector, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    let lastErr = null;
    while (Date.now() < deadline) {
      try {
        const fr = await this.rectInMain(srcPart);
        const er = await this.eval(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        })()`, sessionId);
        if (fr && er && fr.w > 0 && er.w > 0 && er.h > 0) {
          await this.mouseClick(fr.x + er.x + er.w / 2, fr.y + er.y + er.h / 2);
          return;
        }
      } catch (e) { lastErr = e; }
      await sleep(200);
    }
    throw new Error('OOPIF 点击失败 ' + selector + ': ' + (lastErr && lastErr.message));
  }

  // ---------- 跨域 iframe：OOPIF session 或同进程 frame 隔离世界 ----------
  // headless-shell 默认不启用 site isolation，跨域 iframe 不会产生独立的 iframe target；
  // 此时用 Page.getFrameTree + Page.createIsolatedWorld 访问子 frame DOM，坐标点击仍在主文档完成。
  async frames() {
    const r = await this.cdp.send('Page.getFrameTree', {}, 5000);
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (node.frame) out.push(node.frame);
      for (const child of node.childFrames || []) walk(child);
    };
    walk(r && r.frameTree);
    return out;
  }

  async findFrame(urlPart) {
    const all = await this.frames().catch(() => []);
    return all.find((f) => f && f.url && f.url.includes(urlPart)) || null;
  }

  async createFrameContext(frameId) {
    const r = await this.cdp.send('Page.createIsolatedWorld', {
      frameId, worldName: 'open-recaptcha', grantUniveralAccess: false,
    }, 5000);
    if (!r || !r.executionContextId) throw new Error('无法创建 iframe 隔离世界: ' + frameId);
    this.frameContexts.set(frameId, r.executionContextId);
    return r.executionContextId;
  }

  async evalInContext(expression, contextId, timeoutMs = 8000) {
    const r = await this.cdp.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, contextId,
    }, timeoutMs);
    if (r.exceptionDetails) throw new Error('页面脚本异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 300));
    return r.result ? r.result.value : undefined;
  }

  async evalFrame(frameId, expression, timeoutMs = 8000) {
    let contextId = this.frameContexts.get(frameId);
    if (!contextId) contextId = await this.createFrameContext(frameId);
    try {
      return await this.evalInContext(expression, contextId, timeoutMs);
    } catch (e) {
      const msg = String((e && e.message) || '');
      if (!/context|destroyed|navigat|frame|Cannot find/i.test(msg)) throw e;
      this.frameContexts.delete(frameId);
      contextId = await this.createFrameContext(frameId);
      return this.evalInContext(expression, contextId, timeoutMs);
    }
  }

  async waitFrameExpr(frameId, expression, predicate = Boolean, timeoutMs = 10000, intervalMs = 150) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      try {
        last = await this.evalFrame(frameId, expression, 3000);
        if (predicate(last)) return last;
      } catch {}
      await sleep(intervalMs);
    }
    throw new Error('等待跨域 iframe 条件超时: ' + expression.slice(0, 80) + ' (last=' + JSON.stringify(last) + ')');
  }

  // 优先等待 OOPIF target；若站点未启用 site isolation（如 headless-shell），回退到同进程 frame 隔离世界。
  async waitCrossOriginFrame(urlPart, timeoutMs = 10000, sessionGraceMs = 500) {
    const deadline = Date.now() + timeoutMs;
    const sessionUntil = this.sessions.length ? 0 : Date.now() + sessionGraceMs;
    let lastErr = '';
    while (Date.now() < deadline) {
      const s = this.sessions.find((x) => x.url && x.url.includes(urlPart));
      if (s) return { kind: 'session', sessionId: s.sid, targetId: s.targetId, url: s.url };
      if (Date.now() >= sessionUntil) {
        const f = await this.findFrame(urlPart);
        if (f) {
          try {
            const contextId = this.frameContexts.get(f.id) || await this.createFrameContext(f.id);
            return { kind: 'context', frameId: f.id, contextId, url: f.url };
          } catch (e) { lastErr = e.message || String(e); }
        }
      }
      await sleep(100);
    }
    throw new Error('等待跨域 iframe 超时: ' + urlPart + (lastErr ? ' (' + lastErr + ')' : ''));
  }

  async clickFrame(frameId, srcPart, selector, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    let lastErr = null;
    let last = null;
    while (Date.now() < deadline) {
      try {
        const fr = await this.eval(`(() => {
          const f = ${FIND_FRAME_JS(srcPart)};
          if (!f) return null;
          let r = f.getBoundingClientRect();
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
            f.scrollIntoView({ block: 'center', inline: 'center' });
            r = f.getBoundingClientRect();
          }
          return { x: r.x, y: r.y, w: r.width, h: r.height, ow: f.offsetWidth || r.width, oh: f.offsetHeight || r.height };
        })()`);
        const er = await this.evalFrame(frameId, `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return null;
          let r = el.getBoundingClientRect();
          if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) {
            el.scrollIntoView({ block: 'center', inline: 'center' });
            r = el.getBoundingClientRect();
          }
          if (!(r.width > 0 && r.height > 0)) return null;
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        })()`);
        if (fr && fr.w > 0 && fr.h > 0 && er && er.w > 0 && er.h > 0) {
          const sx = fr.w / (fr.ow || fr.w);
          const sy = fr.h / (fr.oh || fr.h);
          const x = fr.x + er.x * sx + (er.w * sx) / 2;
          const y = fr.y + er.y * sy + (er.h * sy) / 2;
          last = { fr, er, x, y };
          if (x >= 0 && y >= 0 && x <= 1280 && y <= 800) {
            await this.mouseClick(x, y);
            return;
          }
        }
      } catch (e) { lastErr = e; }
      await sleep(200);
    }
    throw new Error('跨域 iframe 点击失败 ' + selector + ': ' + ((lastErr && lastErr.message) || JSON.stringify(last)));
  }

  async waitOopifSession(urlPart, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const s = this.sessions.find((x) => x.url && x.url.includes(urlPart));
      if (s) return s;
      await sleep(100);
    }
    throw new Error('等待 OOPIF iframe 超时: ' + urlPart);
  }
}
