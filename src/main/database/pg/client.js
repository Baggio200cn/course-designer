'use strict';
/**
 * pg/client.js — Postgres 连接提供者（数据层重构第一批 · 2026-09-07）
 *
 * 两种后端，同一套 API：
 *   YUKE_PG_URL=postgres://... / postgresql://...  → `pg` 连接池（生产）
 *   YUKE_PG_URL=pglite://memory                    → @electric-sql/pglite 内存库（测试 / 门禁）
 *   YUKE_PG_URL=pglite://<目录路径>                 → pglite 文件库（单机零依赖）
 *
 * 导出：
 *   query(text, params) → { rows }         事务内自动走事务连接（AsyncLocalStorage）
 *   transaction(fn)     → fn(q)            BEGIN/COMMIT，抛错 ROLLBACK；嵌套调用并入外层事务
 *   withClient(fn)      → fn(client)       拿一条独占连接（pglite 下即库本身）
 *   getPool()           → pg.Pool | PGlite 实例
 *   ensureSchema()      → 幂等建表（进程内只跑一次，首次 query 时懒执行）
 *   closeAll()          → 关池 / 关库
 *   isPglite()          → 当前 URL 是否 pglite
 *
 * 为什么用 AsyncLocalStorage 传事务连接：适配器的方法会互相调用（createFramework →
 *   updateFramework，compact → compress，updateArtifact → dedupe → updateArtifact），
 *   不想把 client 一层层传下去；ALS 让"事务内的任何 query() 都落在同一连接"自动成立。
 *   pglite 单连接 + 内部互斥锁：事务未结束时从外面再 query 会死锁——ALS 路由也是为了避开它。
 */
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

const txStore = new AsyncLocalStorage();   // { q }：事务内的执行器
let backend = null;                          // 进程级单例
let schemaPromise = null;                    // ensureSchema 只跑一次

const SCHEMA_FILE = path.join(__dirname, 'schema.sql');

function readUrl() {
  const url = String(process.env.YUKE_PG_URL || '').trim();
  if (!url) {
    throw new Error('[db-pg] 未设置环境变量 YUKE_PG_URL。'
      + '生产请设 postgres://user:pass@host:5432/dbname；'
      + '本地/测试可设 pglite://memory（内存）或 pglite://./data/pg（文件库）');
  }
  return url;
}

function isPglite(url) {
  return /^pglite:\/\//i.test(String(url || process.env.YUKE_PG_URL || ''));
}

