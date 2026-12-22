// Node 侧 V8 调优：CLI 主线程只做 CDP/STT 协调，限制新生代增长可显著压低 RSS 峰值。
// 必须在入口最早评估（ESM 按 import 声明顺序深度优先求值），否则启动期堆已按默认策略扩张。
import v8 from 'node:v8';

try {
  v8.setFlagsFromString('--optimize-for-size --max-semi-space-size=1');
} catch {}
