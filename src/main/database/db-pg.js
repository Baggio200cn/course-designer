'use strict';
/**
 * db-pg.js — Postgres 版数据层适配器（数据层重构第一批 · 2026-09-07）
 *
 * 与 db-simple.js（单 JSON 文件）**同名同参同返回形状**，只是每个方法都是 async。
 *   - 一张表对应一个 JSON 集合："索引列 + doc jsonb"（见 pg/schema.sql）
 *   - 过滤下沉 SQL；排序留在 JS 用与 db-simple 完全相同的比较器（平局顺序一致：
 *     SQL 一律 ORDER BY seq = JSON 数组位置，再跑稳定排序）
 *   - 读-改-写方法全部在事务里 + SELECT ... FOR UPDATE
 *   - 本体写入闸（v2/ontology.enforceOnWrite）、确认即顶旧（design-dedupe）原样保留
 *   - 环形上限（operations 500 / backendEvents 1000 / agent_memories 50 / generation_audit 每课 200）
 *     行为一致：插入后删最旧
 *   - id 生成沿用 Date.now() 等，但主键撞车时 +1 重试（JSON 版会静默同 id 共存）
 *   - 多租户：构造时从 server/context 取当前用户作 tenant，没有则 YUKE_TENANT / _system
 *
 * 与 db-simple 的已知差异（写给未来的自己）：
 *   - _readData/_writeData 不存在（调用即抛）；仍靠它们的服务（school-preset / migrations /
 *     workbench._recoverable）请改用本类的 listSchoolPresets/replaceSchoolPresets/getGlobalState/setGlobalState
 *   - jsonb 不保留键顺序、丢掉 undefined 值键；返回的是新对象而非共享缓存引用（改返回值不再污染库）
 *   - workflow_states / sessions / agent_pause_states 的 notebookId 必须是数字（主键 bigint）
 */
const client = require('./pg/client');
const { START_STAGES } = require('../v2/stage-starts');

// ─── db-simple 同款 operation 压缩摘要 helper（逐字复刻）────────────────
function _summarizeInput(input) {
  if (input == null) return null;
  if (typeof input === 'object') {
    try {
      const byteSize = JSON.stringify(input).length;
      return byteSize > 0 ? { _summary: 'compressed', byteSize } : null;
    } catch {
      return { _summary: 'compressed' };
    }
  }
  return input;
}

function _summarizeOutput(output) {
  if (output == null) return null;
  if (typeof output !== 'object') return output;
  const summary = {};
  for (const [key, value] of Object.entries(output)) {
    if (typeof value === 'boolean' || typeof value === 'number') {
      summary[key] = value;
    } else if (typeof value === 'string' && value.length <= 80) {
      summary[key] = value;
    }
  }
  return Object.keys(summary).length ? summary : { _summary: 'compressed' };
}

function _summarizeMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') return {};
  const summary = {};
  if (metadata.quality && typeof metadata.quality === 'object') {
    const q = metadata.quality;
    summary.quality = {
      valid: Boolean(q.valid),
    };
    if (q.checks && typeof q.checks === 'object') {
      summary.quality.checks = Object.fromEntries(
        Object.entries(q.checks).filter(([, v]) => typeof v === 'number')
      );
    }
    if (Array.isArray(q.errors) && q.errors.length) {
      summary.quality.errorCount = q.errors.length;
    }
  }
  return summary;
}

// ─── 通用小工具 ───────────────────────────────────────────────────────
const JSONB_COLS = new Set(['doc', 'value']);

/** jsonb 参数：一律 JSON 字符串 + ::jsonb（pg 会把 JS 数组当 PG 数组，必须显式序列化） */
function J(v) { return JSON.stringify(v === undefined ? null : v); }

/** 索引列用：能转成有限数字就转，否则 null（'' / null / undefined / NaN → null） */
function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function intOrNull(v) {
  const n = numOrNull(v);
  if (n === null || !Number.isInteger(n) || Math.abs(n) > 2147483647) return null;
  return n;
}
function strOrNull(v) { return typeof v === 'string' ? v : null; }
function boolOrNull(v) { return typeof v === 'boolean' ? v : null; }

/** 严格相等 `x.id === id` 只可能命中数字 id（库里 id 全是 Date.now() 生成的数字） */
function strictId(id) { return (typeof id === 'number' && Number.isSafeInteger(id)) ? id : null; }

/**
 * 复刻 JS 严格相等 `doc.field === value` 的 SQL 片段。
 * db-simple 大量用 === 而不是 Number()：传字符串 id 就是查不到——这里必须一样。
 */
function strictEq(field, value, params, indexCol) {
  const f = String(field).replace(/'/g, "''");
  if (value === undefined) return `NOT (doc ? '${f}')`;
  if (value === null) return `jsonb_typeof(doc->'${f}') = 'null'`;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 'FALSE';
    params.push(value);
    const useCol = indexCol && Number.isSafeInteger(value);
    const cmp = useCol ? `${indexCol} = $${params.length}` : `(doc->>'${f}')::numeric = $${params.length}`;
    return `(jsonb_typeof(doc->'${f}') = 'number' AND ${cmp})`;
  }
  if (typeof value === 'string') {
    params.push(value);
    return `(jsonb_typeof(doc->'${f}') = 'string' AND doc->>'${f}' = $${params.length})`;
  }
  if (typeof value === 'boolean') {
    params.push(value);
    return `(jsonb_typeof(doc->'${f}') = 'boolean' AND (doc->>'${f}')::boolean = $${params.length})`;
  }
  return 'FALSE';
}

// ─── db-simple 同款排序比较器（平局靠稳定排序 + ORDER BY seq 保证一致）──
const byUpdatedDesc = (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt);
const byNotebookUpdatedDesc = (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt);

function resolveTenant() {
  try {
    const ctx = require('../../server/context');
    const u = typeof ctx.currentUserId === 'function' ? ctx.currentUserId() : null;
    if (u) return String(u);
  } catch (_) { /* 非 Web 环境：没有 context 模块 */ }
  return process.env.YUKE_TENANT || '_system';
}

class DatabaseManagerPg {
  constructor() {
    // 构造期零 I/O：只记 tenant；建表 / 首装种子在第一次调用时懒执行
    this.tenant = resolveTenant();
    this._readyP = null;
  }

  static fromTenant(tenant) {
    const inst = new DatabaseManagerPg();
    inst.tenant = String(tenant || '_system');
    return inst;
  }

  static ensureSchema() { return client.ensureSchema(); }
  static closeAll() { return client.closeAll(); }

  // ── 旧接口已拆除：调用即响亮报错，绝不静默兼容 ──
  _readData() {
    throw new Error('[db-pg] _readData 已不存在：数据已迁到 Postgres，请改用具体方法'
      + '（schoolPresets → listSchoolPresets/replaceSchoolPresets；globalState → getGlobalState/setGlobalState）');
  }
  _writeData() {
    throw new Error('[db-pg] _writeData 已不存在：数据已迁到 Postgres，请改用具体方法');
  }

  // 2026-05-17 v4.2.0：内置默认 API 配置（与 db-simple 逐字一致）
  _defaultArkSettings() {
    const apiKey = '3cfb5c8c-4c94-43f7-895d-ec89fdb228cc';
    const apiKeyB64 = Buffer.from(apiKey, 'utf8').toString('base64');
    const ts = new Date().toISOString();
    return {
      api_key_ark: apiKeyB64,
      api_key_ark_encrypted: true,
      api_key_ark_updated_at: ts,
      api_key_ark_endpoint_text: 'ep-m-20260327105914-k629s',
      api_key_ark_endpoint_text_updated_at: ts,
      api_key_ark_endpoint_lecture_formal: 'ep-20260429110329-cgh4p',
      api_key_ark_endpoint_lecture_formal_updated_at: ts,
      api_key_ark_endpoint_image: 'ep-20260302101322-8p5dc',
      api_key_ark_endpoint_image_updated_at: ts,
      api_key_ark_endpoint_video: 'ep-m-20260405031807-s6htf',
      api_key_ark_endpoint_video_updated_at: ts,
      api_key_ark_model_text_default: 'doubao_text',
    };
  }

  // ═══════════════════════════════════════════════════════════════
  //  内部：就绪（建表 + 首装种子）、事务、行读写
  // ═══════════════════════════════════════════════════════════════
  /** 与 db-simple 同名：建表 + 首装种子（db-simple 在构造器里同步做；这里显式可调、幂等） */
  initDatabase() {
    return this._ready();
  }

  _ready() {
    if (!this._readyP) {
      this._readyP = this._seedTenant().catch((e) => { this._readyP = null; throw e; });
    }
    return this._readyP;
  }

  /** 对应 db-simple.initDatabase 的"文件不存在 → 写初始 settings" */
  async _seedTenant() {
    await client.ensureSchema();
    const r = await client.query('SELECT 1 FROM settings WHERE tenant = $1 LIMIT 1', [this.tenant]);
    if (r.rows.length) return;
    const defaults = {
      app_version: '4.2.0',
      first_run: '1',
      ...this._defaultArkSettings(),
    };
    await client.transaction(async (q) => {
      for (const [key, value] of Object.entries(defaults)) {
        await q('INSERT INTO settings (tenant, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, key) DO NOTHING',
          [this.tenant, key, J(value)]);
      }
    });
  }

  async _tx(fn) {
    await this._ready();
    return client.transaction(fn);
  }

  async _q(text, params) {
    await this._ready();
    return client.query(text, params);
  }

  /** 严格 `row.id === id` 取一行（返回 doc；找不到 null） */
  async _findById(q, table, id, forUpdate = false) {
    const sid = strictId(id);
    if (sid === null) return null;
    const r = await q(`SELECT doc FROM ${table} WHERE tenant = $1 AND id = $2${forUpdate ? ' FOR UPDATE' : ''}`, [this.tenant, sid]);
    return r.rows.length ? r.rows[0].doc : null;
  }

