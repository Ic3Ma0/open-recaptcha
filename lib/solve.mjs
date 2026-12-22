// reCAPTCHA v2 主流程：点击 checkbox → 音频挑战 → 下载 MP3 → STT → 填写 → Verify。
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cli.mjs';
import { FIND_FRAME_JS } from './page.mjs';
import {
  downloadAudioNode, downloadAudio, sttKeyInfo, sttNode, pythonStt, mp3ToWav,
} from './stt.mjs';

export const THROTTLE_RE = /Try again later|automated queries/i;

export async function solve(page, opts, rec, tmpDir, deadline = 0) {
  const cdp = page.cdp;
  const checkDeadline = (stage) => {
    if (deadline && Date.now() > deadline) throw new Error(`整体超时（--timeout）: ${stage}`);
  };
  let mode = 'direct';
  let t = Date.now();
  checkDeadline('navigate');
  await cdp.send('Page.navigate', { url: opts.url }, 15000);

  // 等 anchor iframe 出现；同源能读 contentDocument 就走 direct，否则等 OOPIF session
  const anchorReady = await page.waitExpr(
    `(() => { const f = ${FIND_FRAME_JS('/api2/anchor')}; if (!f) return null; return { sameOrigin: !!f.contentDocument, hasBox: !!f.contentDocument && !!f.contentDocument.querySelector('.rc-anchor-content') }; })()`,
    (v) => v && (v.hasBox || v.sameOrigin === false),
    15000
  );
  mode = anchorReady.sameOrigin ? 'direct' : 'oopif';
  rec.frame_mode = mode;
  rec.page_ready_sec = +((Date.now() - t) / 1000).toFixed(2);
  if (opts.debug) {
    rec.fp = await page.eval(`(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        webdriver: navigator.webdriver, languages: navigator.languages,
        chromeKeys: window.chrome ? Object.keys(window.chrome) : null,
        screen: [screen.width, screen.height], outer: [outerWidth, outerHeight], inner: [innerWidth, innerHeight],
        dpr: devicePixelRatio, glRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
      };
    })()`).catch((e) => ({ err: e.message }));
    rec.media_fp = await page.eval(`(async () => {
      const ds = await navigator.mediaDevices.enumerateDevices();
      return ds.map((d) => ({ ctor: d.constructor && d.constructor.name, kind: d.kind, label: d.label, deviceId: d.deviceId, groupId: d.groupId,
        own: Object.keys(d), tag: Object.prototype.toString.call(d), json: JSON.stringify(d),
        caps: typeof d.getCapabilities === 'function' ? d.getCapabilities() : null }));
    })()`, undefined, 3000).catch((e) => 'ERR ' + e.message);
  }

  let anchorAccess = null;
  if (!anchorReady.sameOrigin) {
    // 跨域 iframe：优先 OOPIF session；headless-shell 未启用 site isolation 时走 frame 隔离世界。
    anchorAccess = await page.waitCrossOriginFrame('/api2/anchor', 10000);
    mode = anchorAccess.kind === 'session' ? 'oopif' : 'frame';
    rec.frame_mode = mode;
  }
  const isCross = mode !== 'direct';
  const accessEval = (access, expr, timeoutMs = 5000) => access.kind === 'session'
    ? page.eval(expr, access.sessionId, timeoutMs)
    : page.evalFrame(access.frameId, expr, timeoutMs);
  const accessClick = (access, srcPart, selector, timeoutMs = 8000) => access.kind === 'session'
    ? page.clickOopif(access.sessionId, srcPart, selector, timeoutMs)
    : page.clickFrame(access.frameId, srcPart, selector, timeoutMs);

  const isSolved = async () => {
    try {
      if (!isCross) {
        return await page.eval(`(() => {
          const f = ${FIND_FRAME_JS('/api2/anchor')};
          const d = f && f.contentDocument;
          const el = d && d.querySelector('.recaptcha-checkbox-checkmark');
          if (!el) return false;
          return ('style' in el.attributes) || el.getAttribute('aria-checked') === 'true';
        })()`);
      }
      return await accessEval(anchorAccess, `(() => {
        const el = document.querySelector('.recaptcha-checkbox-checkmark');
        if (!el) return false;
        return ('style' in el.attributes) || el.getAttribute('aria-checked') === 'true';
      })()`);
    } catch { return false; }
  };

  const waitSolved = async (timeoutMs) => {
    const dl = Date.now() + timeoutMs;
    while (Date.now() < dl) {
      if (await isSolved()) return true;
      await sleep(250);
    }
    return isSolved();
  };

  checkDeadline('click checkbox');
  t = Date.now();
  if (!isCross) await page.clickDirect('/api2/anchor', '.rc-anchor-content', 10000);
  else await accessClick(anchorAccess, '/api2/anchor', '.rc-anchor-content', 10000);

  if (await waitSolved(2000)) {
    rec.solved_by_click = true;
    rec.solve_sec = +((Date.now() - t) / 1000).toFixed(2);
    return;
  }

  // 部分站点 sitekey 配额耗尽时仍渲染 anchor，但不会弹出正常挑战（bframe 隐藏）。
  const anchorText = await (!isCross
    ? page.eval(`(() => { const f = ${FIND_FRAME_JS('/api2/anchor')}; const d = f && f.contentDocument; return d && d.body ? String(d.body.innerText || '') : ''; })()`, undefined, 2000)
    : accessEval(anchorAccess, `(() => ({ text: document.body ? String(document.body.innerText || '') : '' }))()`, 2000).then((v) => v && v.text)).catch(() => '');
  if (/exceeding reCAPTCHA Enterprise free quota/i.test(String(anchorText || ''))) {
    const err = new Error('目标站点 reCAPTCHA 配额耗尽: ' + String(anchorText).replace(/\s+/g, ' ').slice(0, 160));
    err.code = 'RECAPTCHA_QUOTA';
    throw err;
  }

  // 等 bframe
  let bframeAccess = null;
  if (!isCross) {
    await page.waitExpr(`(() => { const f = ${FIND_FRAME_JS('/api2/bframe')}; return !!(f && f.contentDocument); })()`, Boolean, 10000);
  } else {
    bframeAccess = await page.waitCrossOriginFrame('/api2/bframe', 10000, 0);
  }

  // 统一的 frame 内求值：同源直接读 contentDocument；跨域用 OOPIF session 或 frame 隔离世界。
  // bodyExpr 里的 document 指向目标 iframe 的文档。
  const frameEval = async (bodyExpr, timeoutMs = 5000) => {
    if (!isCross) {
      return page.eval(`(function(){ const f = ${FIND_FRAME_JS('/api2/bframe')}; const d = f && f.contentDocument; if (!d) return null; return (function(document){ ${bodyExpr} })(d); })()`, undefined, timeoutMs);
    }
    return accessEval(bframeAccess, `(function(document){ ${bodyExpr} })(document)`, timeoutMs);
  };
  const frameClick = async (selector, timeoutMs = 8000) => {
    if (!isCross) return page.clickDirect('/api2/bframe', selector, timeoutMs);
    return accessClick(bframeAccess, '/api2/bframe', selector, timeoutMs);
  };
  const srcExpr = `(() => { const el = document.querySelector('#audio-source'); return el ? (el.src || '') : ''; })()`;
  const waitSrc = (pred, timeoutMs) => {
    if (!isCross) {
      return page.waitExpr(`(() => { const f = ${FIND_FRAME_JS('/api2/bframe')}; const d = f && f.contentDocument; if (!d) return ''; return (function(document){ return (${srcExpr}); })(d); })()`, pred, timeoutMs, undefined, 200);
    }
    if (bframeAccess.kind === 'session') return page.waitExpr(srcExpr, pred, timeoutMs, bframeAccess.sessionId, 200);
    return page.waitFrameExpr(bframeAccess.frameId, srcExpr, pred, timeoutMs, 200);
  };

  let lastError = '';
  for (let attempt = 1; attempt <= opts.maxAttempts; attempt++) {
    checkDeadline('attempt ' + attempt);
    try {
      let prevSrc = '';
      if (attempt === 1) {
        await frameClick('#recaptcha-audio-button', 10000);
        await sleep(300);
      } else {
        // 上一轮答错后挑战框可能被关闭：等不到 #audio-response 就重新点复选框打开挑战
        let inAudio = await frameEval(`return !!document.querySelector('#audio-response');`, 2000).catch(() => false);
        if (!inAudio) {
          if (!isCross) await page.clickDirect('/api2/anchor', '.rc-anchor-content', 5000).catch(() => {});
          else await accessClick(anchorAccess, '/api2/anchor', '.rc-anchor-content', 5000).catch(() => {});
          await sleep(800);
          inAudio = await frameEval(`return !!document.querySelector('#audio-response');`, 2000).catch(() => false);
        }
        if (inAudio) {
          try { prevSrc = await frameEval(`return ${srcExpr};`, 2000); } catch {}
          await frameClick('#recaptcha-reload-button', 3000).catch(() => {});
        } else {
          await frameClick('#recaptcha-audio-button', 5000);
        }
        await sleep(300);
      }

      const detectedTxt = await frameEval(`return document.body ? String(document.body.innerText).replace(/\\s+/g, ' ').slice(0, 120) : '';`, 2000).catch(() => '');
      const detected = await frameEval(`return !!(document.body && ${THROTTLE_RE.toString()}.test(document.body.innerText));`, 2000).catch(() => false);
      if (detected) {
        const err = new Error('Captcha detected bot behavior: ' + detectedTxt);
        err.code = 'RECAPTCHA_THROTTLED';
        throw err;
      }

      const src = await waitSrc(
        (v) => typeof v === 'string' && v && v !== prevSrc,
        10000
      );

      const mp3 = path.join(tmpDir, `audio_${attempt}.mp3`);
      let buf;
      try {
        buf = await downloadAudioNode(src, mp3, { proxy: opts.noProxy ? null : undefined });
      } catch (e) {
        if (opts.debug) rec.download_node_error = e.message;
        try {
          buf = downloadAudio(src, mp3, opts.python);
        } catch {
          const b64 = await page.eval(`(async () => {
            const r = await fetch(${JSON.stringify(src)}, { credentials: 'include' });
            if (!r.ok) throw new Error('audio http ' + r.status);
            const b = new Uint8Array(await r.arrayBuffer());
            let s = '';
            for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
            return btoa(s);
          })()`, undefined, 30000);
          buf = Buffer.from(b64, 'base64');
          fs.writeFileSync(mp3, buf);
        }
      }

      const tStt = Date.now();
      let text;
      let engine = 'node';
      try {
        const { key } = sttKeyInfo({ keyFile: opts.sttKeyFile });
        if (!key) throw new Error('未配置 STT key（ORC_STT_KEY 或 stt-key.txt）');
        text = await sttNode(mp3, key, opts.lang || 'en-US');
      } catch (e) {
        if (opts.noSttFallback) throw e;
        engine = 'python';
        if (opts.debug) rec.stt_node_error = e.message;
        const wav = mp3ToWav(mp3, path.join(tmpDir, `audio_${attempt}.wav`));
        text = pythonStt(wav, opts.python);
      }
      rec.stt = { text, sec: +((Date.now() - tStt) / 1000).toFixed(2), bytes: buf.length, attempt, engine };

      const lower = String(text).toLowerCase();
      await frameEval(`const inp = document.querySelector('#audio-response');
        inp.focus();
        inp.select();
        return true;`, 5000).catch(() => {});
      let inputErr = null;
      try { await cdp.send('Input.insertText', { text: lower }, 5000); } catch (e) { inputErr = e.message; }
      let val = await frameEval(`const el = document.querySelector('#audio-response'); return el ? el.value : 'NO_INPUT';`, 2000).catch((e) => 'ERR ' + e.message);
      if (val !== lower) {
        const val2 = await frameEval(`const inp = document.querySelector('#audio-response');
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(inp, ${JSON.stringify(lower)});
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          inp.dispatchEvent(new Event('change', { bubbles: true }));
          return inp.value;`, 5000).catch((e) => 'ERR ' + e.message);
        val = { afterInsertText: val, afterJsSetter: val2 };
      }
      if (opts.debug) {
        rec.debug = rec.debug || [];
        rec.debug.push({ attempt, input_value: val, inputErr, audio_src_len: src.length, input_lower: lower });
      }
      if (opts.debug) {
        const pre = await page.eval(`(() => {
          const f = ${FIND_FRAME_JS('/api2/bframe')};
          const list = [...document.querySelectorAll('iframe')].map((x) => { const r = x.getBoundingClientRect(); return { src: String(x.src).split('?')[0].slice(-40), rect: [r.x, r.y, r.width, r.height], style: x.getAttribute('style') }; });
          if (!f) return { list };
          const d = f.contentDocument;
          const el = d && d.querySelector('#recaptcha-verify-button');
          const inp = d && d.querySelector('#audio-response');
          const fr = f.getBoundingClientRect();
          const er = el ? el.getBoundingClientRect() : null;
          const ir = inp ? inp.getBoundingClientRect() : null;
          return { fr: [fr.x, fr.y, fr.width, fr.height], er: er ? [er.x, er.y, er.width, er.height] : null, ir: ir ? [ir.x, ir.y, ir.width, ir.height] : null, scrollY: scrollY, inner: [innerWidth, innerHeight], list };
        })()`).catch((e) => 'ERR ' + e.message);
        rec.debug = rec.debug || [];
        const cur = rec.debug[rec.debug.length - 1] || {};
        cur.pre_verify = pre;
        rec.debug[rec.debug.length - 1] = cur;
      }
      await frameClick('#recaptcha-verify-button', 5000);

      if (await waitSolved(opts.verifyTimeoutSec * 1000)) {
        rec.solve_sec = +((Date.now() - t) / 1000).toFixed(2);
        return;
      }
      if (opts.debug) {
        await sleep(1000);
        const after = await frameEval(`return { txt: document.body ? String(document.body.innerText).replace(/\\s+/g, ' ').slice(0, 200) : '', hasInput: !!document.querySelector('#audio-response'), hasAudioBtn: !!document.querySelector('#recaptcha-audio-button'), hasReload: !!document.querySelector('#recaptcha-reload-button') };`, 2000).catch((e) => ({ err: e.message }));
        const hasFrame = await page.eval(`(() => { const f = ${FIND_FRAME_JS('/api2/bframe')}; return f ? { src: String(f.src).split('?')[0].slice(-60), w: f.getBoundingClientRect().width } : null; })()`).catch(() => 'ERR');
        const geom = await page.eval(`(() => {
          const f = ${FIND_FRAME_JS('/api2/bframe')};
          if (!f) return null;
          const d = f.contentDocument;
          const el = d && d.querySelector('#recaptcha-verify-button');
          if (!el) return { noBtn: true };
          const fr = f.getBoundingClientRect();
          const er = el.getBoundingClientRect();
          const cs = getComputedStyle(f);
          const sx = fr.width / (f.offsetWidth || fr.width), sy = fr.height / (f.offsetHeight || fr.height);
          const cx = fr.x + er.x * sx + er.width * sx / 2, cy = fr.y + er.y * sy + er.height * sy / 2;
          let hit = null;
          try { const top = document.elementFromPoint(cx, cy); hit = top ? (top.tagName + '#' + top.id) : null; } catch {}
          const hitFrame = (() => { try { const top = document.elementFromPoint(cx, cy); const f2 = top && top.closest && top.closest('iframe'); return f2 ? String(f2.src).split('?')[0].slice(-30) : null; } catch { return null; } })();
          return { fr: [fr.x, fr.y, fr.width, fr.height], er: [er.x, er.y, er.width, er.height], ow: f.offsetWidth, oh: f.offsetHeight, style: f.getAttribute('style'), transform: cs.transform, btnDisabled: el.disabled, cx, cy, hit, hitFrame };
        })()`).catch((e) => 'ERR ' + e.message);
        const anchorState = await page.eval(`(() => {
          const f = ${FIND_FRAME_JS('/api2/anchor')};
          const d = f && f.contentDocument;
          const mark = d && d.querySelector('.recaptcha-checkbox-checkmark');
          const box = d && d.querySelector('.recaptcha-checkbox');
          const token = document.querySelector('#g-recaptcha-response');
          return {
            token_len: token && token.value ? token.value.length : 0,
            mark_attrs: mark ? [...mark.attributes].map((a) => a.name + '=' + a.value.slice(0, 30)) : null,
            box_class: box ? box.className : null,
            box_aria: box ? box.getAttribute('aria-checked') : null,
            anchor_html: d && d.body ? String(d.body.innerHTML).replace(/\\s+/g, ' ').slice(0, 400) : null,
          };
        })()`).catch((e) => 'ERR ' + e.message);
        if (rec.debug && rec.debug.length) rec.debug[rec.debug.length - 1].after_verify = { after, hasFrame, geom, anchorState };
      }
      lastError = 'Failed to solve the captcha';
    } catch (e) {
      if (e && e.code === 'RECAPTCHA_THROTTLED') throw e;
      lastError = `${e.name}: ${e.message}`;
    }
    if (attempt < opts.maxAttempts) await sleep(500);
  }
  throw new Error(`Audio challenge failed after ${opts.maxAttempts} attempts: ${lastError}`);
}
