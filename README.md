# ![open-recaptcha](./assets/overview.svg)

**English** · [简体中文](README.zh-CN.md)　 · 　Node.js ≥ 22　 · 　[MIT](LICENSE)　 · 　[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

**open-recaptcha** — A zero-dependency Node.js CLI that solves **reCAPTCHA v2 audio challenges** in `chromium-headless-shell`: click the checkbox, switch to the audio challenge, download and transcribe the clip, click Verify, and read the `#g-recaptcha-response` token — optionally submitting the form. One command, one JSON, fully headless.

## Highlights

- 🪶 **Under 500 MB memory** — the whole process tree peaks at **~395 MB** including Node (Google demo, macOS arm64), versus **~1.1–1.7 GB** for the original Python DrissionPage implementation and **~622–650 MB** for the first Node version. Full Chrome is never launched.
- 🥷 **Headless by design** — only `chromium-headless-shell`; no window, no desktop, no display server. Runs on servers, containers and CI.
- 📦 **Zero npm dependencies** — Node.js ≥ 22 plus a hand-written minimal CDP client (no Puppeteer / Playwright), tuned end to end: in-process GPU, capped renderer heap, no resident `VideoCaptureService`, V8 tuning and a minimal WebSocket implementation.
- 🧠 **Agent-native** — stdout is always one JSON object with a stable `result`, exit codes and `next_steps`; an agent skill is included.
- ⚙️ **Token or full submit** — `--submit` clicks the form button; `--token-out <file>` writes the token to a `0600` file (stdout only shows `token_len`).
- 🔁 **Reusable instance** — reuse a managed headless-shell session across calls; `--check` / `--stop` manage its lifecycle.

## What it does

| Capability | Detail |
|---|---|
| Challenge flow | reCAPTCHA v2 checkbox → **audio challenge** → answer → Verify → read `#g-recaptcha-response` → optional form submit |
| Iframe handling | same-origin iframes use `direct`; cross-origin prefers OOPIF sessions and falls back to a `frame` isolated world (`Page.createIsolatedWorld` + coordinate clicks) when site isolation is unavailable |
| Not supported | reCAPTCHA v3 / Enterprise, image challenges, Cloudflare Turnstile (use open-cloudflare for Turnstile) |
| Headless only | always `chromium-headless-shell` (low memory); no headed mode or full Chrome option |

## Install and dependencies

- Node.js **>= 22** (bundles a minimal local WebSocket client; no `node_modules`)
- `chromium-headless-shell` (Playwright cache / PATH / `--shell` / `ORC_SHELL`)
- `ffmpeg`
- Optional Python 3 + `SpeechRecognition`: only falls back to `stt.py` when there is no STT key or Node STT fails
- `stt-key.txt` in the tool directory (copied from SpeechRecognition's public default constant, mode 0600; can be overridden with `ORC_STT_KEY`; local file, not tracked in the repo)

```bash
cd open-recaptcha
node --version
./bin/open-recaptcha --check --pretty
```

Install as a CLI and agent skill (optional, idempotent):

```bash
bash scripts/install-agent-skill.sh
```

## Quick start

```bash
# Google's official reCAPTCHA v2 demo: solve + submit the form
./bin/open-recaptcha --url https://www.google.com/recaptcha/api2/demo --submit --pretty

# Target page: write only the token to a 0600 file (stdout prints only token_len)
./bin/open-recaptcha --url https://target.example/form --token-out /tmp/token.json --pretty

# Environment self-check / stop a keep-open browser
./bin/open-recaptcha --check --pretty
./bin/open-recaptcha --stop --pretty
```

Full flags, output contract, and error handling are in [SKILL-GUIDE.md](SKILL-GUIDE.md) (`--help` prints it verbatim).

## Results and exit codes

stdout is always a single JSON object (except for `--help`):

| `result` | exit | Meaning |
|---|---|---|
| `solved` | 0 | Got a token (`--submit` not requested) |
| `submitted` | 0 | Got a token and `--submit` succeeded |
| `submit_failed` | 1 | Got a token, but no success message was detected after submitting |
| `throttled` | 1 | Google returned `Try again later / automated queries`; stopped immediately |
| `challenged` | 1 | Audio challenge failed or verification timed out |
| `error` | 1 | Runtime/environment error (shell not found, no token obtained, etc.) |
| `checked` | 0/1 | `--check` passed/failed |
| `stopped` / `idle` | 0 | `--stop` succeeded / no browser running |

Usage errors always exit 2; token values never go to stdout or logs by default, only to `--token-out <file>` (0600).

## Low-memory implementation notes

Measured on macOS arm64 (headless-shell with a Chrome 148 kernel reporting UA 159):

| Version | Peak memory (whole process tree, including Node) | Solve time | Notes |
|---|---|---|---|
| Original Python version (DrissionPage) | ~1.1–1.7 GB | 10s+ | Slow to exit |
| Initial Node version | ~622–650 MB | ~5s | Separate process model |
| **open-recaptcha (current)** | **~395 MB** | **~5–11s** | Latest e2e: 395.3 MB / 395.8 MB; solve 6.3s / 10.6s (Google STT latency varies 1.3–6.6s) |

Breakdown (latest Google demo run): renderer ~174–178 MB + browser ~145–147 MB + Node ~71 MB + ps ~2 MB.
Third-party test pages (CleanTalk / CapMonster) have more page resources and challenge images, measuring ~458–518 MB peak and 0.4–5.1s solve time.
The Node side dropped another ~10–25 MB; the browser is the main cost.

- Process consolidation: `--in-process-gpu`, `--disable-features=...AudioServiceOutOfProcess`, `--enable-features=NetworkServiceInProcess2`
- Renderer heap limit: `--js-flags=--max-old-space-size=64 --optimize-for-size`
- Drop the resident `VideoCaptureService` (~50 MB): `lib/stealth-shell.js` fakes `navigator.mediaDevices.enumerateDevices()` as the native three-device shape when no permission is granted, and makes `getUserMedia` reject with `NotFoundError`
- Node-side V8 tuning: `lib/tune-v8.mjs` runs first at entry (`--optimize-for-size --max-semi-space-size=1`) to avoid heap growth during CDP/STT; local CDP uses the minimal `net` WebSocket implementation in `lib/ws.mjs`, no longer loading Node's built-in WebSocket/undici (saves ~10–12 MB per connection)
- Audio download + STT: Node native HTTP/CONNECT tunnel (auto-reads env proxy / macOS `scutil --proxy`), `ffmpeg` outputs 16k mono FLAC straight to the Google Chromium STT endpoint; Python is fallback only
- Ruled out: `--single-process` (CDP disconnects), `--enable-low-end-device-mode` (deviceMemory becomes 2, fingerprint risk), `--disable-gpu-compositing` (renderer memory increases instead), renderer-side `--max-semi-space-size` (no gain)

### Success-rate fixes (all in the current code)

- UA/UA-CH aligned with recent stable Chrome (older kernel UAs get rejected by the audio challenge)
- `--use-angle=metal` + `--in-process-gpu` keep WebGL available; iframe and main document share screen/language
- The verify button is scrolled into view only when outside the viewport, with iframe scaling folded into the coordinates (avoids extra scrolling that lets the reCAPTCHA full-screen overlay block iframe clicks)
- Demo submit occasionally doesn't fire: retry the click once after 3s if the form is still present
- Strictly verify port/profile/shell/UA on reuse; never steal a port occupied by another process

## Architecture

```
open-recaptcha/
├── bin/open-recaptcha            symlink-friendly launcher
├── open-recaptcha.mjs            entry: parse args / --help / --version / --check / --stop / solve
├── lib/
│   ├── cli.mjs                   version, logging, sync writeAll, emit JSON, usageError
│   ├── options.mjs               direct flag parsing, removed-item migration hints, normalization
│   ├── browser.mjs               headless-shell discovery, buildShellArgs, CDP, launch/reuse/stop, state
│   ├── page.mjs                  iframe lookup, coordinate clicks (direct / OOPIF / frame isolated world)
│   ├── solve.mjs                 audio challenge main flow (page/rec injectable for unit tests)
│   ├── stt.mjs                   proxy tunnel, audio download, Node STT, Python fallback
│   ├── stealth.mjs               UA/UA-CH identity, stealth injection source
│   ├── stealth-shell.js          in-page stealth (chrome.*, plugins, mediaDevices, etc.)
│   ├── memory.mjs                process-tree RSS sampling (including Node itself)
│   ├── classify.mjs              result / exit code / next_steps classification
│   ├── evidence.mjs              0700 case directories and 0600 files
│   ├── redact.mjs                URL / text / error redaction
│   └── commands/solve.mjs        full lifecycle orchestration
├── test/*.test.mjs               node --test offline unit tests and CLI contract tests
├── selftest.mjs                  real-demo e2e (npm run test:e2e)
├── stt.py                        optional Python STT fallback (stt-key.txt is local and untracked)
├── legacy/                       historical Python reference (kept locally only, not distributed)
├── skills/open-recaptcha/        agent skill and references
├── scripts/install-agent-skill.sh
└── examples/agent-call.mjs
```

## Tests

```bash
npm test          # offline unit tests + CLI contract (no network/browser needed)
npm run test:e2e  # real Google demo solve + submit + keep-open/--stop/evidence permission checks (uses one challenge)
```

`selftest.mjs` supports `ORC_E2E_URL` to point at a local or self-hosted reCAPTCHA v2 test page.

## Security

See [SECURITY.md](SECURITY.md): only test authorized targets; evidence 0700/0600; never print token/key/cookie;
stop immediately on `Try again later`; `--reset-profile` only cleans the tool's default profile; `--stop` only stops processes recorded in `shell.json`.
Evidence is redacted automatically, but review it manually before sharing.

## Historical reference

The Python implementation from the original GitHub project `sarperavci/GoogleRecaptchaBypass` (`legacy/`, `stt.py`) is kept locally for reference only:
the upstream project declares no open-source license, so it is not distributed with this repository, and DrissionPage/Selenium are no longer needed.

## Disclaimer

This tool is intended for authorized security testing and research on systems you own or have explicit permission to test. You are solely responsible for how you use it; the authors accept no liability for misuse or damages. Do not collect tokens in bulk or replay requests at high frequency.

## License

[MIT](LICENSE) © 2026 Miles Li (Ic3Ma0). Not affiliated with or endorsed by Google LLC; the name refers only to the captcha type this tool interacts with.

Contributions are welcome under [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
