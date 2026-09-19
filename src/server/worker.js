'use strict';
/**
 * worker.js — 驭课 Worker 进程入口（批 2 · 2026-09-07）
 *
 * 和 server.js 用同一段启动（boot.js：替身 + 钩子 + 加载 src/main/index.js），只是不开 HTTP、不服务页面，
 * 一直从 jobs 表领单：调**同一批** handler，进度写 job_events，结果写回 jobs。
 *
 * 用法（systemd 单元 yuke-worker，见 scripts/deploy/setup-worker-service.sh）：
 *   YUKE_DATA_ROOT=/opt/yuke/data YUKE_PG_URL=postgres://... node src/server/worker.js
 * 可选：YUKE_WORKER_CONCURRENCY=2  YUKE_WORKER_NAME=yuke-worker-1  YUKE_JOB_CHANNELS=（不设=什么单都领）
 *
 * 被 kill：正在跑的单不会丢——租约 90 秒过期后由下一任 Worker 接手（attempt+1，checkpoint 带回）。
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');

if (!process.env.YUKE_DATA_ROOT) { console.error('✗ 拒绝启动：没有指定数据目录 YUKE_DATA_ROOT'); process.exit(1); }
if (!process.env.YUKE_PG_URL) { console.error('✗ 拒绝启动：Worker 需要 Postgres 账本（YUKE_PG_URL）——JSON 账本没有任务表'); process.exit(1); }

const ctx = require('./context');
const ADMIN_CODES = new Set(String(process.env.YUKE_ADMIN_CODES || 'YK-BAGGIO').split(',').map((x) => x.trim()).filter(Boolean));
require('./boot').install({ adminCodes: ADMIN_CODES });

const { runWorkerLoop } = require(path.join(ROOT, 'src/main/jobs/worker.js'));
const { HANDLERS } = require(path.join(ROOT, 'src/main/ipc/_invoke.js'));
const channels = String(process.env.YUKE_JOB_CHANNELS || '').split(',').map((x) => x.trim()).filter(Boolean);

const loop = runWorkerLoop({ handlers: HANDLERS, ctx }, {
  name: process.env.YUKE_WORKER_NAME || undefined,
  concurrency: Number(process.env.YUKE_WORKER_CONCURRENCY) || 4,
  pollMs: Number(process.env.YUKE_WORKER_POLL_MS) || 1000,
  channels: channels.length ? channels : null,
  // 2026-09-19 有序自愈：内存水位过线 / 弃用的卡死单过多 → 排空后以**非零码**退出。
  //   单元是 Restart=on-failure，exit(0) 不会被拉起；用 75（EX_TEMPFAIL）让 systemd 3 秒后重启。在跑的单靠租约机制由下一任接手。
  onDrainExit: ({ reason, running, waitedMs }) => {
    console.error(`[yuke-worker] ♻ 有序重启：${reason}（排空等了 ${Math.round(waitedMs / 1000)} 秒，仍在跑 ${running} 张交给租约接手）`);
    const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
    const bye = () => process.exit(75);
    store.deleteWorker(loop.name).then(bye, bye);
    setTimeout(bye, 5000).unref();
  },
});
console.log(`[yuke-worker] 上岗 ${loop.name}  handlers=${HANDLERS.size}  data=${ctx.DATA_ROOT}  并发=${Number(process.env.YUKE_WORKER_CONCURRENCY) || 4}`);

// 优雅退出：不再领新单；正在跑的等最多 60 秒，等不到就交给租约机制
function shutdown(sig) {
  console.log(`[yuke-worker] 收到 ${sig}，停止领单（在跑 ${loop.running} 张）`);
  loop.stop();
  const t0 = Date.now();
  const store = require(path.join(ROOT, 'src/main/jobs/job-store.js'));
  const iv = setInterval(() => {
    if (loop.running === 0 || Date.now() - t0 > 60000) { clearInterval(iv); store.deleteWorker(loop.name).then(() => process.exit(0), () => process.exit(0)); }
  }, 500);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