function createBackend() {
  const url = readUrl();
  if (/^postgres(ql)?:\/\//i.test(url)) {
    const pg = require('pg');
    // int8(OID 20) 默认回字符串；库里 id/notebook_id/count(*) 都是 bigint，统一转 Number
    pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
    const pool = new pg.Pool({ connectionString: url, max: Math.max(4, Number(process.env.YUKE_PG_POOL_MAX) || 10) });
    pool.on('error', (e) => console.error('[db-pg] 连接池空闲连接出错：' + e.message));
    // 2026-09-08 慢 SQL 观测：> 500ms 的语句记日志（语句头 80 字 + 耗时 + 池状态）；慢事务 > 1000ms 同记
    const SLOW_MS = Math.max(100, Number(process.env.YUKE_PG_SLOW_MS) || 500);
    const stats = () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
    const timed = (run) => async (text, params) => {
      const t = Date.now();
      try { return await run(text, params || []); } finally {
        const ms = Date.now() - t;
        if (ms > SLOW_MS) { const s = stats(); console.log(`[db-slow] ${ms}ms ${String(text).replace(/\s+/g, ' ').slice(0, 80)} 池 total=${s.total} idle=${s.idle} waiting=${s.waiting}`); }
      }
    };
    return {
      kind: 'pg',
      pool,
      poolStats: stats,
      query: timed((text, params) => pool.query(text, params)),
      exec: (sql) => pool.query(sql),       // 无参数 → simple query 协议，允许多语句
      async withClient(fn) {
        const c = await pool.connect();
        try { return await fn(c); } finally { c.release(); }
      },
      async transaction(fn) {
        const tw = Date.now();
        const c = await pool.connect();
        const waitMs = Date.now() - tw;
        const q = timed((text, params) => c.query(text, params));
        const t0 = Date.now();
        try {
          await c.query('BEGIN');
          const out = await txStore.run({ q }, () => fn(q));
          await c.query('COMMIT');
          const ms = Date.now() - t0;
          if (ms > SLOW_MS * 2 || waitMs > SLOW_MS) { const s = stats(); console.log(`[db-slow-tx] 事务 ${ms}ms（等连接 ${waitMs}ms）池 total=${s.total} idle=${s.idle} waiting=${s.waiting}`); }
          return out;
        } catch (e) {
          try { await c.query('ROLLBACK'); } catch (_) { /* 连接已坏，忽略 */ }
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
  }
  if (isPglite(url)) {
    const { PGlite } = require('@electric-sql/pglite');
    const target = url.slice('pglite://'.length).trim();
    const db = (!target || target === 'memory') ? new PGlite() : new PGlite(path.resolve(target));
    return {
      kind: 'pglite',
      db,
      query: (text, params) => db.query(text, params || []),
      exec: (sql) => db.exec(sql),
      withClient: (fn) => fn({ query: (text, params) => db.query(text, params || []) }),
      transaction: (fn) => db.transaction(async (tx) => {
        const q = (text, params) => tx.query(text, params || []);
        return txStore.run({ q }, () => fn(q));
      }),
      close: () => db.close(),
    };
  }
  throw new Error('[db-pg] 无法识别的 YUKE_PG_URL：' + url + '（支持 postgres:// postgresql:// pglite://）');
}

/** 把 schema.sql 幂等跑一遍（全部 IF NOT EXISTS） */
async function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      const b = backend || (backend = createBackend());
      const sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
      try {
        await b.exec(sql);
      } catch (e) {
        // 个别驱动不接受多语句：按 ";\n" 拆开逐条跑
        const stmts = sql.split(/;\s*\n/).map((s) => s.trim()).filter((s) => s && !/^--/.test(s));
        for (const st of stmts) await b.exec(st);
      }
    })().catch((e) => { schemaPromise = null; throw e; });
  }
  return schemaPromise;
}

async function getBackend() {
  if (!backend) backend = createBackend();
  await ensureSchema();
  return backend;
}

/** 同步拿底层对象（pg.Pool 或 PGlite）；未初始化则创建（不建表） */
function getPool() {
  if (!backend) backend = createBackend();
  return backend.kind === 'pg' ? backend.pool : backend.db;
}

/** 事务内 → 事务连接；否则 → 池 */
async function query(text, params) {
  const st = txStore.getStore();
  if (st && st.q) return st.q(text, params || []);
  const b = await getBackend();
  return b.query(text, params || []);
}

/** 独占一条连接（不开事务） */
async function withClient(fn) {
  const b = await getBackend();
  return b.withClient(fn);
}

/** 事务：fn(q)；嵌套调用并入当前事务（不再 BEGIN） */
async function transaction(fn) {
  const st = txStore.getStore();
  if (st && st.q) return fn(st.q);
  const b = await getBackend();
  return b.transaction(fn);
}

function inTransaction() {
  const st = txStore.getStore();
  return Boolean(st && st.q);
}

async function closeAll() {
  const b = backend;
  backend = null;
  schemaPromise = null;
  if (b) await b.close();
}

/** 连接池状态（pg 才有；pglite 回 null）——[ipc-slow] 日志用 */
function poolStats() { try { const h = getPool(); return h && typeof h.poolStats === 'function' ? h.poolStats() : null; } catch (_) { return null; } }

module.exports = { getPool, query, withClient, transaction, inTransaction, ensureSchema, closeAll, isPglite, poolStats };
