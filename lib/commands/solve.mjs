// solve 命令：完整生命周期（state/reuse → launch → solve → token → submit → evidence → cleanup）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TOOL, VERSION, sleep, log } from '../cli.mjs';
import {
  findShell, shellVersion, pingBrowser, pickPageTarget, CDP, launchShell,
  stopBrowser, stopShell, readState, clearState, defaultProfile, pidMatchesState,
} from '../browser.mjs';
import { pickUaVersion, buildIdentity } from '../stealth.mjs';
import { Page } from '../page.mjs';
import { solve } from '../solve.mjs';
import { snapshotProcs, treeRssMb } from '../memory.mjs';
import { newCaseDir, writeJson, writeTokenOut } from '../evidence.mjs';
import { redactUrl, redactError, excerpt } from '../redact.mjs';
import { classifyError, isSubmitSuccess, nextStepsFor, exitCodeFor } from '../classify.mjs';

export async function runSolve(opts) {
  const t0 = Date.now();
  const rec = {
    tool: TOOL, version: VERSION,
    result: 'error', ok: false,
    url: redactUrl(opts.url),
    stages: {}, stt: null,
  };
  let peak = 0;
  let peakProcs = [];
  let sampler = null;
  let browserPid = null;
  let cdp = null;
  let tmpDir = null;
  let result = 'error';
  let errorObj = null;

  const sample = () => {
    const roots = [process.pid];
    if (browserPid) roots.push(browserPid);
    const rss = treeRssMb(roots);
    if (rss > peak) {
      peak = rss;
      if (opts.debug) peakProcs = snapshotProcs(roots);
    }
  };

  try {
    if (opts.resetProfile) {
      const st = readState();
      if (st && st.profile === defaultProfile()) await stopBrowser({ state: st });
      else if (st) clearState();
      fs.rmSync(defaultProfile(), { recursive: true, force: true });
      log(opts, '已重置默认 profile: ' + defaultProfile());
    }

    const shellPath = findShell(opts.shell);
    if (!shellPath) throw new Error('找不到 chromium-headless-shell：用 --shell 指定路径、设置 ORC_SHELL，或先安装 Playwright 浏览器缓存');
    const ver = shellVersion(shellPath);
    if (!ver) throw new Error('无法读取 headless-shell 版本: ' + shellPath);
    const uaVersion = pickUaVersion(ver.full);
    const identity = buildIdentity(uaVersion);
    rec.browser = {
      shell: shellPath, version: ver.raw, ua_version: identity.fullVersion,
      pid: null, port: opts.port, reused: false, running: false,
    };
    log(opts, `shell=${shellPath} ua=${uaVersion} port=${opts.port} profile=${opts.profile}`);

    fs.mkdirSync(opts.profile, { recursive: true, mode: 0o700 });
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-recaptcha-'));
    try { fs.chmodSync(tmpDir, 0o700); } catch {}

    // 复用只允许同 port/profile/shell/UA 的工具管理浏览器；端口被别的进程占用直接报错，不抢端口。
    let state = readState();
    const canReuse = (s) => !!(s && s.port === opts.port && s.shell === shellPath &&
      s.profile === opts.profile && s.ua_version === identity.fullVersion && pidMatchesState(s));
    let running = await pingBrowser(opts.port);
    if (running && !canReuse(state)) {
      if (state && state.port === opts.port && pidMatchesState(state)) {
        log(opts, '端口上的工具浏览器配置不匹配，先停止旧实例');
        await stopBrowser({ state });
        state = null;
        running = false;
      } else {
        throw new Error(`端口 ${opts.port} 已被其他进程占用（不是 open-recaptcha 管理的浏览器）；换 --port 或先停止占用进程`);
      }
    }

    let pageTarget = null;
    if (running) {
      pageTarget = await pickPageTarget(opts.port);
      if (!pageTarget) throw new Error(`端口 ${opts.port} 上找不到可调试的 page target`);
      browserPid = state.pid || null;
      rec.browser.reused = true;
      rec.browser.pid = browserPid;
      log(opts, `复用已运行浏览器 pid=${browserPid}`);
    } else {
      if (state) {
        if (state.port && state.port !== opts.port && await pingBrowser(state.port)) {
          log(opts, '停止旧端口上的工具浏览器');
          await stopBrowser({ state });
        }
        clearState();
      }
      const t = Date.now();
      const launched = await launchShell(shellPath, { port: opts.port, profile: opts.profile, identity, debugLog: opts.browserLog });
      browserPid = launched.pid;
      pageTarget = launched.page;
      rec.browser.pid = browserPid;
      rec.stages.browser_start_sec = +((Date.now() - t) / 1000).toFixed(2);
      log(opts, `浏览器已启动 pid=${browserPid}`);
    }
    rec.browser.running = true;

    sampler = setInterval(sample, 150);
    if (sampler.unref) sampler.unref();

    cdp = await CDP.connect(pageTarget.webSocketDebuggerUrl, 10000);
    const page = new Page(cdp, identity);
    await page.setup();
    rec.identity = {
      ua: identity.ua,
      webdriver: await page.eval('navigator.webdriver').catch(() => null),
    };

    const deadline = Date.now() + opts.timeoutSec * 1000;
    const tSolve = Date.now();
    await solve(page, opts, rec, tmpDir, deadline);
    rec.stages.solve_total_sec = +((Date.now() - tSolve) / 1000).toFixed(2);

    // token 只留在内存/显式 --token-out 文件里；stdout 只报 token_len
    let token = '';
    const tokDeadline = Date.now() + 2000;
    while (Date.now() < tokDeadline) {
      token = await page.eval(`(() => { const el = document.querySelector('#g-recaptcha-response'); return el && el.value ? el.value : ''; })()`, undefined, 3000).catch(() => '');
      if (typeof token === 'string' && token) break;
      token = '';
      await sleep(100);
    }
    if (!token) {
      const err = new Error('未获取到 #g-recaptcha-response token（页面可能不是标准 reCAPTCHA v2 或 token 尚未写入）');
      err.code = 'RECAPTCHA_TOKEN_MISSING';
      throw err;
    }
    rec.token_len = token.length;

    const sitekey = await page.eval(`(() => { const el = document.querySelector('[data-sitekey]'); return el ? (el.getAttribute('data-sitekey') || '') : ''; })()`, undefined, 2000).catch(() => '');
    if (sitekey) rec.sitekey = sitekey;

    if (opts.tokenOut) {
      writeTokenOut(opts.tokenOut, {
        tool: TOOL, version: VERSION,
        url: redactUrl(opts.url),
        sitekey: sitekey || null,
        user_agent: identity.ua,
        token,
        token_len: token.length,
        captured_at: new Date().toISOString(),
      });
      rec.token_out = opts.tokenOut;
    }

    if (opts.submit) {
      const t = Date.now();
      const submit = { attempted: true, selector: opts.submitSelector, success: false, submits: 0, response_excerpt: '' };
      let body = '';
      try {
        await page.clickMain(opts.submitSelector, 8000);
        submit.submits = 1;
      } catch (e) {
        submit.click_error = redactError(e.message);
      }
      if (submit.submits) {
        for (let i = 0; i < 24; i++) {
          await sleep(250);
          body = await page.eval('document.body ? document.body.innerText : ""').catch(() => '');
          if (isSubmitSuccess(body)) break;
          // 点击偶尔未触发表单提交：表单还在且无成功文案时补点一次
          if (i === 11 && submit.submits < 2) {
            const hasForm = await page.eval(`!!document.querySelector(${JSON.stringify(opts.submitSelector)})`).catch(() => false);
            if (hasForm) {
              submit.submits++;
              await page.clickMain(opts.submitSelector, 2000).catch(() => {});
            }
          }
        }
      }
      submit.sec = +((Date.now() - t) / 1000).toFixed(2);
      submit.success = isSubmitSuccess(body);
      submit.response_excerpt = excerpt(body, 140);
      rec.submit = submit;
      rec.stages.submit_sec = submit.sec;
      result = submit.success ? 'submitted' : 'submit_failed';
      rec.ok = submit.success;
    } else {
      result = 'solved';
      rec.ok = true;
    }
  } catch (e) {
    errorObj = e;
    result = classifyError(e);
    rec.ok = false;
    log(opts, '失败: ' + redactError(e && e.message || e));
  } finally {
    if (sampler) clearInterval(sampler);
    try { if (cdp) cdp.close(); } catch {}

    try {
      if (!opts.keepOpen) {
        if (browserPid) {
          const st = readState();
          if (st && st.pid === browserPid) await stopBrowser({ state: st });
          await stopShell(browserPid);
          const st2 = readState();
          if (st2 && st2.pid === browserPid) clearState();
        }
        if (rec.browser) rec.browser.running = false;
      } else {
        const still = await pingBrowser(opts.port).catch(() => false);
        if (rec.browser) { rec.browser.running = still; rec.browser.keep_open = true; }
      }
    } catch {}

    try { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}

    rec.result = result;
    rec.ok = (result === 'solved' || result === 'submitted');
    if (errorObj) rec.error = redactError(errorObj.message || errorObj);
    rec.next_steps = nextStepsFor(result, rec.error || '');
    rec.peak_rss_mb = +peak.toFixed(1);
    if (opts.debug) {
      rec.node_mem = process.memoryUsage();
      if (peakProcs.length) rec.peak_procs = peakProcs;
    }
    rec.wall_sec = +((Date.now() - t0) / 1000).toFixed(2);

    if (!opts.noEvidence) {
      try {
        const dir = newCaseDir(opts.evidenceRoot, opts.url + '|' + t0);
        const summary = {
          schema_version: 1,
          tool: TOOL, version: VERSION,
          created_at: new Date(t0).toISOString(),
          result, ok: rec.ok,
          url: redactUrl(opts.url),
          browser: rec.browser,
          identity: rec.identity,
          sitekey: rec.sitekey,
          token_len: rec.token_len,
          submit: rec.submit,
          stt: rec.stt,
          stages: rec.stages,
          frame_mode: rec.frame_mode,
          page_ready_sec: rec.page_ready_sec,
          solve_sec: rec.solve_sec,
          built_by_click: rec.solved_by_click || undefined,
          peak_rss_mb: rec.peak_rss_mb,
          wall_sec: rec.wall_sec,
          error: rec.error,
          next_steps: rec.next_steps,
          debug: opts.debug ? rec.debug : undefined,
        };
        writeJson(path.join(dir, 'summary.json'), summary);
        rec.evidence_dir = dir;
      } catch (e) {
        rec.evidence_error = redactError(e.message);
      }
    }
  }

  return { rec, exitCode: exitCodeFor(result) };
}
