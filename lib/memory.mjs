// 进程树内存采样（含 Node 自身与浏览器子进程）。纯解析函数便于离线测试。
import { execFileSync } from 'node:child_process';

export function parsePsOutput(text) {
  const lines = String(text || '').trim().split('\n').slice(1);
  return lines.map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return m ? { pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), comm: m[4] } : null;
  }).filter((p) => p && Number.isFinite(p.pid));
}

export function collectTree(procs, rootPids) {
  const roots = Array.isArray(rootPids) ? rootPids : [rootPids];
  const set = new Set(roots.filter((p) => Number.isFinite(p)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of procs) if (!set.has(p.pid) && set.has(p.ppid)) { set.add(p.pid); changed = true; }
  }
  return procs.filter((p) => set.has(p.pid));
}

export function treeProcs(rootPids) {
  try {
    const out = execFileSync('ps', ['-axww', '-o', 'pid,ppid,rss,command'], { timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    return collectTree(parsePsOutput(out), rootPids);
  } catch { return []; }
}

export function procLabel(comm) {
  const s = String(comm || '');
  if (/chrome-headless-shell/.test(s) && !/--type=/.test(s)) return 'browser';
  const type = (s.match(/--type=([\w-]+)/) || [])[1];
  if (!type) {
    const first = s.trim().split(/\s+/)[0] || '';
    return first.split('/').pop().slice(0, 24) || 'unknown';
  }
  const sub = (s.match(/--utility-sub-type=([\w.]+)/) || [])[1];
  return sub ? `${type}:${sub.split('.').pop()}` : type;
}

export function snapshotProcs(rootPids) {
  return treeProcs(rootPids)
    .map((p) => ({ pid: p.pid, rss: +(p.rss / 1024).toFixed(1), comm: procLabel(p.comm) }))
    .sort((a, b) => b.rss - a.rss);
}

export function treeRssMb(rootPids) {
  return treeProcs(rootPids).reduce((a, b) => a + b.rss, 0) / 1024;
}