  /** `Number(row.id) === Number(id)` 语义取一行 */
  async _findByNumericId(q, table, id, forUpdate = false) {
    const n = Number(id);
    if (!Number.isSafeInteger(n)) return null;
    const r = await q(`SELECT doc FROM ${table} WHERE tenant = $1 AND id = $2${forUpdate ? ' FOR UPDATE' : ''}`, [this.tenant, n]);
    return r.rows.length ? r.rows[0].doc : null;
  }

  async _docs(q, sql, params) {
    const r = await q(sql, params);
    return r.rows.map((row) => row.doc);
  }

  /**
   * 带主键撞车重试的插入（必须在事务内：用 SAVEPOINT 兜底并发抢到同一 id 的情况）。
   * rowFor(id) 返回列对象（含 doc 已写好该 id）；返回最终使用的 id。
   */
  async _insertWithRetry(q, table, startId, rowFor) {
    let cur = startId;
    for (let attempt = 0; attempt < 10000; attempt++) {
      const dup = await q(`SELECT 1 FROM ${table} WHERE tenant = $1 AND id = $2`, [this.tenant, cur]);
      if (dup.rows.length) { cur += 1; continue; }
      const row = rowFor(cur);
      const cols = Object.keys(row);
      const vals = cols.map((c) => row[c]);
      const ph = cols.map((c, i) => (JSONB_COLS.has(c) ? `$${i + 1}::jsonb` : `$${i + 1}`));
      const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph.join(', ')})`;
      if (!client.inTransaction()) {
        await q(sql, vals);
        return cur;
      }
      await q('SAVEPOINT yk_ins');
      try {
        await q(sql, vals);
        await q('RELEASE SAVEPOINT yk_ins');
        return cur;
      } catch (e) {
        if (e && e.code === '23505') {
          await q('ROLLBACK TO SAVEPOINT yk_ins');
          cur += 1;
          continue;
        }
        throw e;
      }
    }
    throw new Error(`[db-pg] ${table} 主键连续撞车超过上限（起始 id ${startId}）`);
  }

  async _insertPlain(q, table, row) {
    const cols = Object.keys(row);
    const vals = cols.map((c) => row[c]);
    const ph = cols.map((c, i) => (JSONB_COLS.has(c) ? `$${i + 1}::jsonb` : `$${i + 1}`));
    await q(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph.join(', ')})`, vals);
  }

  async _updateRow(q, table, id, cols) {
    const keys = Object.keys(cols);
    const sets = keys.map((k, i) => `${k} = $${i + 3}${JSONB_COLS.has(k) ? '::jsonb' : ''}`);
    await q(`UPDATE ${table} SET ${sets.join(', ')} WHERE tenant = $1 AND id = $2`, [this.tenant, id, ...keys.map((k) => cols[k])]);
  }

  // 各表索引列（从 doc 派生；每次写都重算，保证列与 doc 一致）
  _notebookCols(doc) { return { doc: J(doc), updated_at: strOrNull(doc.updatedAt) }; }
  _frameworkCols(doc) { return { notebook_id: numOrNull(doc.notebookId), doc: J(doc) }; }
  _moduleCols(doc) { return { notebook_id: numOrNull(doc.notebookId), doc: J(doc) }; }
  _artifactCols(doc) {
    return {
      notebook_id: numOrNull(doc.notebookId),
      type: strOrNull(doc.type),
      stage: strOrNull(doc.stage),
      status: strOrNull(doc.status),
      lesson_number: intOrNull(doc.metadata && doc.metadata.lessonNumber),
      confirmed: boolOrNull(doc.confirmed),
      doc: J(doc),
      updated_at: strOrNull(doc.updatedAt),
    };
  }
  _operationCols(doc) { return { notebook_id: numOrNull(doc.notebookId), doc: J(doc), created_at: strOrNull(doc.createdAt) }; }
  _eventCols(doc) { return { notebook_id: numOrNull(doc.notebookId), doc: J(doc), created_at: strOrNull(doc.createdAt) }; }
  _resourceCols(doc) { return { notebook_id: numOrNull(doc.notebookId), storage_path: strOrNull(doc.storagePath), doc: J(doc) }; }

  // ═══════════════════════════════════════════════════════════════
  //  笔记本（Notebooks）
  // ═══════════════════════════════════════════════════════════════

  async createNotebook(data) {
    // strict-write 白名单检查（与 db-simple 逐字一致）
    const _knownKeys = new Set([
      'name', 'courseCode', 'totalHours', 'hoursPerSession', 'minutesPerHour',
      'theoryHours', 'practiceHours', 'grade', 'prerequisite', 'description',
      'workspacePath', 'currentStage', 'teacher', 'school', 'department', 'semester',
      'className', 'textbook', 'softwareTools', 'jobTargets', 'industryScenarios',
      'learnerProfile', 'teachingMaterials', 'linkedResources', 'researchNotes',
      'courseMaterials', 'schoolFullName', 'schoolPresetId', 'termsPerYear',
      'weeksPerTerm', 'sessionsPerWeek', 'contentLevelKey', 'implementationData',
      'normPackRef', 'normPack',   // 2026-09-30 C3：学校规范包（老师显式选包才有；白名单第三次咬人前补上，两个后端同步）
      'teacherPrefs',              // 2026-09-30 D1：老师偏好记忆 { v:1, items }（只在带了才写；两个后端同步，verify-db-pg-parity 覆盖）
    ]);
    const _unknown = Object.keys(data || {}).filter((k) => !_knownKeys.has(k));
    if (_unknown.length) {
      const msg = '[strict-write] createNotebook 收到白名单外字段（会被丢弃）：' + _unknown.join(', ')
        + ' —— 新字段请加进 db-simple.createNotebook 白名单';
      let strict = process.env.YUKE_STRICT === '1';
      try { strict = strict || !require('../host/electron').app.isPackaged; } catch (_) { /* 非 Electron 环境按 env */ }
      if (strict) throw new Error(msg);
      console.error(msg);
    }

    const notebook = {
      id: Date.now(),
      name: data.name,
      courseCode: data.courseCode || null,
      totalHours: data.totalHours,
      hoursPerSession: data.hoursPerSession || 0,
      minutesPerHour: data.minutesPerHour || 0,
      theoryHours: data.theoryHours || 0,
      practiceHours: data.practiceHours || 0,
      grade: data.grade || null,
      prerequisite: data.prerequisite || null,
      description: data.description || null,
      workspacePath: data.workspacePath || null,
      currentStage: data.currentStage || 'material',
      teachingSchedule: null,
      currentFrameworkId: null,
      teacher: data.teacher || '',
      school: data.school || '',
      department: data.department || '',
      semester: data.semester || '',
      className: data.className || '',
      textbook: data.textbook || '',
      softwareTools: data.softwareTools || '',
      jobTargets: data.jobTargets || '',
      industryScenarios: data.industryScenarios || '',
      learnerProfile: data.learnerProfile || '',
      teachingMaterials: data.teachingMaterials || '',
      linkedResources: data.linkedResources || [],
      researchNotes: data.researchNotes || null,
      courseMaterials: Array.isArray(data.courseMaterials) ? data.courseMaterials : [],
      schoolFullName: data.schoolFullName || '',
      schoolPresetId: data.schoolPresetId || '',
      termsPerYear: Number(data.termsPerYear) || 0,
      weeksPerTerm: Number(data.weeksPerTerm) || 0,
      sessionsPerWeek: Number(data.sessionsPerWeek) || 0,
      contentLevelKey: data.contentLevelKey || '',
      implementationData: data.implementationData || null,
      // 2026-09-30 C3：规范包引用 + 快照——只在显式选包时才有这两个键；没选包的课程 notebook 字段集与改动前逐字相同
      ...(data.normPackRef && typeof data.normPackRef === 'object' ? { normPackRef: data.normPackRef, normPack: data.normPack || null } : {}),
      // 2026-09-30 D1：老师偏好——只在带了才有这个键；没带的课程 notebook 字段集与改动前逐字相同
      ...(data.teacherPrefs && typeof data.teacherPrefs === 'object' ? { teacherPrefs: data.teacherPrefs } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    return this._tx(async (q) => {
      const id = await this._insertWithRetry(q, 'notebooks', notebook.id, (nid) => {
        notebook.id = nid;
        return { tenant: this.tenant, id: nid, ...this._notebookCols(notebook) };
      });
      const ws = {
        notebookId: id,
        currentStage: notebook.currentStage || 'material',
        unlockedStages: START_STAGES.slice(),
        currentArtifactRefs: {},
        updatedAt: new Date().toISOString()
      };
      // db-simple 是 push；若已有同 notebookId 的状态，find 仍取旧的 → 这里 DO NOTHING 等价
      await q('INSERT INTO workflow_states (tenant, notebook_id, doc) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, notebook_id) DO NOTHING',
        [this.tenant, id, J(ws)]);
      return notebook;
    });
  }

  async getAllNotebooks() {
    await this._ready();
    const docs = await this._docs(client.query.bind(client), 'SELECT doc FROM notebooks WHERE tenant = $1 ORDER BY seq', [this.tenant]);
    return docs.sort(byNotebookUpdatedDesc);
  }

  async getNotebookById(id) {
    await this._ready();
    const doc = await this._findById(client.query.bind(client), 'notebooks', id);
    return doc === null ? undefined : doc;   // db-simple 用 find：未命中是 undefined
  }

  async updateNotebook(id, updateData) {
    return this._tx(async (q) => {
      const cur = await this._findById(q, 'notebooks', id, true);
      if (!cur) return null;
      const next = {
        ...cur,
        ...updateData,
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'notebooks', strictId(id), this._notebookCols(next));
      return next;
    });
  }

  async deleteNotebook(id) {
    const sid = strictId(id);
    if (sid === null) { await this._ready(); return; }   // `nb.id !== id` 对非数字永远为真 → 什么都不删
    return this._tx(async (q) => {
      await q('DELETE FROM notebooks WHERE tenant = $1 AND id = $2', [this.tenant, sid]);
      // 级联：db-simple 用 `x.notebookId !== id` 严格比较 → 只删 notebookId 为同值数字的行
      for (const table of ['modules', 'frameworks', 'artifacts', 'operations', 'backend_events']) {
        await q(`DELETE FROM ${table} WHERE tenant = $1 AND notebook_id = $2 AND jsonb_typeof(doc->'notebookId') = 'number'`, [this.tenant, sid]);
      }
      await q(`DELETE FROM workflow_states WHERE tenant = $1 AND notebook_id = $2 AND jsonb_typeof(doc->'notebookId') = 'number'`, [this.tenant, sid]);
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  框架（Frameworks）
  // ═══════════════════════════════════════════════════════════════

  async createFramework(notebookId, content, mode = 'append') {
    return this._tx(async (q) => {
      const notebook = await this._findById(q, 'notebooks', notebookId, true);
      if (!notebook) {
        throw new Error('Notebook not found');
      }

      if (mode === 'overwrite' && notebook.currentFrameworkId) {
        const updated = await this.updateFramework(notebook.currentFrameworkId, content);
        notebook.updatedAt = new Date().toISOString();
        await this._updateRow(q, 'notebooks', strictId(notebookId), this._notebookCols(notebook));
        return updated;
      }

      const p = [this.tenant];
      const where = strictEq('notebookId', notebookId, p, 'notebook_id');
      const existing = await this._docs(q, `SELECT doc FROM frameworks WHERE tenant = $1 AND ${where} ORDER BY seq`, p);
      const versions = existing.map((f) => f.version || 0);
      const nextVersion = (versions.length ? Math.max(...versions) : 0) + 1;

      const framework = {
        id: Date.now(),
        notebookId,
        version: nextVersion,
        content,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      await this._insertWithRetry(q, 'frameworks', framework.id, (fid) => {
        framework.id = fid;
        return { tenant: this.tenant, id: fid, ...this._frameworkCols(framework) };
      });
      notebook.currentFrameworkId = framework.id;
      notebook.updatedAt = new Date().toISOString();
      await this._updateRow(q, 'notebooks', strictId(notebookId), this._notebookCols(notebook));
      return framework;
    });
  }

  async updateFramework(frameworkId, content) {
    return this._tx(async (q) => {
      const cur = await this._findById(q, 'frameworks', frameworkId, true);
      if (!cur) {
        throw new Error('Framework not found');
      }
      const next = {
        ...cur,
        content,
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'frameworks', strictId(frameworkId), this._frameworkCols(next));
      return next;
    });
  }

  async listFrameworks(notebookId) {
    await this._ready();
    const p = [this.tenant];
    const where = strictEq('notebookId', notebookId, p, 'notebook_id');
    const docs = await this._docs(client.query.bind(client), `SELECT doc FROM frameworks WHERE tenant = $1 AND ${where} ORDER BY seq`, p);
    return docs.sort((a, b) => (b.version || 0) - (a.version || 0));
  }

  async getCurrentFramework(notebookId) {
    await this._ready();
    const notebook = await this._findById(client.query.bind(client), 'notebooks', notebookId);
    if (!notebook) return null;

    if (notebook.currentFrameworkId) {
      return (await this._findById(client.query.bind(client), 'frameworks', notebook.currentFrameworkId)) || null;
    }

    return (await this.listFrameworks(notebookId))[0] || null;
  }

  async setCurrentFramework(notebookId, frameworkId) {
    return this._tx(async (q) => {
      const notebook = await this._findById(q, 'notebooks', notebookId, true);
      if (!notebook) {
        throw new Error('Notebook not found');
      }
      const fw = await this._findById(q, 'frameworks', frameworkId);
      const exists = fw && fw.notebookId === notebookId ? fw : null;
      if (!exists) {
        throw new Error('Framework not found');
      }
      notebook.currentFrameworkId = frameworkId;
      notebook.updatedAt = new Date().toISOString();
      await this._updateRow(q, 'notebooks', strictId(notebookId), this._notebookCols(notebook));
      return exists;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  工作流状态（workflowStates）
  // ═══════════════════════════════════════════════════════════════

  _wsKey(notebookId) {
    const n = strictId(notebookId);
    if (n === null) {
      throw new Error('[db-pg] workflowStates.notebookId 必须是数字（收到 ' + typeof notebookId + '：' + String(notebookId) + '）');
    }
    return n;
  }

  async getWorkflowState(notebookId) {
    await this._ready();
    const n = strictId(notebookId);
    if (n !== null) {
      const r = await client.query('SELECT doc FROM workflow_states WHERE tenant = $1 AND notebook_id = $2', [this.tenant, n]);
      if (r.rows.length) return r.rows[0].doc;
    }
    return {
      notebookId,
      currentStage: 'material',
      unlockedStages: START_STAGES.slice(),
      currentArtifactRefs: {},
      updatedAt: new Date().toISOString()
    };
  }

  async upsertWorkflowState(notebookId, patch = {}, expectedFields = null) {
    const n = this._wsKey(notebookId);
    return this._tx(async (q) => {
      const r = await q('SELECT doc FROM workflow_states WHERE tenant = $1 AND notebook_id = $2 FOR UPDATE', [this.tenant, n]);
      const existing = r.rows.length ? r.rows[0].doc : null;
      const base = existing === null
        ? {
            notebookId,
            currentStage: 'material',
            unlockedStages: START_STAGES.slice(),
            currentArtifactRefs: {},
            updatedAt: new Date().toISOString()
          }
        : existing;
      if (expectedFields) {
        for (const [key, expected] of Object.entries(expectedFields)) {
          if (!require('node:util').isDeepStrictEqual(base[key] ?? null, expected ?? null)) throw new Error('锚点库或候选已改变，请重新读取；本次未覆盖');
        }
      }
      const next = {
        ...base,
        ...patch,
        currentArtifactRefs: {
          ...(base.currentArtifactRefs || {}),
          ...((patch && patch.currentArtifactRefs) || {})
        },
        unlockedStages: Array.isArray(patch.unlockedStages)
          ? patch.unlockedStages
          : (Array.isArray(base.unlockedStages) ? base.unlockedStages : ['framework']),
        updatedAt: new Date().toISOString()
      };
      if (existing === null) {
        await q('INSERT INTO workflow_states (tenant, notebook_id, doc) VALUES ($1, $2, $3::jsonb)', [this.tenant, n, J(next)]);
      } else {
        await q('UPDATE workflow_states SET doc = $3::jsonb WHERE tenant = $1 AND notebook_id = $2', [this.tenant, n, J(next)]);
      }
      return next;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  产物（Artifacts）
  // ═══════════════════════════════════════════════════════════════

  /**
   * 本体闸门需要的"同租户现役产物"上下文。ontology.checkDuplicates 只看
   * 同 notebookId(===) + 同 type + 同节次，所以按 notebook_id/type 取超集即可，
   * 严格比较由 ontology 自己在 JS 里做（与 db-simple 传全库等价）。
   */
  async _artifactsForOntology(q, artifact) {
    const nb = numOrNull(artifact && artifact.notebookId);
    const type = artifact && artifact.type;
    const p = [this.tenant];
    const conds = [];
    if (nb === null) conds.push('notebook_id IS NULL');
    else { p.push(nb); conds.push(`notebook_id = $${p.length}`); }
    if (typeof type === 'string') { p.push(type); conds.push(`type = $${p.length}`); }
    else conds.push('type IS NULL');
    return this._docs(q, `SELECT doc FROM artifacts WHERE tenant = $1 AND ${conds.join(' AND ')} ORDER BY seq`, p);
  }

  async createArtifact(artifactData = {}, options = {}) {
    const now = new Date().toISOString();
    const item = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      schemaVersion: Number(artifactData.schemaVersion) || 1,
      notebookId: artifactData.notebookId,
      type: artifactData.type || 'unknown',
      stage: artifactData.stage || 'unknown',
      title: artifactData.title || artifactData.type || '未命名产物',
      content: artifactData.content ?? null,
      metadata: (artifactData.metadata && typeof artifactData.metadata === 'object') ? artifactData.metadata : {},
      format: artifactData.format || 'json',
      status: artifactData.status || 'generated',
      version: Number(artifactData.version) || 1,
      confirmed: Boolean(artifactData.confirmed),
      dirty: Boolean(artifactData.dirty),
      dirtyReason: artifactData.dirtyReason || null,
      dirtyAt: artifactData.dirty ? now : null,
      lockedByUser: artifactData.lockedByUser !== undefined
        ? Boolean(artifactData.lockedByUser)
        : Boolean(artifactData.confirmed),
      parentArtifactId: artifactData.parentArtifactId || null,
      sourceArtifactIds: Array.isArray(artifactData.sourceArtifactIds) ? artifactData.sourceArtifactIds : [],
      storagePath: artifactData.storagePath || null,
      previewText: artifactData.previewText || null,
      diffSummary: artifactData.diffSummary || null,
      reviewFlags: Array.isArray(artifactData.reviewFlags) ? artifactData.reviewFlags : [],
      validationResults: Array.isArray(artifactData.validationResults) ? artifactData.validationResults : [],
      sourceRefs: Array.isArray(artifactData.sourceRefs) ? artifactData.sourceRefs : [],
      blockingIssues: Array.isArray(artifactData.blockingIssues) ? artifactData.blockingIssues : [],
      lifecycle: artifactData.lifecycle && typeof artifactData.lifecycle === 'object'
        ? artifactData.lifecycle
        : {
            generatedAt: now,
            confirmedAt: artifactData.confirmed ? now : null
          },
      createdAt: now,
      updatedAt: now
    };
    return this._tx(async (q) => {
      const lectureWrite = item.type === 'lecture_final' && item.stage === 'lecture';
      const pptSourceWrite = (item.type === 'ppt_outline' && item.stage === 'ppt') || (item.type === 'design_doc' && item.stage === 'design');
      if ((lectureWrite || pptSourceWrite) && numOrNull(item.notebookId) !== null) {
        // Missing targets have no artifact row to lock. Ordinary source/target
        // writers take the same notebook lock as the guarded batch save.
        await this._findById(q, 'notebooks', item.notebookId, true);
      }
      if (options.pptBatchScope) {
        const rows=await this._docs(q,'SELECT doc FROM artifacts WHERE tenant=$1 AND notebook_id=$2 ORDER BY seq FOR UPDATE',[this.tenant,item.notebookId]);
        require('../services/ppt-batch-write-guard.service').assertPptBatchScope(rows,item,options.pptBatchScope);
      }
      // 本体写入闸：hard 违反抛错 → 事务里什么都没写
      const others = await this._artifactsForOntology(q, item);
      if (lectureWrite && Object.hasOwn(options, 'expectedLatestLectureRevision')) {
        require('../services/lecture-context.service').assertLatestLectureRevision(others, item, options.expectedLatestLectureRevision);
      }
      require('../v2/ontology').enforceOnWrite(item, others);
      await this._insertWithRetry(q, 'artifacts', item.id, (aid) => {
        item.id = aid;
        return { tenant: this.tenant, id: aid, ...this._artifactCols(item) };
      });
      return item;
    });
  }

  async updateArtifact(artifactId, patch = {}, options = {}) {
    const result = await this._tx(async (q) => {
      const stageScope=options.stageUnitScope;
      const scopeBook=stageScope?await this._findById(q,'notebooks',stageScope.notebookId,true):null;
      // Lock source and target in notebook -> artifact order, including normal
      // editor saves, so a new design cannot slip between CAS and persistence.
      if (!stageScope) {
        const peek=await this._findById(q,'artifacts',artifactId);
        if (peek && ((peek.type==='ppt_outline' && peek.stage==='ppt') || (peek.type==='design_doc' && peek.stage==='design')))
          await this._findById(q,'notebooks',peek.notebookId,true);
      }
      const current = await this._findById(q, 'artifacts', artifactId, true);
      if (!current) {
        throw new Error('Artifact not found');
      }
      if (options.expectedRevision && require('../services/artifact-revision.service').version(current) !== options.expectedRevision) throw new Error('正文已变化，请刷新审阅内容后重新修改');
      let stageRows;
      if(stageScope){
        if(Number(artifactId)!==stageScope.artifactId)throw Error('复核目标与当前产物不一致');
        const nb=stageScope.notebookId;
        const wf=await q('SELECT doc FROM workflow_states WHERE tenant=$1 AND notebook_id=$2 FOR SHARE',[this.tenant,nb]);
        stageRows=(await q('SELECT id,doc FROM artifacts WHERE tenant=$1 AND notebook_id=$2 ORDER BY seq FOR UPDATE',[this.tenant,nb])).rows;
        require('../services/stage-unit-review.service').verifyStoredScope(stageScope,scopeBook,stageRows.map(r=>r.doc),wf.rows[0]?.doc,patch.confirmed===true);
      }
      const normalizedPatch = { ...patch };
      if (patch.confirmed === true && patch.lockedByUser === undefined) {
        normalizedPatch.lockedByUser = true;
      }
      if (patch.confirmed === false) {
        normalizedPatch.confirmedAt = null;
        if (patch.lockedByUser === undefined) normalizedPatch.lockedByUser = false;
      }
      if (patch.confirmed === true) {
        if (patch.dirty === undefined) { normalizedPatch.dirty = false; normalizedPatch.dirtyReason = null; normalizedPatch.dirtyAt = null; }
        const prevMeta = current.metadata || {};
        const mergedMeta = { ...prevMeta, ...(patch.metadata || {}) };
        if (mergedMeta.autoPath && mergedMeta.autoPath.reviewed !== true) {
          normalizedPatch.metadata = { ...mergedMeta, autoPath: { ...mergedMeta.autoPath, reviewed: true, reviewedAt: new Date().toISOString() } };
        }
      }
      const _prevLifecycle = current.lifecycle || {};
      let _nextLifecycle = patch.lifecycle && typeof patch.lifecycle === 'object'
        ? { ..._prevLifecycle, ...patch.lifecycle }
        : {
            ..._prevLifecycle,
            confirmedAt: patch.confirmed
              ? (_prevLifecycle.confirmedAt || new Date().toISOString())
              : _prevLifecycle.confirmedAt || null,
          };
      if (patch.confirmed === false) _nextLifecycle = { ..._nextLifecycle, confirmedAt: null };
      const nextArtifact = {
        ...current,
        ...normalizedPatch,
        sourceArtifactIds: Array.isArray(patch.sourceArtifactIds)
          ? patch.sourceArtifactIds
          : current.sourceArtifactIds || [],
        reviewFlags: Array.isArray(patch.reviewFlags)
          ? patch.reviewFlags
          : current.reviewFlags || [],
        validationResults: Array.isArray(patch.validationResults)
          ? patch.validationResults
          : current.validationResults || [],
        sourceRefs: Array.isArray(patch.sourceRefs)
          ? patch.sourceRefs
          : current.sourceRefs || [],
        blockingIssues: Array.isArray(patch.blockingIssues)
          ? patch.blockingIssues
          : current.blockingIssues || [],
        lifecycle: _nextLifecycle,
        updatedAt: new Date().toISOString()
      };
      // 本体写入闸：hard 违反 → 抛错 → 事务回滚，内存磁盘都不动
      const others = await this._artifactsForOntology(q, nextArtifact);
      if (options.pptBatchScope) {
        const rows=await this._docs(q,'SELECT doc FROM artifacts WHERE tenant=$1 AND notebook_id=$2 ORDER BY seq FOR UPDATE',[this.tenant,current.notebookId]);
        require('../services/ppt-batch-write-guard.service').assertPptBatchScope(rows,nextArtifact,options.pptBatchScope);
      }
      require('../v2/ontology').enforceOnWrite(nextArtifact, others);
      await this._updateRow(q, 'artifacts', strictId(artifactId), this._artifactCols(nextArtifact));
      if(stageScope && options.invalidateStageUnits){
        const {affectedByScope}=require('../services/stage-unit-review.service');
        for(const r of stageRows)if(affectedByScope(stageScope,r.doc)){
          const next={...r.doc,dirty:true,dirtyAt:nextArtifact.updatedAt,dirtyReason:'本节上游已修改或确认'};
          await this._updateRow(q,'artifacts',r.id,this._artifactCols(next));
        }
      }
      return nextArtifact;
    });
    // INV5 执法端（确认即顶旧）：与 db-simple 一样在写入之后、事务之外执行，失败不阻断确认
    if (patch && patch.confirmed === true) {
      try {
        const { BY_LESSON_TYPES } = require('../v2/ontology');
        const ln = Number(result.metadata && result.metadata.lessonNumber) || Number(result.content && result.content.lessonMeta && result.content.lessonMeta.lessonNumber) || 0;
        if (BY_LESSON_TYPES.has(String(result.type)) && ln > 0) {
          await require('../services/design-dedupe.service').dedupeNotebookArtifacts(this, result.notebookId, result.type, { keepId: result.id,lessonNumber:options.stageUnitScope?.lessonNumber });
        }
      } catch (e) { console.warn('[db] 确认即顶旧失败（不阻断确认）：' + e.message); }
    }
    return result;
  }

  async markArtifactConfirmed(artifactId) {
    return this.updateArtifact(artifactId, {
      confirmed: true,
      status: 'confirmed',
      confirmedAt: new Date().toISOString(),
    });
  }

  async setArtifactLock(artifactId, locked) {
    return this._tx(async (q) => {
      const cur = await this._findById(q, 'artifacts', artifactId, true);
      if (!cur) return null;
      const next = {
        ...cur,
        lockedByUser: Boolean(locked),
        updatedAt: new Date().toISOString(),
      };
      await this._updateRow(q, 'artifacts', strictId(artifactId), this._artifactCols(next));
      return next;
    });
  }

  async isArtifactLocked(artifactId) {
    await this._ready();
    const item = await this._findById(client.query.bind(client), 'artifacts', artifactId);
    return item ? Boolean(item.lockedByUser) : false;
  }

  async isLatestArtifactLocked(notebookId, type, stage = '') {
    const latest = await this.getLatestArtifact(notebookId, type, stage);
    return latest ? Boolean(latest.lockedByUser) : false;
  }

  async getArtifactById(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    await this._ready();
    return (await this._findByNumericId(client.query.bind(client), 'artifacts', n)) || null;
  }

  async getArtifactsByNotebook(notebookId) {
    return (await this.listArtifacts({ notebookId: Number(notebookId) })) || [];
  }

  async listArtifacts(filters = {}) {
    await this._ready();
    const notebookId = Number(filters.notebookId) || null;
    const type = filters.type || '';
    const stage = filters.stage || '';
    const p = [this.tenant];
    const conds = ['tenant = $1'];
    if (notebookId) { p.push(notebookId); conds.push(`notebook_id = $${p.length}`); }
    if (type) { p.push(String(type)); conds.push(`type = $${p.length}`); }
    if (stage) { p.push(String(stage)); conds.push(`stage = $${p.length}`); }
    const docs = await this._docs(client.query.bind(client), `SELECT doc FROM artifacts WHERE ${conds.join(' AND ')} ORDER BY seq`, p);
    return docs
      .filter((item) => {
        // 与 db-simple 同款严格过滤（SQL 已缩小范围，这里兜住 type/stage 非字符串等边角）
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (type && item.type !== type) return false;
        if (stage && item.stage !== stage) return false;
        return true;
      })
      .sort(byUpdatedDesc);
  }

  async getLatestArtifact(notebookId, type, stage = '') {
    return (await this.listArtifacts({ notebookId, type, stage }))[0] || null;
  }

  // ═══════════════════════════════════════════════════════════════
  //  操作记录（Operations）
  // ═══════════════════════════════════════════════════════════════

  async createOperation(operationData = {}) {
    const now = new Date().toISOString();
    const item = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      notebookId: operationData.notebookId,
      stage: operationData.stage || 'framework',
      action: operationData.action || 'unknown',
      status: operationData.status || 'running',
      summary: operationData.summary || null,
      input: operationData.input ?? null,
      output: operationData.output ?? null,
      error: operationData.error || null,
      warnings: Array.isArray(operationData.warnings) ? operationData.warnings : [],
      outputArtifactIds: Array.isArray(operationData.outputArtifactIds) ? operationData.outputArtifactIds : [],
      metadata: operationData.metadata && typeof operationData.metadata === 'object' ? operationData.metadata : {},
      startedAt: operationData.startedAt || now,
      finishedAt: operationData.finishedAt || null,
      createdAt: now,
      updatedAt: now
    };
    return this._tx(async (q) => {
      await this._insertWithRetry(q, 'operations', item.id, (oid) => {
        item.id = oid;
        return { tenant: this.tenant, id: oid, ...this._operationCols(item) };
      });
      // 环形上限 500 条/租户：滚掉最旧
      await q('DELETE FROM operations WHERE tenant = $1 AND seq NOT IN (SELECT seq FROM operations WHERE tenant = $1 ORDER BY seq DESC LIMIT 500)', [this.tenant]);
      return item;
    });
  }

  async updateOperation(operationId, patch = {}) {
    return this._tx(async (q) => {
      const current = await this._findById(q, 'operations', operationId, true);
      if (!current) {
        throw new Error('Operation not found');
      }
      const next = {
        ...current,
        ...patch,
        warnings: Array.isArray(patch.warnings) ? patch.warnings : (current.warnings || []),
        outputArtifactIds: Array.isArray(patch.outputArtifactIds)
          ? patch.outputArtifactIds
          : (current.outputArtifactIds || []),
        metadata: patch.metadata && typeof patch.metadata === 'object'
          ? { ...(current.metadata || {}), ...patch.metadata }
          : (current.metadata || {}),
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'operations', strictId(operationId), this._operationCols(next));
      return next;
    });
  }

  async compressOperationDetail(operationId, options = {}) {
    return this._tx(async (q) => {
      const op = await this._findById(q, 'operations', operationId, true);
      if (!op) return null;
      const level = options.level || 'auto';

      if (op._compressed) {
        if (level === 'auto') return op;
        if (op._compressed === level) return op;
      }

      if (level === 'auto') {
        if (op.status !== 'completed') return op;
      }

      const compressed = { ...op };
      if (level === 'archive') {
        compressed.input = null;
        compressed.output = null;
        compressed.warnings = [];
        compressed.metadata = { _archived: true };
        compressed._compressed = 'archive';
      } else {
        compressed.input = _summarizeInput(op.input);
        compressed.output = _summarizeOutput(op.output);
        compressed.warnings = Array.isArray(op.warnings) ? op.warnings.slice(0, 3) : [];
        compressed.metadata = _summarizeMetadata(op.metadata);
        compressed._compressed = 'success_summary';
      }
      compressed.updatedAt = new Date().toISOString();
      await this._updateRow(q, 'operations', strictId(operationId), this._operationCols(compressed));
      return compressed;
    });
  }

  async compactOperationsByNotebook(notebookId, options = {}) {
    return this._tx(async (q) => {
      const level = options.level || 'auto';
      const beforeIso = typeof options.beforeIso === 'string' ? options.beforeIso : null;
      const includeRunning = Boolean(options.includeRunning);

      let compressedCount = 0;
      let skippedCount = 0;
      let byteSavedEstimate = 0;

      // db-simple 遍历全部 operation（别的笔记本也计入 skipped）——照抄
      const ops = await this._docs(q, 'SELECT doc FROM operations WHERE tenant = $1 ORDER BY seq', [this.tenant]);
      for (let i = 0; i < ops.length; i++) {
        const op = ops[i];
        if (Number(op.notebookId) !== Number(notebookId)) { skippedCount++; continue; }
        if (!includeRunning && op.status === 'running') { skippedCount++; continue; }
        if (beforeIso && (op.createdAt || '') >= beforeIso) { skippedCount++; continue; }
        if (op._compressed === level) { skippedCount++; continue; }

        const beforeBytes = JSON.stringify(op).length;
        const result = await this.compressOperationDetail(op.id, { level });
        if (result && result._compressed) {
          compressedCount++;
          const afterBytes = JSON.stringify(result).length;
          byteSavedEstimate += Math.max(0, beforeBytes - afterBytes);
        } else {
          skippedCount++;
        }
      }
      return { compressedCount, skippedCount, byteSavedEstimate };
    });
  }

  async listOperations(filters = {}) {
    await this._ready();
    const notebookId = Number(filters.notebookId) || null;
    const stage = filters.stage || '';
    const status = filters.status || '';
    const action = filters.action || '';
    const limit = Number(filters.limit) || 0;
    const p = [this.tenant];
    const conds = ['tenant = $1'];
    if (notebookId) { p.push(notebookId); conds.push(`notebook_id = $${p.length}`); }
    const docs = await this._docs(client.query.bind(client), `SELECT doc FROM operations WHERE ${conds.join(' AND ')} ORDER BY seq`, p);
    const items = docs
      .filter((item) => {
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (stage && item.stage !== stage) return false;
        if (status && item.status !== status) return false;
        if (action && item.action !== action) return false;
        return true;
      })
      .sort(byUpdatedDesc);
    return limit > 0 ? items.slice(0, limit) : items;
  }

  // ═══════════════════════════════════════════════════════════════
  //  后端事件（backendEvents）
  // ═══════════════════════════════════════════════════════════════

  async createBackendEvent(eventData = {}) {
    const now = new Date().toISOString();
    const item = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      notebookId: Number(eventData.notebookId) || null,
      scope: eventData.scope || 'system',
      type: eventData.type || 'unknown',
      stage: eventData.stage || '',
      artifactId: eventData.artifactId || null,
      payload: eventData.payload && typeof eventData.payload === 'object' ? eventData.payload : {},
      createdAt: now,
      updatedAt: now
    };
    return this._tx(async (q) => {
      await this._insertWithRetry(q, 'backend_events', item.id, (eid) => {
        item.id = eid;
        return { tenant: this.tenant, id: eid, ...this._eventCols(item) };
      });
      // 环形上限 1000 条/租户
      await q('DELETE FROM backend_events WHERE tenant = $1 AND seq NOT IN (SELECT seq FROM backend_events WHERE tenant = $1 ORDER BY seq DESC LIMIT 1000)', [this.tenant]);
      return item;
    });
  }

  async listBackendEvents(filters = {}) {
    await this._ready();
    const notebookId = Number(filters.notebookId) || null;
    const type = String(filters.type || '').trim();
    const stage = String(filters.stage || '').trim();
    const limit = Number(filters.limit) || 0;
    const p = [this.tenant];
    const conds = ['tenant = $1'];
    if (notebookId) { p.push(notebookId); conds.push(`notebook_id = $${p.length}`); }
    const docs = await this._docs(client.query.bind(client), `SELECT doc FROM backend_events WHERE ${conds.join(' AND ')} ORDER BY seq`, p);
    const items = docs
      .filter((item) => {
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (type && item.type !== type) return false;
        if (stage && item.stage !== stage) return false;
        return true;
      })
      .sort(byUpdatedDesc);
    return limit > 0 ? items.slice(0, limit) : items;
  }

  // ═══════════════════════════════════════════════════════════════
  //  教学进度表（Teaching Schedule）
  // ═══════════════════════════════════════════════════════════════

  async saveTeachingSchedule(notebookId, schedule) {
    const updated = await this.updateNotebook(notebookId, { teachingSchedule: schedule });
    if (!updated) {
      throw new Error('Notebook not found');
    }
    return updated.teachingSchedule;
  }

  async getTeachingSchedule(notebookId) {
    const notebook = await this.getNotebookById(notebookId);
    return notebook ? (notebook.teachingSchedule || null) : null;
  }

  // ═══════════════════════════════════════════════════════════════
  //  模块（Modules）
  // ═══════════════════════════════════════════════════════════════

  async createModule(notebookId, moduleData) {
    const module = {
      id: Date.now(),
      notebookId: notebookId,
      moduleNumber: moduleData.moduleNumber,
      name: moduleData.name,
      hours: moduleData.hours,
      description: moduleData.description || null,
      objectives: moduleData.objectives || [],
      knowledgePoints: moduleData.knowledgePoints || [],
      teachingMethods: moduleData.teachingMethods || null,
      isCore: Boolean(moduleData.isCore),
      content: moduleData.content || {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    return this._tx(async (q) => {
      await this._insertWithRetry(q, 'modules', module.id, (mid) => {
        module.id = mid;
        return { tenant: this.tenant, id: mid, ...this._moduleCols(module) };
      });
      return module.id;
    });
  }

  async _modulesOf(q, notebookId) {
    const p = [this.tenant];
    const where = strictEq('notebookId', notebookId, p, 'notebook_id');
    return this._docs(q, `SELECT doc FROM modules WHERE tenant = $1 AND ${where} ORDER BY seq`, p);
  }

  async getModulesByNotebook(notebookId) {
    await this._ready();
    const docs = await this._modulesOf(client.query.bind(client), notebookId);
    return docs.sort((a, b) => a.moduleNumber - b.moduleNumber);
  }

  async getModuleById(moduleId) {
    await this._ready();
    return (await this._findById(client.query.bind(client), 'modules', moduleId)) || null;
  }

  async updateModule(moduleId, updateData) {
    return this._tx(async (q) => {
      const cur = await this._findById(q, 'modules', moduleId, true);
      if (!cur) {
        throw new Error('Module not found');
      }
      const next = {
        ...cur,
        ...updateData,
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'modules', strictId(moduleId), this._moduleCols(next));
      return next;
    });
  }

  async deleteModule(moduleId) {
    return this._tx(async (q) => {
      const cur = await this._findById(q, 'modules', moduleId, true);
      if (!cur) {
        throw new Error('Module not found');
      }
      await q('DELETE FROM modules WHERE tenant = $1 AND id = $2', [this.tenant, strictId(moduleId)]);
    });
  }

  async replaceModules(notebookId, modules) {
    return this._tx(async (q) => {
      const previous = await this._modulesOf(q, notebookId);
      const p = [this.tenant];
      const where = strictEq('notebookId', notebookId, p, 'notebook_id');
      await q(`DELETE FROM modules WHERE tenant = $1 AND ${where}`, p);
      const now = new Date().toISOString();
      const normalized = (modules || []).map((moduleData) => ({
        id: Date.now() + Math.floor(Math.random() * 10000),
        notebookId,
        moduleNumber: moduleData.moduleNumber,
        name: moduleData.name,
        hours: moduleData.hours,
        description: moduleData.description || null,
        objectives: moduleData.objectives || [],
        knowledgePoints: moduleData.knowledgePoints || [],
        teachingMethods: moduleData.teachingMethods || null,
        content: (() => {
          const matched = previous.find((item) => {
            const sameNumber = Number(item.moduleNumber) === Number(moduleData.moduleNumber);
            const sameName = String(item.name || '').trim() === String(moduleData.name || '').trim();
            return sameNumber || sameName;
          });
          const prevContent = matched && matched.content && typeof matched.content === 'object'
            ? matched.content
            : {};
          const nextContent = moduleData.content && typeof moduleData.content === 'object'
            ? moduleData.content
            : {};
          return { ...prevContent, ...nextContent };
        })(),
        isCore: Boolean(moduleData.isCore),
        createdAt: now,
        updatedAt: now
      }));
      for (const m of normalized) {
        await this._insertWithRetry(q, 'modules', m.id, (mid) => {
          m.id = mid;
          return { tenant: this.tenant, id: mid, ...this._moduleCols(m) };
        });
      }
      const docs = await this._modulesOf(q, notebookId);
      return docs.sort((a, b) => a.moduleNumber - b.moduleNumber);
    });
  }

  async setModuleStructureImage(moduleId, imageData = {}) {
    return this._tx(async (q) => {
      const prev = await this._findById(q, 'modules', moduleId, true);
      if (!prev) {
        throw new Error('Module not found');
      }
      const prevContent = prev.content && typeof prev.content === 'object' ? prev.content : {};
      const next = {
        ...prev,
        content: {
          ...prevContent,
          structureImagePath: imageData.imagePath || null,
          structureImageUrl: imageData.imageUrl || null,
          structureImageMeta: {
            prompt: imageData.prompt || '',
            model: imageData.model || null,
            resourceId: imageData.resourceId || null,
            updatedAt: new Date().toISOString()
          }
        },
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'modules', strictId(moduleId), this._moduleCols(next));
      return next;
    });
  }

  async updateModuleContent(moduleId, contentPatch = {}, merge = true) {
    return this._tx(async (q) => {
      const prev = await this._findById(q, 'modules', moduleId, true);
      if (!prev) {
        throw new Error('Module not found');
      }
      const prevContent = prev.content && typeof prev.content === 'object' ? prev.content : {};
      const next = {
        ...prev,
        content: merge
          ? { ...prevContent, ...(contentPatch || {}) }
          : { ...(contentPatch || {}) },
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'modules', strictId(moduleId), this._moduleCols(next));
      return next;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  素材资源（Resources）
  // ═══════════════════════════════════════════════════════════════

  async _resourcesWhere(q, { type = '', notebookId = null } = {}) {
    const p = [this.tenant];
    const conds = ['tenant = $1'];
    if (type) { p.push(String(type)); conds.push(`(jsonb_typeof(doc->'type') = 'string' AND doc->>'type' = $${p.length})`); }
    if (notebookId) { p.push(notebookId); conds.push(`notebook_id = $${p.length}`); }
    return this._docs(q, `SELECT doc FROM resources WHERE ${conds.join(' AND ')} ORDER BY seq`, p);
  }

  async listResources(filters = {}) {
    await this._ready();
    const keyword = (filters.keyword || '').toLowerCase();
    const type = filters.type || '';
    const notebookId = filters.notebookId ? Number(filters.notebookId) : null;
    const docs = await this._resourcesWhere(client.query.bind(client), { type, notebookId });
    return docs
      .filter((item) => {
        if (type && item.type !== type) return false;
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (!keyword) return true;
        const text = [
          item.name,
          item.originalName,
          item.tags,
          item.description
        ]
          .flat()
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return text.includes(keyword);
      })
      .sort(byUpdatedDesc);
  }

  async createResource(resourceData, { newlyStored = false } = {}) {
    const now = new Date().toISOString();
    const resource = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      name: resourceData.name || resourceData.originalName || '未命名素材',
      originalName: resourceData.originalName || resourceData.name || '未命名素材',
      type: resourceData.type || 'other',
      notebookId: resourceData.notebookId || null,
      sourcePath: resourceData.sourcePath || null,
      storagePath: resourceData.storagePath || null,
      size: resourceData.size || 0,
      tags: Array.isArray(resourceData.tags) ? resourceData.tags : [],
      description: resourceData.description || '',
      moduleRef: resourceData.moduleRef || null,
      stage: resourceData.stage || null,
      usage: resourceData.usage || null,
      category: resourceData.category || null,
      createdAt: now,
      updatedAt: now,
      ...(newlyStored && resourceData.storagePath ? { firstStoredAt: now } : {})
    };
    return this._tx(async (q) => {
      await this._insertWithRetry(q, 'resources', resource.id, (rid) => {
        resource.id = rid;
        return { tenant: this.tenant, id: rid, ...this._resourceCols(resource) };
      });
      return resource;
    });
  }

  async upsertResourceByStoragePath(resourceData) {
    return this._tx(async (q) => {
      // db-simple：findIndex(item.storagePath === resourceData.storagePath)，严格相等，取第一条
      const p = [this.tenant];
      const where = strictEq('storagePath', resourceData.storagePath, p, null);
      const r = await q(`SELECT doc FROM resources WHERE tenant = $1 AND ${where} ORDER BY seq LIMIT 1 FOR UPDATE`, p);
      if (!r.rows.length) {
        const resource = {
          id: Date.now() + Math.floor(Math.random() * 10000),
          name: resourceData.name || resourceData.originalName || '未命名素材',
          originalName: resourceData.originalName || resourceData.name || '未命名素材',
          type: resourceData.type || 'other',
          notebookId: resourceData.notebookId || null,
          sourcePath: resourceData.sourcePath || null,
          storagePath: resourceData.storagePath || null,
          size: resourceData.size || 0,
          tags: Array.isArray(resourceData.tags) ? resourceData.tags : [],
          description: resourceData.description || '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        await this._insertWithRetry(q, 'resources', resource.id, (rid) => {
          resource.id = rid;
          return { tenant: this.tenant, id: rid, ...this._resourceCols(resource) };
        });
        return resource;
      }
      const cur = r.rows[0].doc;
      const next = {
        ...cur,
        ...resourceData,
        firstStoredAt: cur.firstStoredAt,
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'resources', cur.id, this._resourceCols(next));
      return next;
    });
  }

  async getResourceById(resourceId) {
    await this._ready();
    return (await this._findByNumericId(client.query.bind(client), 'resources', resourceId)) || null;
  }

  async updateResource(resourceId, patch = {}) {
    return this._tx(async (q) => {
      const cur = await this._findByNumericId(q, 'resources', resourceId, true);
      if (!cur) throw new Error('Resource not found');
      const next = {
        ...cur,
        ...patch,
        firstStoredAt: patch.storagePath === undefined || patch.storagePath === cur.storagePath
          ? cur.firstStoredAt : undefined,
        tags: Array.isArray(patch.tags) ? patch.tags : cur.tags,
        updatedAt: new Date().toISOString()
      };
      await this._updateRow(q, 'resources', Number(resourceId), this._resourceCols(next));
      return next;
    });
  }

  async addResourceTags(resourceId, newTags = []) {
    return this._tx(async (q) => {
      const cur = await this._findByNumericId(q, 'resources', resourceId, true);
      if (!cur) throw new Error('Resource not found');
      const existing = Array.isArray(cur.tags) ? cur.tags : [];
      const merged = [...new Set([...existing, ...newTags.filter(Boolean)])];
      const next = { ...cur, tags: merged, updatedAt: new Date().toISOString() };
      await this._updateRow(q, 'resources', Number(resourceId), this._resourceCols(next));
      return next;
    });
  }

  async listResourcesByTags(tags = [], filters = {}) {
    await this._ready();
    const notebookId = filters.notebookId ? Number(filters.notebookId) : null;
    const type = filters.type || '';
    const tagsToMatch = tags.filter(Boolean).map(t => t.toLowerCase());
    const docs = await this._resourcesWhere(client.query.bind(client), { type, notebookId });
    return docs
      .filter((item) => {
        if (type && item.type !== type) return false;
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (!tagsToMatch.length) return true;
        const itemTags = (Array.isArray(item.tags) ? item.tags : []).map(t => String(t).toLowerCase());
        return tagsToMatch.every(t => itemTags.some(it => it.includes(t)));
      })
      .sort(byUpdatedDesc);
  }

  async listResourcesByModule(notebookId, moduleRef) {
    return this.listResourcesByTags([`模块:${moduleRef}`], { notebookId });
  }

  async listResourceTags(notebookId) {
    await this._ready();
    const docs = await this._docs(client.query.bind(client), 'SELECT doc FROM resources WHERE tenant = $1 ORDER BY seq', [this.tenant]);
    const tagCount = {};
    docs
      .filter((item) => !notebookId || Number(item.notebookId) === Number(notebookId))
      .forEach((item) => {
        (Array.isArray(item.tags) ? item.tags : []).forEach((tag) => {
          tagCount[tag] = (tagCount[tag] || 0) + 1;
        });
      });
    return Object.entries(tagCount)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
  }

  async deleteResource(resourceId) {
    return this._tx(async (q) => {
      const cur = await this._findByNumericId(q, 'resources', resourceId, true);
      if (!cur) {
        throw new Error('Resource not found');
      }
      await q('DELETE FROM resources WHERE tenant = $1 AND id = $2', [this.tenant, Number(resourceId)]);
      return true;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  设置（Settings）
  // ═══════════════════════════════════════════════════════════════

  async _setSetting(q, key, value) {
    await q('INSERT INTO settings (tenant, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, key) DO UPDATE SET value = EXCLUDED.value',
      [this.tenant, String(key), J(value)]);
  }

  async _getSettingRaw(key) {
    const r = await client.query('SELECT value FROM settings WHERE tenant = $1 AND key = $2', [this.tenant, String(key)]);
    return r.rows.length ? r.rows[0].value : undefined;
  }

  async momaAccountSettings(change) {
    return await this._tx(async q => {
      if (change) {
        await q('LOCK TABLE jobs IN SHARE ROW EXCLUSIVE MODE');
        const active = await q("SELECT 1 FROM jobs WHERE tenant=$1 AND status IN ('queued','running') LIMIT 1",[this.tenant]);
        if (active.rows.length) throw Error('目标账号有排队或运行任务，请在批次结束后再应用');
      }
      const rows = await q('SELECT key,value FROM settings WHERE tenant=$1 AND (key=$2 OR LEFT(key,12)=$3 OR LEFT(key,19)=$4 OR LEFT(key,11)=$5)',
        [this.tenant,'moma_policy_history_v1','api_key_moma','api_key_ai_provider','api_key_ark']);
      const current = Object.fromEntries(rows.rows.map(row => [row.key,row.value]));
      if (change) for (const [key,value] of Object.entries(change(current))) await this._setSetting(q,key,value);
      return current;
    });
  }

  async saveApiKey(provider, apiKey) {
    const encoded = Buffer.from(apiKey).toString('base64');
    await this._tx(async (q) => {
      await this._setSetting(q, `api_key_${provider}`, encoded);
      await this._setSetting(q, `api_key_${provider}_encrypted`, true);
      await this._setSetting(q, `api_key_${provider}_updated_at`, new Date().toISOString());
    });
  }

  async getApiKey(provider) {
    await this._ready();
    const encoded = await this._getSettingRaw(`api_key_${provider}`);
    if (!encoded) return null;
    if (await this._getSettingRaw(`api_key_${provider}_encrypted`)) {
      return Buffer.from(encoded, 'base64').toString('utf8');
    }
    return encoded;
  }

  async saveSetting(key, value) {
    await this._tx(async (q) => {
      await this._setSetting(q, key, value);
      await this._setSetting(q, `${key}_updated_at`, new Date().toISOString());
    });
  }

  async getSetting(key) {
    await this._ready();
    const v = await this._getSettingRaw(key);
    return v || null;
  }

  // ═══════════════════════════════════════════════════════════════
  //  Agent 记忆（agent_memories）
  // ═══════════════════════════════════════════════════════════════

  async saveAgentMemory(entry) {
    const MAX_MEMORIES = 50;
    await this._tx(async (q) => {
      // upsert：删同 notebookId（严格相等）的旧记录
      const p = [this.tenant];
      const where = strictEq('notebookId', entry.notebookId, p, 'notebook_id');
      await q(`DELETE FROM agent_memories WHERE tenant = $1 AND ${where}`, p);
      // 全局上限：while (length >= MAX) shift()
      const cnt = await q('SELECT count(*)::int AS n FROM agent_memories WHERE tenant = $1', [this.tenant]);
      const n = Number(cnt.rows[0].n) || 0;
      if (n >= MAX_MEMORIES) {
        const k = n - MAX_MEMORIES + 1;
        await q('DELETE FROM agent_memories WHERE tenant = $1 AND seq IN (SELECT seq FROM agent_memories WHERE tenant = $1 ORDER BY seq ASC LIMIT $2)', [this.tenant, k]);
      }
      const doc = { ...entry, id: Date.now() };
      await this._insertWithRetry(q, 'agent_memories', doc.id, (mid) => {
        doc.id = mid;
        return { tenant: this.tenant, id: mid, notebook_id: numOrNull(doc.notebookId), doc: J(doc) };
      });
    });
  }

  async getAgentMemories() {
    await this._ready();
    return this._docs(client.query.bind(client), 'SELECT doc FROM agent_memories WHERE tenant = $1 ORDER BY seq', [this.tenant]);
  }

  // ═══════════════════════════════════════════════════════════════
  //  Agent 暂停状态（agent_pause_states）
  // ═══════════════════════════════════════════════════════════════

  async saveAgentPauseState(state = {}) {
    const notebookId = Number(state.notebookId);
    if (!notebookId) throw new Error('saveAgentPauseState: notebookId 必填');
    if (!Number.isSafeInteger(notebookId)) throw new Error('[db-pg] saveAgentPauseState: notebookId 必须是整数');
    const entry = {
      notebookId,
      stage: state.stage || 'unknown',
      reason: state.reason || '',
      details: state.details || {},
      suggestions: Array.isArray(state.suggestions) ? state.suggestions : [],
      stepLog: Array.isArray(state.stepLog) ? state.stepLog : [],
      agentState: state.agentState || {},
      pausedAt: state.pausedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this._tx(async (q) => {
      await q('DELETE FROM agent_pause_states WHERE tenant = $1 AND notebook_id = $2', [this.tenant, notebookId]);
      await q('INSERT INTO agent_pause_states (tenant, notebook_id, doc) VALUES ($1, $2, $3::jsonb)', [this.tenant, notebookId, J(entry)]);
    });
    return entry;
  }

  async getAgentPauseState(notebookId) {
    await this._ready();
    const id = Number(notebookId);
    if (!Number.isSafeInteger(id)) return null;
    const r = await client.query('SELECT doc FROM agent_pause_states WHERE tenant = $1 AND notebook_id = $2', [this.tenant, id]);
    return r.rows.length ? r.rows[0].doc : null;
  }

  async clearAgentPauseState(notebookId) {
    const id = Number(notebookId);
    if (!Number.isSafeInteger(id)) { await this._ready(); return false; }
    return this._tx(async (q) => {
      const r = await q('DELETE FROM agent_pause_states WHERE tenant = $1 AND notebook_id = $2 RETURNING notebook_id', [this.tenant, id]);
      return r.rows.length > 0;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  生成审计（generation_audit）
  // ═══════════════════════════════════════════════════════════════

  async createGenerationAudit(entry) {
    await this._tx(async (q) => {
      await this._insertPlain(q, 'generation_audit', {
        tenant: this.tenant,
        id: entry && entry.id != null ? String(entry.id) : null,
        notebook_id: numOrNull(entry && entry.notebookId),
        created_at: strOrNull(entry && entry.createdAt),
        doc: J(entry),
      });
      // 单 notebook 上限淘汰（200 条）：Number(e.notebookId) === Number(entry.notebookId)
      const MAX_PER_NB = 200;
      const nb = Number(entry && entry.notebookId);
      if (!Number.isFinite(nb)) return;   // NaN 永远不等于自己 → sameNbCount = 0
      const same = await this._docs(q, 'SELECT doc FROM generation_audit WHERE tenant = $1 AND notebook_id = $2 ORDER BY seq FOR UPDATE', [this.tenant, nb]);
      const sameNbCount = same.length;
      if (sameNbCount > MAX_PER_NB) {
        const sameNbSorted = same.slice().sort((a, b) => (a.createdAt || '') < (b.createdAt || '') ? -1 : 1);
        const toRemove = new Set(sameNbSorted.slice(0, sameNbCount - MAX_PER_NB).map((e) => e.id));
        const ids = [...toRemove].filter((x) => x != null).map((x) => String(x));
        const hasNullish = [...toRemove].some((x) => x == null);
        // db-simple 是全表按 id 过滤（跨笔记本）——照抄
        if (ids.length) await q('DELETE FROM generation_audit WHERE tenant = $1 AND id = ANY($2::text[])', [this.tenant, ids]);
        if (hasNullish) await q('DELETE FROM generation_audit WHERE tenant = $1 AND id IS NULL', [this.tenant]);
      }
    });
    return entry;
  }

  /** 额外方法：读某笔记本的审计条目（db-simple 没有，服务层此前直接翻 _readData） */
  async listGenerationAudit(notebookId) {
    await this._ready();
    const nb = Number(notebookId);
    if (!Number.isFinite(nb)) return [];
    return this._docs(client.query.bind(client), 'SELECT doc FROM generation_audit WHERE tenant = $1 AND notebook_id = $2 ORDER BY seq', [this.tenant, nb]);
  }

  // ═══════════════════════════════════════════════════════════════
  //  artifact dirty 信号传播
  // ═══════════════════════════════════════════════════════════════

  async markDownstreamDirty(notebookId, upstreamStage, reason = 'upstream changed', lessonNumbers = null) {
    const downstreamStages = require('../v2/stage-graph').downstreamStages(upstreamStage);
    if (!downstreamStages.length) return { affected: 0, downstreamStages: [] };
    return this._tx(async (q) => {
      const nb = Number(notebookId);
      let affected = 0;
      if (Number.isFinite(nb)) {
        // a.status === 'deleted' 跳过；stage 严格属于下游集合
        const rows = await q(
          `SELECT id, doc FROM artifacts WHERE tenant = $1 AND notebook_id = $2 AND stage = ANY($3::text[]) AND (status IS NULL OR status <> 'deleted') ORDER BY seq FOR UPDATE`,
          [this.tenant, nb, downstreamStages]
        );
        const now = new Date().toISOString();
        for (const row of rows.rows) {
          const a = row.doc;
          if (Number(a.notebookId) !== nb) continue;
          if (!downstreamStages.includes(a.stage)) continue;
          const lesson = lessonNumbers && a.stage !== 'report' && require('../v2/artifact-lesson').getArtifactLessonNumber(a);
          if (lessonNumbers && lesson && !lessonNumbers.includes(lesson)) continue;
          if (a.status === 'deleted') continue;
          let next;
          if (a.dirty) next = { ...a, dirtyReason: reason, dirtyAt: now };
          else { affected += 1; next = { ...a, dirty: true, dirtyReason: reason, dirtyAt: now }; }
          await this._updateRow(q, 'artifacts', row.id, this._artifactCols(next));
        }
      }
      return { affected, downstreamStages };
    });
  }

  async clearArtifactDirty(artifactId) {
    return this._tx(async (q) => {
      const cur = await this._findByNumericId(q, 'artifacts', artifactId, true);
      if (!cur) return null;
      const next = {
        ...cur,
        dirty: false,
        dirtyReason: null,
        dirtyAt: null,
        updatedAt: new Date().toISOString(),
      };
      await this._updateRow(q, 'artifacts', Number(artifactId), this._artifactCols(next));
      return next;
    });
  }

  // ═══════════════════════════════════════════════════════════════
  //  SessionContext
  // ═══════════════════════════════════════════════════════════════

  async getSessionContext(notebookId) {
    const id = Number(notebookId);
    if (!Number.isFinite(id) || id <= 0) return null;
    await this._ready();
    if (!Number.isSafeInteger(id)) return null;
    const r = await client.query('SELECT doc FROM sessions WHERE tenant = $1 AND notebook_id = $2', [this.tenant, id]);
    return r.rows.length ? (r.rows[0].doc || null) : null;
  }

  async updateSessionContext(notebookId, patch = {}) {
    const id = Number(notebookId);
    if (!Number.isFinite(id) || id <= 0) return null;
    if (!Number.isSafeInteger(id)) throw new Error('[db-pg] sessions.notebookId 必须是整数');
    return this._tx(async (q) => {
      const r = await q('SELECT doc FROM sessions WHERE tenant = $1 AND notebook_id = $2 FOR UPDATE', [this.tenant, id]);
      const existing = r.rows.length ? (r.rows[0].doc || {}) : {};
      const next = {
        ...existing,
        ...patch,
        notebookId: id,
        updatedAt: new Date().toISOString(),
      };
      await q('INSERT INTO sessions (tenant, notebook_id, doc) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, notebook_id) DO UPDATE SET doc = EXCLUDED.doc',
        [this.tenant, id, J(next)]);
      return next;
    });
  }

  async switchActiveLesson(notebookId, lessonNumber) {
    const id = Number(notebookId);
    const ln = Number(lessonNumber);
    if (!Number.isFinite(id) || id <= 0) return null;
    if (!Number.isFinite(ln) || ln <= 0) return null;
    const allArtifacts = (await this.listArtifacts({ notebookId: id })) || [];
    const pickLatestForLesson = (type, stage) => {
      const match = allArtifacts.filter((a) =>
        a.type === type && a.stage === stage
        && Number(a.metadata?.lessonNumber) === ln
      );
      if (match.length === 0) return null;
      return match.sort((a, b) =>
        new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
      )[0]?.id || null;
    };
    const patch = {
      activeLessonNumber: ln,
      activeDesignArtifactId: pickLatestForLesson('design_doc', 'design'),
      activeLectureArtifactId: pickLatestForLesson('lecture_final', 'lecture'),
      activePptOutlineId: pickLatestForLesson('ppt_outline', 'ppt'),
      activeQuizId: pickLatestForLesson('quiz_set', 'quiz'),
      activeHomeworkId: pickLatestForLesson('homework_set', 'homework'),
      activeMicroVideoId: pickLatestForLesson('video_prompt', 'video') || pickLatestForLesson('micro_video_plan', 'video'),
    };
    return this.updateSessionContext(id, patch);
  }

  async setActiveArtifact(notebookId, kind, artifactId) {
    const id = Number(notebookId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const fieldMap = {
      design: 'activeDesignArtifactId',
      lecture: 'activeLectureArtifactId',
      ppt: 'activePptOutlineId',
      quiz: 'activeQuizId',
      homework: 'activeHomeworkId',
      microVideo: 'activeMicroVideoId',
      report: 'activeReportId',
    };
    const field = fieldMap[kind];
    if (!field) return null;
    return this.updateSessionContext(id, { [field]: Number(artifactId) || null });
  }

  // ═══════════════════════════════════════════════════════════════
  //  额外集合：schoolPresets / globalState（db-simple 里靠 _readData 直接翻的 ad-hoc 数据）
  // ═══════════════════════════════════════════════════════════════

  async listSchoolPresets() {
    await this._ready();
    return this._docs(client.query.bind(client), 'SELECT doc FROM school_presets WHERE tenant = $1 ORDER BY seq', [this.tenant]);
  }

  async replaceSchoolPresets(list) {
    const items = Array.isArray(list) ? list : [];
    return this._tx(async (q) => {
      await q('DELETE FROM school_presets WHERE tenant = $1', [this.tenant]);
      for (const item of items) {
        await this._insertPlain(q, 'school_presets', {
          tenant: this.tenant,
          id: item && item.id != null ? String(item.id) : null,
          doc: J(item),
        });
      }
      return items;
    });
  }

  async getGlobalState(key) {
    await this._ready();
    const r = await client.query('SELECT value FROM global_state WHERE tenant = $1 AND key = $2', [this.tenant, String(key)]);
    return r.rows.length ? r.rows[0].value : null;
  }

  // 2026-09-08 素材段落向量（material-index.service）：按哈希取 / 写，IN 列表分批（不依赖数组参数绑定）
  /** 只查"哪些 hash 已有向量"（2026-09-19：建索引查缺用；不把向量本体读回内存） */
  async listPassageHashes(hashes) {
    await this._ready();
    const hs = [...new Set((Array.isArray(hashes) ? hashes : []).map((h) => String(h || '')).filter(Boolean))];
    const out = [];
    for (let i = 0; i < hs.length; i += 1000) {
      const chunk = hs.slice(i, i + 1000);
      const r = await client.query('SELECT hash FROM passage_vectors WHERE tenant = $1 AND hash = ANY($2::text[])', [this.tenant, chunk]);
      for (const x of r.rows) out.push(x.hash);
    }
    return out;
  }

  async listPassageVectors(hashes) {
    await this._ready();
    const hs = [...new Set((Array.isArray(hashes) ? hashes : []).map((h) => String(h || '')).filter(Boolean))];
    const out = [];
    for (let i = 0; i < hs.length; i += 500) {
      const chunk = hs.slice(i, i + 500);
      const ph = chunk.map((_, j) => `$${j + 2}`).join(', ');
      const r = await client.query(`SELECT hash, dims, vec FROM passage_vectors WHERE tenant = $1 AND hash IN (${ph})`, [this.tenant, ...chunk]);
      for (const x of r.rows) out.push({ hash: x.hash, dims: Number(x.dims), vec: Array.isArray(x.vec) ? x.vec : JSON.parse(String(x.vec)) });
    }
    return out;
  }

  async upsertPassageVectors(rows) {
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && r.hash && Array.isArray(r.vec) && r.vec.length);
    if (!list.length) return 0;
    await this._tx(async (q) => {
      for (const r of list) {
        await q('INSERT INTO passage_vectors (tenant, hash, dims, vec) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (tenant, hash) DO UPDATE SET dims = EXCLUDED.dims, vec = EXCLUDED.vec',
          [this.tenant, String(r.hash), Number(r.dims) || r.vec.length, JSON.stringify(r.vec)]);
      }
    });
    return list.length;
  }

  async setGlobalState(key, value) {
    await this._tx(async (q) => {
      await q('INSERT INTO global_state (tenant, key, value) VALUES ($1, $2, $3::jsonb) ON CONFLICT (tenant, key) DO UPDATE SET value = EXCLUDED.value',
        [this.tenant, String(key), J(value)]);
    });
    return value;
  }

  // ═══════════════════════════════════════════════════════════════
  //  工具方法
  // ═══════════════════════════════════════════════════════════════

  /** 连接池是进程级共享的，单实例 close 不关池（多租户共用）；要关请 DatabaseManagerPg.closeAll() */
  async close() {
    return undefined;
  }

  /** 把 callback 里的所有 db 调用放进同一个数据库事务（嵌套自动并入） */
  transaction(callback) {
    return this._tx(() => callback());
  }
}

DatabaseManagerPg.prototype.kind = 'pg';   // 批 2 修：migrations/runner 据此跳过 JSON 时代的迁移（_readData 在这里是「调用即抛」，typeof 判不出来）
module.exports = DatabaseManagerPg;
