const fs = require('fs');
const path = require('path');
const { app } = require('../host/electron');
// F100：起点集合唯一真源（material/schedule 永远解锁；从 contracts 行为推导，contracts 本身不改）
const { START_STAGES } = require('../v2/stage-starts');

// ─── Phase-6 M3.1 内部 helper：operation 压缩摘要构造 ────
function _summarizeInput(input) {
  if (input == null) return null;
  // 对象类输入：仅保留对象大小提示
  if (typeof input === 'object') {
    try {
      const byteSize = JSON.stringify(input).length;
      return byteSize > 0 ? { _summary: 'compressed', byteSize } : null;
    } catch {
      return { _summary: 'compressed' };
    }
  }
  // 原始类型直接返回
  return input;
}

function _summarizeOutput(output) {
  if (output == null) return null;
  if (typeof output !== 'object') return output;
  // 仅保留 boolean / number 字段（指标类有用）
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
  // quality 字段含 valid/checks 是关键审计指标
  if (metadata.quality && typeof metadata.quality === 'object') {
    const q = metadata.quality;
    summary.quality = {
      valid: Boolean(q.valid),
    };
    if (q.checks && typeof q.checks === 'object') {
      // 只保留数字类指标（如 finalNarrationCharCount）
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

class DatabaseManager {
  constructor() {
    // 鏁版嵁鏂囦欢璺緞
    const userDataPath = (app && typeof app.getPath === 'function')
      ? app.getPath('userData')
      : (process.env.ELECTRON_USER_DATA || process.env.APPDATA || process.env.LOCALAPPDATA || process.cwd());
    this.dbPath = path.join(userDataPath, 'course-designer-data.json');
    
    
    // 鍒濆鍖栨暟鎹簱
    this.initDatabase();
  }

  // 2026-05-17 v4.2.0：内置默认 API 配置（火山引擎 Ark，老师装包即可用）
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

  // 鍒濆鍖栨暟鎹簱
  initDatabase() {
    if (!fs.existsSync(this.dbPath)) {
      const initialData = {
        notebooks: [],
        modules: [],
        frameworks: [],
        artifacts: [],
        operations: [],
        backendEvents: [],
        workflowStates: [],
        resources: [],
        agent_memories: [],          // Phase-5C Step 4: Agent 跨会话记忆
        agent_pause_states: [],      // Phase-7.5 M7.5.1: Agent 暂停状态（每 notebook 至多 1 条）
        generation_audit: [],         // Phase-7.6 R8: LLM 生成调用审计日志
        settings: {
          app_version: '4.2.0',
          first_run: '1',
          // 2026-05-17 v4.2.0：首装即注入老师可立刻测试的默认 API 配置
          ...this._defaultArkSettings(),
        }
      };
      // D8b 加固（2026-07-14）：existsSync 在文件被杀软/云盘瞬时锁住时可能误报"不存在"。
      //   用 wx 独占创建：文件其实存在则抛 EEXIST（宁可启动报错，绝不覆盖老师的课程库）。
      fs.writeFileSync(this.dbPath, JSON.stringify(initialData, null, 2), { encoding: 'utf8', flag: 'wx' });
    } else {
      const current = this._readData();
      let changed = false;
      if (!Array.isArray(current.artifacts)) {
        current.artifacts = [];
        changed = true;
      }
      if (!Array.isArray(current.operations)) {
        current.operations = [];
        changed = true;
      }
      if (!Array.isArray(current.backendEvents)) {
        current.backendEvents = [];
        changed = true;
      }
      if (!Array.isArray(current.workflowStates)) {
        current.workflowStates = [];
        changed = true;
      }
      // Migration: add agent_memories for Phase-5C Step 4
      if (!Array.isArray(current.agent_memories)) {
        current.agent_memories = [];
        changed = true;
      }
      // Migration: add agent_pause_states for Phase-7.5 M7.5.1
      if (!Array.isArray(current.agent_pause_states)) {
        current.agent_pause_states = [];
        changed = true;
      }
      // Migration: add generation_audit for Phase-7.6 R8
      if (!Array.isArray(current.generation_audit)) {
        current.generation_audit = [];
        changed = true;
      }
      // Migration: add enriched context fields to existing notebooks (Phase-5B)
      if (Array.isArray(current.notebooks)) {
        let notebooksChanged = false;
        current.notebooks = current.notebooks.map((nb) => {
          const next = { ...nb };
          let localChanged = false;
          if (next.softwareTools === undefined) { next.softwareTools = ''; localChanged = true; }
          if (next.jobTargets === undefined) { next.jobTargets = ''; localChanged = true; }
          if (next.industryScenarios === undefined) { next.industryScenarios = ''; localChanged = true; }
          if (next.learnerProfile === undefined) { next.learnerProfile = ''; localChanged = true; }
          if (next.teachingMaterials === undefined) { next.teachingMaterials = ''; localChanged = true; }
          if (next.linkedResources === undefined) { next.linkedResources = []; localChanged = true; }
          if (next.researchNotes === undefined) { next.researchNotes = null; localChanged = true; }
          if (localChanged) notebooksChanged = true;
          return localChanged ? next : nb;
        });
        changed = changed || notebooksChanged;
      }

      if (Array.isArray(current.artifacts)) {
        let artifactsChanged = false;
        current.artifacts = current.artifacts.map((item) => {
          const next = { ...item };
          let localChanged = false;
          if (!Array.isArray(next.reviewFlags)) {
            next.reviewFlags = [];
            localChanged = true;
          }
          if (!Array.isArray(next.validationResults)) {
            next.validationResults = [];
            localChanged = true;
          }
          if (!Array.isArray(next.sourceRefs)) {
            next.sourceRefs = [];
            localChanged = true;
          }
          if (!Array.isArray(next.blockingIssues)) {
            next.blockingIssues = [];
            localChanged = true;
          }
          if (!next.lifecycle || typeof next.lifecycle !== 'object') {
            next.lifecycle = {
              generatedAt: next.createdAt || new Date().toISOString(),
              confirmedAt: next.confirmed ? (next.updatedAt || next.createdAt || new Date().toISOString()) : null
            };
            localChanged = true;
          }
          // Phase-6 M2.1 迁移：为旧 artifact 添加 lockedByUser 字段
          // 策略（Q4 选项 B）：已 confirmed 的历史数据默认锁定，保护老用户的人工成果不被新 Agent 覆盖
          if (next.lockedByUser === undefined) {
            next.lockedByUser = Boolean(next.confirmed);
            localChanged = true;
          }
          if (localChanged) artifactsChanged = true;
          return localChanged ? next : item;
        });
        changed = changed || artifactsChanged;
      }
      if (changed) {
        this._writeData(current);
      }
    }
  }

  // 璇诲彇鏁版嵁
  // ══════════════════════════════════════════════════════════════════════
  // 2026-08-10 数据库层性能修复（老师反馈 #12「像死机」+ 全部"延迟性"的物理根源）：
  //   此前每次 _readData 都 readFileSync + JSON.parse **整个库文件**——库长到 14MB 后
  //   单次 parse 300-500ms，一次 loadNotebookContext 12 个 IPC 各 parse 一遍 = 主进程
  //   卡死数秒，输入事件全排队 → "很长时间不能编辑，像死机"。
  //   修：mtime+size 命中则用内存缓存（外部进程写过会变 stat → 自动重读）；
  //   写走 临时文件+rename 原子替换（防跨进程读到写了一半的文件 → JSON 撕裂 →
  //   静默回退/覆盖真库的连锁事故；也防写一半断电毁库）。
  //   缓存共享引用的前提：本文件所有修改方法都以 _writeData 收尾（read→mutate→write
  //   模式），只读方法不 mutate——新增方法必须守这个约定。
  // ══════════════════════════════════════════════════════════════════════
  _readData() {
    try {
      const st = fs.statSync(this.dbPath);
      if (this._cache && this._cacheStat
        && this._cacheStat.mtimeMs === st.mtimeMs && this._cacheStat.size === st.size) {
        return this._cache;
      }
      const data = fs.readFileSync(this.dbPath, 'utf8');
      const normalized = typeof data === 'string' ? data.replace(/^\uFEFF/, '') : data;
      const parsed = JSON.parse(normalized);
      this._cache = parsed;
      this._cacheStat = { mtimeMs: st.mtimeMs, size: st.size };
      return parsed;
    } catch (e) {
      // 撕裂/半写文件绝不静默回退成空库（那会让下一次写覆盖真库）——响亮抛出
      this._cache = null;
      this._cacheStat = null;
      throw e;
    }
  }

  // 写入数据（原子替换 + 写后刷新缓存）
  _writeData(data) {
    // 2026-08-10 延迟根治（老师反馈"延迟依然存在"）：每次变更都全量重写整库，
    //   pretty-print 让 10MB 库的 stringify+写盘翻倍耗时且体积 +30%——去掉缩进（JSON.parse 不受影响）。
    //   写耗时 >100ms 打 [perf:db] 日志，供老师贴终端输出定位卡顿。
    const t0 = Date.now();
    const tmp = this.dbPath + '.tmp-' + process.pid;
    const json = JSON.stringify(data);
    fs.writeFileSync(tmp, json, 'utf8');
    fs.renameSync(tmp, this.dbPath);
    try {
      const st = fs.statSync(this.dbPath);
      this._cache = data;
      this._cacheStat = { mtimeMs: st.mtimeMs, size: st.size };
    } catch (_) { this._cache = null; this._cacheStat = null; }
    const ms = Date.now() - t0;
    if (ms > 100) console.log(`[perf:db] 全库写盘 ${Math.round(json.length / 1024)}KB 耗时 ${ms}ms`);
  }
  // ========================================
  // 绗旇鏈紙Notebooks锛夌浉鍏虫搷锟?
  // ========================================

  // 鍒涘缓绗旇锟?
  createNotebook(data) {
    const allData = this._readData();

    // ══════════════════════════════════════════════════════════════════════
    // 2026-08-10 Sprint C10 strict-write（审计 N-2 绝育）：白名单静默丢字段已咬 3 次
    //   （courseMaterials / 单位换算字段 / implementationData——每次现象都是"填了没存上"，
    //   查两轮 AI 侧才发现在存储层）。规则：传进来但不在白名单的字段：
    //   开发/严格模式 **直接抛错**（当场暴露，别让它数天后以玄学发作）；
    //   打包生产模式响亮告警留痕（不炸老师，但日志一定看得见）。
    //   新增合法字段的正确姿势：把它加进下面的白名单对象，而不是关掉本检查。
    // ══════════════════════════════════════════════════════════════════════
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
      // P2（2026-05-17）：每次课学时 + 每学时分钟数（老师按学校标准配，无兜底）
      hoursPerSession: data.hoursPerSession || 0,
      minutesPerHour: data.minutesPerHour || 0,
      theoryHours: data.theoryHours || 0,
      practiceHours: data.practiceHours || 0,
      grade: data.grade || null,
      prerequisite: data.prerequisite || null,
      description: data.description || null,
      workspacePath: data.workspacePath || null,
      currentStage: data.currentStage || 'material',     // F100：新课默认从备课空间起步（可跳过）；此前 'schedule' + 前端补一次 setStage，慢网络下超时即锁死
      teachingSchedule: null,
      currentFrameworkId: null,
      // P6（2026-05-18）补缺：教学进度表 header 关键字段（之前 v4.2.0 schema 漏掉，导致老师填了无效）
      teacher: data.teacher || '',
      school: data.school || '',
      department: data.department || '',
      semester: data.semester || '',
      className: data.className || '',
      textbook: data.textbook || '',
      // 课程富上下文（Phase-5B：用于提升 AI 生成质量）
      softwareTools: data.softwareTools || '',       // 具体软件工具，如"Blender 4.x"
      jobTargets: data.jobTargets || '',             // 目标职业岗位，如"橱窗陈列师"
      industryScenarios: data.industryScenarios || '',  // 行业应用场景
      learnerProfile: data.learnerProfile || '',     // 学情描述
      teachingMaterials: data.teachingMaterials || '', // 参考教材/课程标准
      linkedResources: data.linkedResources || [],   // 关联的本地素材库资源 IDs
      researchNotes: data.researchNotes || null,     // AI/联网研究结果
      // ══════════════════════════════════════════════════════════════════════
      // 2026-08-06 根因修复：老师在建课弹窗上传的课标/课程结构表**在这里被静默丢掉了**。
      //   createNotebook 用的是显式字段白名单，courseMaterials 从来没被列进来 →
      //   建课时传了也存不下 → notebook.courseMaterials 永远是空。
      //   连锁后果（老师连续两轮实测全中）：
      //     · 生成进度表时 referenceText 为空 → AI 只能自己编 36 个课次标题；
      //     · verifyContentAnchoring 因"无素材"返回 checked:false → 红条不弹；
      //     · 结构表解析器找不到 xlsx → 绿条不弹、确定性覆盖不生效。
      //   现象是"AI 乱编"，病根是"文件根本没存进来"——查了两轮 AI 侧才发现在存储层。
      //   教训：白名单式建对象，新增字段必须同步加进来，否则上游传了也无声消失。
      // ══════════════════════════════════════════════════════════════════════
      courseMaterials: Array.isArray(data.courseMaterials) ? data.courseMaterials : [],
      // ══════════════════════════════════════════════════════════════════════
      // 2026-08-07 单位换算规则（刘老师建议："在源头设定单位换算规则"）。
      //   ⚠ 这是白名单第二次咬人：2026-08-06 courseMaterials 因为没列进来被静默丢弃，
      //   老师上传的素材全丢，查了两轮才发现。所以新增字段**必须同步加这里**。
      //   全部默认 0/空 —— 老师没选学校预设就一个字段都不填（H14）。
      // ══════════════════════════════════════════════════════════════════════
      schoolFullName: data.schoolFullName || '',
      schoolPresetId: data.schoolPresetId || '',
      termsPerYear: Number(data.termsPerYear) || 0,
      weeksPerTerm: Number(data.weeksPerTerm) || 0,
      sessionsPerWeek: Number(data.sessionsPerWeek) || 0,
      contentLevelKey: data.contentLevelKey || '',
      // 2026-08-07：实施数据（报告教学效果的唯一来源）。白名单已咬过两次，新字段同步加。
      implementationData: data.implementationData || null,
      // 2026-09-30 C3：规范包引用 + 快照——只在显式选包时才有这两个键；没选包的课程 notebook 字段集与改动前逐字相同
      ...(data.normPackRef && typeof data.normPackRef === 'object' ? { normPackRef: data.normPackRef, normPack: data.normPack || null } : {}),
      // 2026-09-30 D1：老师偏好——只在带了才有这个键；没带的课程 notebook 字段集与改动前逐字相同
      ...(data.teacherPrefs && typeof data.teacherPrefs === 'object' ? { teacherPrefs: data.teacherPrefs } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    
    allData.notebooks.push(notebook);
    allData.workflowStates = Array.isArray(allData.workflowStates) ? allData.workflowStates : [];
    allData.workflowStates.push({
      notebookId: notebook.id,
      currentStage: notebook.currentStage || 'material',     // F100
      unlockedStages: START_STAGES.slice(),                  // F100：起点集合唯一真源
      currentArtifactRefs: {},
      updatedAt: new Date().toISOString()
    });
    this._writeData(allData);
    
    return notebook;
  }

  // 鑾峰彇鎵€鏈夌瑪璁版湰
  getAllNotebooks() {
    const data = this._readData();
    return data.notebooks.sort((a, b) => 
      new Date(b.updatedAt) - new Date(a.updatedAt)
    );
  }

  // 鑾峰彇鍗曚釜绗旇锟?
  getNotebookById(id) {
    const data = this._readData();
    return data.notebooks.find(nb => nb.id === id);
  }

  // 鏇存柊绗旇锟?
  updateNotebook(id, updateData) {
    const allData = this._readData();
    const index = allData.notebooks.findIndex(nb => nb.id === id);
    
    if (index !== -1) {
      allData.notebooks[index] = {
        ...allData.notebooks[index],
        ...updateData,
        updatedAt: new Date().toISOString()
      };
      this._writeData(allData);
      return allData.notebooks[index];
    }
    
    return null;
  }

  // 鍒犻櫎绗旇锟?
  deleteNotebook(id) {
    const allData = this._readData();
    allData.notebooks = allData.notebooks.filter(nb => nb.id !== id);
    // 鍚屾椂鍒犻櫎鐩稿叧鐨勬ā鍧楀拰妗嗘灦
    allData.modules = allData.modules.filter(m => m.notebookId !== id);
    allData.frameworks = allData.frameworks.filter(f => f.notebookId !== id);
    allData.artifacts = (allData.artifacts || []).filter(a => a.notebookId !== id);
    allData.operations = (allData.operations || []).filter(o => o.notebookId !== id);
    allData.backendEvents = (allData.backendEvents || []).filter(e => e.notebookId !== id);
    allData.workflowStates = (allData.workflowStates || []).filter(w => w.notebookId !== id);
    this._writeData(allData);
  }

  // ========================================
  // 妗嗘灦锛團rameworks锛夌浉鍏虫搷锟?
  // ========================================

  // 鍒涘缓妗嗘灦锛堟柊鐗堟湰锟?
  createFramework(notebookId, content, mode = 'append') {
    const allData = this._readData();
    const notebookIndex = allData.notebooks.findIndex(nb => nb.id === notebookId);
    if (notebookIndex === -1) {
      throw new Error('Notebook not found');
    }

    if (mode === 'overwrite' && allData.notebooks[notebookIndex].currentFrameworkId) {
      const updated = this.updateFramework(allData.notebooks[notebookIndex].currentFrameworkId, content);
      allData.notebooks[notebookIndex].updatedAt = new Date().toISOString();
      this._writeData(allData);
      return updated;
    }

    const versions = allData.frameworks
      .filter(f => f.notebookId === notebookId)
      .map(f => f.version || 0);
    const nextVersion = (versions.length ? Math.max(...versions) : 0) + 1;

    const framework = {
      id: Date.now(),
      notebookId,
      version: nextVersion,
      content,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    allData.frameworks.push(framework);
    allData.notebooks[notebookIndex].currentFrameworkId = framework.id;
    allData.notebooks[notebookIndex].updatedAt = new Date().toISOString();
    this._writeData(allData);
    return framework;
  }

  // 鏇存柊妗嗘灦锛堣鐩栧唴瀹癸級
  updateFramework(frameworkId, content) {
    const allData = this._readData();
    const index = allData.frameworks.findIndex(f => f.id === frameworkId);
    if (index === -1) {
      throw new Error('Framework not found');
    }
    allData.frameworks[index] = {
      ...allData.frameworks[index],
      content,
      updatedAt: new Date().toISOString()
    };
    this._writeData(allData);
    return allData.frameworks[index];
  }

  // 鑾峰彇妗嗘灦鍒楄〃
  listFrameworks(notebookId) {
    const data = this._readData();
    return data.frameworks
      .filter(f => f.notebookId === notebookId)
      .sort((a, b) => (b.version || 0) - (a.version || 0));
  }

  // 鑾峰彇褰撳墠妗嗘灦
  getCurrentFramework(notebookId) {
    const data = this._readData();
    const notebook = data.notebooks.find(nb => nb.id === notebookId);
    if (!notebook) return null;

    if (notebook.currentFrameworkId) {
      return data.frameworks.find(f => f.id === notebook.currentFrameworkId) || null;
    }

    return this.listFrameworks(notebookId)[0] || null;
  }

  // 璁剧疆褰撳墠妗嗘灦
  setCurrentFramework(notebookId, frameworkId) {
    const allData = this._readData();
    const notebookIndex = allData.notebooks.findIndex(nb => nb.id === notebookId);
    if (notebookIndex === -1) {
      throw new Error('Notebook not found');
    }
    const exists = allData.frameworks.find(f => f.id === frameworkId && f.notebookId === notebookId);
    if (!exists) {
      throw new Error('Framework not found');
    }
    allData.notebooks[notebookIndex].currentFrameworkId = frameworkId;
    allData.notebooks[notebookIndex].updatedAt = new Date().toISOString();
    this._writeData(allData);
    return exists;
  }

  getWorkflowState(notebookId) {
    const data = this._readData();
    const existing = (data.workflowStates || []).find((item) => item.notebookId === notebookId);
    if (existing) return existing;
    // v4.3.3 Sprint A.2（2026-05-18）：framework 是 v3.x 老阶段，已退役。
    //   新笔记本从 schedule 起步（v4.0+ 起点），unlocked 含 schedule。
    //   兼容 D12 后续真落地 sessionContext / artifact 时不需要再迁。
    return {
      notebookId,
      currentStage: 'material',
      unlockedStages: START_STAGES.slice(),   // F100
      currentArtifactRefs: {},
      updatedAt: new Date().toISOString()
    };
  }

  upsertWorkflowState(notebookId, patch = {}, expectedFields = null) {
    const allData = this._readData();
    allData.workflowStates = Array.isArray(allData.workflowStates) ? allData.workflowStates : [];
    const index = allData.workflowStates.findIndex((item) => item.notebookId === notebookId);
    const base = index === -1
      ? {
          // v4.3.3 Codex #4：framework 已彻底退役，新 workflow 从 schedule 起步
          notebookId,
          currentStage: 'material',
          unlockedStages: START_STAGES.slice(),   // F100
          currentArtifactRefs: {},
          updatedAt: new Date().toISOString()
        }
      : allData.workflowStates[index];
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
    if (index === -1) allData.workflowStates.push(next);
    else allData.workflowStates[index] = next;
    this._writeData(allData);
    return next;
  }

  createArtifact(artifactData = {}, options = {}) {
    const allData = this._readData();
    allData.artifacts = Array.isArray(allData.artifacts) ? allData.artifacts : [];
    const now = new Date().toISOString();
    const existingIds = new Set(allData.artifacts.map(artifact => Number(artifact?.id)));
    let id = Date.now() + Math.floor(Math.random() * 10000);
    while (existingIds.has(id)) id++;
    const item = {
      id,
      // v4.3.3 D13（2026-05-18）：schemaVersion 用于跨版本迁移检测
      //   1 = v4.3.3 起的"标准 schema"（带 sourceArtifactIds / lessonNumber / status / confirmedAt / dirty）
      //   未来 schema 变化时 bump 这个 + 写 migration
      schemaVersion: Number(artifactData.schemaVersion) || 1,
      notebookId: artifactData.notebookId,
      type: artifactData.type || 'unknown',
      // v4.3.3 D14 兼容：framework 默认值已退役，但向后兼容老 artifact，新建 stage 必须显式传
      stage: artifactData.stage || 'unknown',
      title: artifactData.title || artifactData.type || '未命名产物',
      content: artifactData.content ?? null,
      // v4.3.3 Bug1 真根因修复（codex 审计 2026-05-29）：补存 metadata
      //   旧实现完全没存 metadata，导致 metadata.lessonNumber 全部丢失，
      //   PPT/讲稿/测验/作业/报告的"按节次匹配"全部失效（测验报"本节尚无 PPT"等）。
      metadata: (artifactData.metadata && typeof artifactData.metadata === 'object') ? artifactData.metadata : {},
      format: artifactData.format || 'json',
      status: artifactData.status || 'generated',
      version: Number(artifactData.version) || 1,
      confirmed: Boolean(artifactData.confirmed),
      // v4.3.3 D13：dirty 信号 · 上游 artifact 变化时下游标 dirty=true 提示老师重算
      dirty: Boolean(artifactData.dirty),
      dirtyReason: artifactData.dirtyReason || null,
      dirtyAt: artifactData.dirty ? now : null,
      // Phase-6 M2.1：用户保护锁
      // 默认策略：显式传入则取传入值；未传时与 confirmed 同步（confirm 自动锁，符合 Q2 选项 C）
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
    // 2026-08-17 本体写入闸（P1 立法）：新建产物同样过宪法——hard 违反拒绝入库
    //   （此刻 item 尚未 push，allData.artifacts 即"除本次写入外的全部现役产物"）
    if (item.type === 'lecture_final' && item.stage === 'lecture' && Object.hasOwn(options, 'expectedLatestLectureRevision')) {
      require('../services/lecture-context.service').assertLatestLectureRevision(allData.artifacts, item, options.expectedLatestLectureRevision);
    }
    if (options.pptBatchScope) require('../services/ppt-batch-write-guard.service').assertPptBatchScope(allData.artifacts,item,options.pptBatchScope);
    require('../v2/ontology').enforceOnWrite(item, allData.artifacts);
    allData.artifacts.push(item);
    this._writeData(allData);
    return item;
  }

  updateArtifact(artifactId, patch = {}, options = {}) {
    const allData = this._readData();
    allData.artifacts = Array.isArray(allData.artifacts) ? allData.artifacts : [];
    const index = allData.artifacts.findIndex((item) => item.id === artifactId);
    if (index === -1) {
      throw new Error('Artifact not found');
    }
    if (options.expectedRevision && require('../services/artifact-revision.service').version(allData.artifacts[index]) !== options.expectedRevision) throw new Error('正文已变化，请刷新审阅内容后重新修改');
    const stageScope=options.stageUnitScope;
    if(stageScope){
      if(Number(artifactId)!==stageScope.artifactId)throw Error('复核目标与当前产物不一致');
      const nb=stageScope.notebookId;
      require('../services/stage-unit-review.service').verifyStoredScope(stageScope,allData.notebooks.find(b=>Number(b.id)===nb),
        allData.artifacts.filter(a=>Number(a.notebookId)===nb),(allData.workflowStates||[]).find(w=>Number(w.notebookId)===nb),patch.confirmed===true);
    }
    // Phase-6 M2.1：confirm 自动锁定（Q2 选项 C 第一种触发场景）
    // 当 patch.confirmed=true 但未显式传 lockedByUser 时，自动设为 true
    // 保留显式传入的优先级（如调用方需要 confirm 但不锁——理论上不应出现，但 API 层不应强制）
    const normalizedPatch = { ...patch };
    if (patch.confirmed === true && patch.lockedByUser === undefined) {
      normalizedPatch.lockedByUser = true;
    }
    // v4.3.3 修复（codex 审计 2026-05-30）：显式撤销确认（confirmed:false）时，集中清掉确认残留，
    //   避免留下"confirmed=false 但 confirmedAt/lockedByUser 仍在"的状态（quiz/homework/video 保存共用此路径）。
    if (patch.confirmed === false) {
      normalizedPatch.confirmedAt = null;
      if (patch.lockedByUser === undefined) normalizedPatch.lockedByUser = false;
    }
    // v4.8 第②批：老师点确认 = 重看过 → 清"上游改了"脏标；自动铺路的产物同时视为已复核。
    //   dirty 只在这里清（此前 clearArtifactDirty 从没人调用，脏标一旦打上永不消失）。
    if (patch.confirmed === true) {
      if (patch.dirty === undefined) { normalizedPatch.dirty = false; normalizedPatch.dirtyReason = null; normalizedPatch.dirtyAt = null; }
      const prevMeta = allData.artifacts[index].metadata || {};
      const mergedMeta = { ...prevMeta, ...(patch.metadata || {}) };
      if (mergedMeta.autoPath && mergedMeta.autoPath.reviewed !== true) {
        normalizedPatch.metadata = { ...mergedMeta, autoPath: { ...mergedMeta.autoPath, reviewed: true, reviewedAt: new Date().toISOString() } };
      }
    }
    // v4.3.3 codex 复审（2026-05-30）：先算 lifecycle，撤销确认时强制 confirmedAt=null，
    //   即使调用方显式传了 lifecycle 也封死，不再保留旧确认时间（封死 DB 层不变量）。
    const _prevLifecycle = allData.artifacts[index].lifecycle || {};
    let _nextLifecycle = patch.lifecycle && typeof patch.lifecycle === 'object'
      ? { ..._prevLifecycle, ...patch.lifecycle }
      : {
          ..._prevLifecycle,
          confirmedAt: patch.confirmed
            ? (_prevLifecycle.confirmedAt || new Date().toISOString())
            : _prevLifecycle.confirmedAt || null,
        };
    if (patch.confirmed === false) _nextLifecycle = { ..._nextLifecycle, confirmedAt: null };
    // 2026-08-20 事务性根修（INV2 借车落盘事故）：_readData 返回共享内存缓存，
    //   旧写法"先改 allData.artifacts[index] 再跑闸门"在闸门抛错时挡住了写盘、
    //   却把缓存改脏——下一次任何成功写入整包落盘时把脏数据捎带写进磁盘（闸门被绕过）。
    //   修法：先构建 next 对象跑闸门，**校验通过才赋回缓存**，拒绝写入=内存磁盘都不动。
    const nextArtifact = {
      ...allData.artifacts[index],
      ...normalizedPatch,
      sourceArtifactIds: Array.isArray(patch.sourceArtifactIds)
        ? patch.sourceArtifactIds
        : allData.artifacts[index].sourceArtifactIds || [],
      reviewFlags: Array.isArray(patch.reviewFlags)
        ? patch.reviewFlags
        : allData.artifacts[index].reviewFlags || [],
      validationResults: Array.isArray(patch.validationResults)
        ? patch.validationResults
        : allData.artifacts[index].validationResults || [],
      sourceRefs: Array.isArray(patch.sourceRefs)
        ? patch.sourceRefs
        : allData.artifacts[index].sourceRefs || [],
      blockingIssues: Array.isArray(patch.blockingIssues)
        ? patch.blockingIssues
        : allData.artifacts[index].blockingIssues || [],
      lifecycle: _nextLifecycle,
      updatedAt: new Date().toISOString()
    };
    // 2026-08-17 本体写入闸（P1 立法）：hard 不变量违反=拒绝写入（抛错自带条款编号），
    //   soft=放行+响亮告警。规则唯一来源 = v2/ontology.js（系统宪法）。
    if (options.pptBatchScope) require('../services/ppt-batch-write-guard.service').assertPptBatchScope(allData.artifacts,nextArtifact,options.pptBatchScope);
    require('../v2/ontology').enforceOnWrite(nextArtifact, allData.artifacts);
    allData.artifacts[index] = nextArtifact;
    if(stageScope && options.invalidateStageUnits){
      const {affectedByScope}=require('../services/stage-unit-review.service');
      allData.artifacts=allData.artifacts.map(a=>affectedByScope(stageScope,a)?{...a,dirty:true,dirtyAt:nextArtifact.updatedAt,dirtyReason:'本节上游已修改或确认'}:a);
    }
    this._writeData(allData);
    // 2026-08-22 三期 · INV5 执法端（确认即顶旧，所有按节类型统一在 DB 层）：
    //   审计发现第4节 quiz×2 / homework×2 / video×3 同时现役——单节路径与批量路径各做了一份，
    //   老师确认新的一份时旧的没被顶掉。这里统一：任何按节类型的产物被置为 confirmed=true，
    //   同 (notebook, type, lessonNumber) 的其他现役产物进回收站（status=deleted, deletedReason=superseded）。
    //   只在"确认"这一刻触发（patch.confirmed === true），草稿/编辑不触发；顶旧写入本身 confirmed=false 不会递归。
    if (patch && patch.confirmed === true) {
      try {
        const { BY_LESSON_TYPES } = require('../v2/ontology');
        const ln = Number(nextArtifact.metadata && nextArtifact.metadata.lessonNumber) || Number(nextArtifact.content && nextArtifact.content.lessonMeta && nextArtifact.content.lessonMeta.lessonNumber) || 0;
        if (BY_LESSON_TYPES.has(String(nextArtifact.type)) && ln > 0) {
          require('../services/design-dedupe.service').dedupeNotebookArtifacts(this, nextArtifact.notebookId, nextArtifact.type, { keepId: nextArtifact.id,lessonNumber:stageScope?.lessonNumber });
        }
      } catch (e) { console.warn('[db] 确认即顶旧失败（不阻断确认）：' + e.message); }
    }
    return allData.artifacts[index];
  }

  // ──────────────────────────────────────────────────────
  //  D7 修复（2026-07-13 v4.5.0 版本测试）：一步到位确认 helper
  // ──────────────────────────────────────────────────────
  /**
   * 把 artifact 置为"契约认可的已确认态"。
   *
   * 背景：contracts.isArtifactConfirmed 要求 confirmed===true **且**
   *   status∈{confirmed,exported,review_needed} 双字段同时满足。
   *   外部集成方（批量脚本 / 未来 Web 版后端）只写 confirmed:true 而漏 status，
   *   会得到"看似已确认但工作流不解锁"的不一致态（v4.5.0 版本测试 D7 实测踩中）。
   *   统一走本 helper，双字段一次写齐。
   */
  markArtifactConfirmed(artifactId) {
    return this.updateArtifact(artifactId, {
      confirmed: true,
      status: 'confirmed',
      confirmedAt: new Date().toISOString(),
    });
  }

  // ──────────────────────────────────────────────────────
  //  Phase-6 M2.1：用户保护锁（lockedByUser）helper
  // ──────────────────────────────────────────────────────
  /**
   * 显式设置 artifact 的用户锁状态。
   *
   * 调用场景：
   *  - 用户在编辑器手动 edit 了内容（M2.2 业务层调用，传 locked=true）
   *  - 用户主动点"重新生成"清除锁（业务层调用，传 locked=false）
   *
   * 注意：本方法不联动 confirmed 字段——锁与 confirm 是独立维度，
   *      由调用方按场景决定是否需要同步设置 confirmed。
   *
   * @param {number} artifactId
   * @param {boolean} locked
   * @returns {Object|null} 更新后的 artifact，未找到返回 null
   */
  setArtifactLock(artifactId, locked) {
    const allData = this._readData();
    allData.artifacts = Array.isArray(allData.artifacts) ? allData.artifacts : [];
    const index = allData.artifacts.findIndex((item) => item.id === artifactId);
    if (index === -1) return null;
    allData.artifacts[index] = {
      ...allData.artifacts[index],
      lockedByUser: Boolean(locked),
      updatedAt: new Date().toISOString(),
    };
    this._writeData(allData);
    return allData.artifacts[index];
  }

  /**
   * 查询 artifact 的用户锁状态。
   * 未找到的 artifact 返回 false（"无锁"对应"无保护"，调用方仍可读旧逻辑）。
   *
   * @param {number} artifactId
   * @returns {boolean}
   */
  isArtifactLocked(artifactId) {
    const data = this._readData();
    const item = (data.artifacts || []).find((a) => a.id === artifactId);
    return item ? Boolean(item.lockedByUser) : false;
  }

  /**
   * 查询某个 notebook 的指定 type+stage 最新 artifact 是否被用户锁定。
   * 用于 orchestrator 在 backtracking 前快速判断"是否会覆盖用户改动"。
   *
   * @param {number} notebookId
   * @param {string} type
   * @param {string} [stage]
   * @returns {boolean}
   */
  isLatestArtifactLocked(notebookId, type, stage = '') {
    const latest = this.getLatestArtifact(notebookId, type, stage);
    return latest ? Boolean(latest.lockedByUser) : false;
  }

  /**
   * getArtifactsByNotebook — 取某笔记本的全部产物。
   *
   * 2026-08-06：**这个方法此前根本不存在**，但 ipc/v2 下有 5 处在调它，
   *   而且都写成 `db.getArtifactsByNotebook ? db.getArtifactsByNotebook(id) : []`——
   *   方法不存在就静默走空数组，功能变成"永远返回 0 条"却不报任何错：
   *     · 批量复核永远 0 节（老师："重新质检没反应"）
   *     · 批量导出永远 0 份
   *     · 生成进度表时"读课程语境档案"分支从未生效
   *     · 按原标题重排永远说"找不到进度表"
   *   补上方法即可一次修好全部 5 处。
   *   教训：`obj.method ? obj.method() : 兜底` 这种"防御性"写法，在方法名写错时
   *   会把 bug 变成"静默的正常"——比直接报错危险得多。宁可炸，不要哑。
   */
  /**
   * getArtifactById — 按 id 精确取一份产物。
   * 2026-08-06：同样是"被调用但从未定义"。lecture.handlers 里用
   *   `typeof db.getArtifactById === 'function'` 做守卫，方法不存在就整段跳过，
   *   回落到 getLatestArtifact(取最新) —— **指定了第19节的 PPT，却悄悄用了最新那份**，
   *   讲稿因此可能挂到错误的节上。这类"静默换目标"比报错难查得多。
   */
  getArtifactById(id) {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return null;
    const data = this._readData();
    return (data.artifacts || []).find((a) => Number(a.id) === n) || null;
  }

  getArtifactsByNotebook(notebookId) {
    return this.listArtifacts({ notebookId: Number(notebookId) }) || [];
  }

  listArtifacts(filters = {}) {
    const data = this._readData();
    const notebookId = Number(filters.notebookId) || null;
    const type = filters.type || '';
    const stage = filters.stage || '';
    return (data.artifacts || [])
      .filter((item) => {
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (type && item.type !== type) return false;
        if (stage && item.stage !== stage) return false;
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  }

  getLatestArtifact(notebookId, type, stage = '') {
    return this.listArtifacts({ notebookId, type, stage })[0] || null;
  }

  createOperation(operationData = {}) {
    const allData = this._readData();
    allData.operations = Array.isArray(allData.operations) ? allData.operations : [];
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
    allData.operations.push(item);
    // 2026-08-10 环形上限：与 backendEvents 同理（曾累积 672 条 / 471KB），保留最近 500 条
    if (allData.operations.length > 500) {
      allData.operations = allData.operations.slice(-500);
    }
    this._writeData(allData);
    return item;
  }

  updateOperation(operationId, patch = {}) {
    const allData = this._readData();
    allData.operations = Array.isArray(allData.operations) ? allData.operations : [];
    const index = allData.operations.findIndex((item) => item.id === operationId);
    if (index === -1) {
      throw new Error('Operation not found');
    }
    const current = allData.operations[index];
    allData.operations[index] = {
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
    this._writeData(allData);
    return allData.operations[index];
  }

  // ──────────────────────────────────────────────────────
  //  Phase-6 M3.1：长会话日志压缩
  // ──────────────────────────────────────────────────────
  /**
   * 压缩单个 operation 的详细字段，节省长流水线下的存储与读取成本。
   *
   * 永远保留的核心字段（不压缩）：
   *   id/notebookId/stage/action/status/summary
   *   startedAt/finishedAt/createdAt/updatedAt
   *   outputArtifactIds/error
   *
   * 可压缩字段（按 level 处理）：
   *   input/output/warnings/metadata
   *
   * level 选项：
   *   'auto' (默认)       — 仅当 status='completed' 且未压缩时压缩为 summary；其他状态保持原样
   *   'success_summary'   — 强制压缩（即使 status≠completed）
   *   'archive'           — 极致压缩，input/output/warnings 全部清空，仅留指标摘要
   *
   * 设计准则：
   *  - 失败 operation 不压缩（错误堆栈、warnings 对调试至关重要）
   *  - 已压缩的不重复处理（通过 _compressed 字段判断幂等）
   *  - 调用方拿到的 finalOperation（来自 updateOperation 返回值）保持原样，
   *    本方法仅修改持久化层；事件订阅者也接到原始对象
   *
   * @param {number} operationId
   * @param {Object} [options]
   * @param {string} [options.level='auto']
   * @returns {Object|null} 压缩后的 operation；不存在返回 null
   */
  compressOperationDetail(operationId, options = {}) {
    const allData = this._readData();
    allData.operations = Array.isArray(allData.operations) ? allData.operations : [];
    const index = allData.operations.findIndex((item) => item.id === operationId);
    if (index === -1) return null;
    const op = allData.operations[index];
    const level = options.level || 'auto';

    // 幂等：已压缩则跳过（auto 模式视任何已压缩状态为完成）
    if (op._compressed) {
      if (level === 'auto') return op;
      if (op._compressed === level) return op;
    }

    // auto 模式仅压缩"已完成且成功"的 operation；运行中/失败保持全量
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
      // success_summary 或 auto + completed
      compressed.input = _summarizeInput(op.input);
      compressed.output = _summarizeOutput(op.output);
      compressed.warnings = Array.isArray(op.warnings) ? op.warnings.slice(0, 3) : [];
      compressed.metadata = _summarizeMetadata(op.metadata);
      compressed._compressed = 'success_summary';
    }
    compressed.updatedAt = new Date().toISOString();
    allData.operations[index] = compressed;
    this._writeData(allData);
    return compressed;
  }

  /**
   * 批量压缩某 notebook 下的历史 operation。
   * 调用场景：一次完整 Agent run 完成后清理空间，或定期维护。
   *
   * 返回 { compressedCount, skippedCount, byteSavedEstimate }（字节估算基于 JSON.stringify 长度）
   *
   * @param {number} notebookId
   * @param {Object} [options]
   * @param {string} [options.level='auto']
   * @param {string} [options.beforeIso] - ISO 时间字符串：仅压缩 createdAt < beforeIso 的 operation
   * @param {boolean} [options.includeRunning=false] - 是否压缩 status='running' 的（默认不）
   */
  compactOperationsByNotebook(notebookId, options = {}) {
    const allData = this._readData();
    allData.operations = Array.isArray(allData.operations) ? allData.operations : [];
    const level = options.level || 'auto';
    const beforeIso = typeof options.beforeIso === 'string' ? options.beforeIso : null;
    const includeRunning = Boolean(options.includeRunning);

    let compressedCount = 0;
    let skippedCount = 0;
    let byteSavedEstimate = 0;

    for (let i = 0; i < allData.operations.length; i++) {
      const op = allData.operations[i];
      if (Number(op.notebookId) !== Number(notebookId)) { skippedCount++; continue; }
      if (!includeRunning && op.status === 'running') { skippedCount++; continue; }
      if (beforeIso && (op.createdAt || '') >= beforeIso) { skippedCount++; continue; }
      if (op._compressed === level) { skippedCount++; continue; }

      const beforeBytes = JSON.stringify(op).length;
      const result = this.compressOperationDetail(op.id, { level });
      if (result && result._compressed) {
        compressedCount++;
        const afterBytes = JSON.stringify(result).length;
        byteSavedEstimate += Math.max(0, beforeBytes - afterBytes);
      } else {
        skippedCount++;
      }
    }
    return { compressedCount, skippedCount, byteSavedEstimate };
  }

  listOperations(filters = {}) {
    const data = this._readData();
    const notebookId = Number(filters.notebookId) || null;
    const stage = filters.stage || '';
    const status = filters.status || '';
    const action = filters.action || '';
    const limit = Number(filters.limit) || 0;
    const items = (data.operations || [])
      .filter((item) => {
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (stage && item.stage !== stage) return false;
        if (status && item.status !== status) return false;
        if (action && item.action !== action) return false;
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return limit > 0 ? items.slice(0, limit) : items;
  }

  createBackendEvent(eventData = {}) {
    const allData = this._readData();
    allData.backendEvents = Array.isArray(allData.backendEvents) ? allData.backendEvents : [];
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
    allData.backendEvents.push(item);
    // 2026-08-10 环形上限：事件表曾无限累积到 7546 条 / 2.5MB（读侧只用最近 24 条），
    //   每次 append 都把整库写放大。只保留最近 1000 条，旧事件直接滚出。
    if (allData.backendEvents.length > 1000) {
      allData.backendEvents = allData.backendEvents.slice(-1000);
    }
    this._writeData(allData);
    return item;
  }

  listBackendEvents(filters = {}) {
    const data = this._readData();
    const notebookId = Number(filters.notebookId) || null;
    const type = String(filters.type || '').trim();
    const stage = String(filters.stage || '').trim();
    const limit = Number(filters.limit) || 0;
    const items = (data.backendEvents || [])
      .filter((item) => {
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (type && item.type !== type) return false;
        if (stage && item.stage !== stage) return false;
        return true;
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return limit > 0 ? items.slice(0, limit) : items;
  }

  // ========================================
  // 鏁欏杩涘害琛紙Teaching Schedule锟?
  // ========================================

  saveTeachingSchedule(notebookId, schedule) {
    const updated = this.updateNotebook(notebookId, { teachingSchedule: schedule });
    if (!updated) {
      throw new Error('Notebook not found');
    }
    return updated.teachingSchedule;
  }

  getTeachingSchedule(notebookId) {
    const notebook = this.getNotebookById(notebookId);
    return notebook ? (notebook.teachingSchedule || null) : null;
  }

  // ========================================
  // 妯″潡锛圡odules锛夌浉鍏虫搷锟?
  // ========================================

  // 鍒涘缓妯″潡
  createModule(notebookId, moduleData) {
    const allData = this._readData();
    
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
    
    allData.modules.push(module);
    this._writeData(allData);
    
    return module.id;
  }

  // 鑾峰彇绗旇鏈殑鎵€鏈夋ā锟?
  getModulesByNotebook(notebookId) {
    const data = this._readData();
    return data.modules
      .filter(m => m.notebookId === notebookId)
      .sort((a, b) => a.moduleNumber - b.moduleNumber);
  }

  getModuleById(moduleId) {
    const data = this._readData();
    return data.modules.find((m) => m.id === moduleId) || null;
  }

  // Update module
  updateModule(moduleId, updateData) {
    const allData = this._readData();
    const index = allData.modules.findIndex(m => m.id === moduleId);
    if (index === -1) {
      throw new Error('Module not found');
    }
    allData.modules[index] = {
      ...allData.modules[index],
      ...updateData,
      updatedAt: new Date().toISOString()
    };
    this._writeData(allData);
    return allData.modules[index];
  }

  // Delete module
  deleteModule(moduleId) {
    const allData = this._readData();
    const exists = allData.modules.some(m => m.id === moduleId);
    if (!exists) {
      throw new Error('Module not found');
    }
    allData.modules = allData.modules.filter(m => m.id !== moduleId);
    this._writeData(allData);
  }

  // Replace all modules for a notebook
  replaceModules(notebookId, modules) {
    const allData = this._readData();
    const previous = allData.modules.filter(m => m.notebookId === notebookId);
    allData.modules = allData.modules.filter(m => m.notebookId !== notebookId);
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
    allData.modules.push(...normalized);
    this._writeData(allData);
    return this.getModulesByNotebook(notebookId);
  }

  setModuleStructureImage(moduleId, imageData = {}) {
    const allData = this._readData();
    const index = allData.modules.findIndex((m) => m.id === moduleId);
    if (index === -1) {
      throw new Error('Module not found');
    }
    const prev = allData.modules[index];
    const prevContent = prev.content && typeof prev.content === 'object' ? prev.content : {};
    allData.modules[index] = {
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
    this._writeData(allData);
    return allData.modules[index];
  }

  updateModuleContent(moduleId, contentPatch = {}, merge = true) {
    const allData = this._readData();
    const index = allData.modules.findIndex((m) => m.id === moduleId);
    if (index === -1) {
      throw new Error('Module not found');
    }
    const prev = allData.modules[index];
    const prevContent = prev.content && typeof prev.content === 'object' ? prev.content : {};
    allData.modules[index] = {
      ...prev,
      content: merge
        ? { ...prevContent, ...(contentPatch || {}) }
        : { ...(contentPatch || {}) },
      updatedAt: new Date().toISOString()
    };
    this._writeData(allData);
    return allData.modules[index];
  }

  // ========================================
  // 素材资源（Resources）相关操作
  // ========================================

  listResources(filters = {}) {
    const data = this._readData();
    const keyword = (filters.keyword || '').toLowerCase();
    const type = filters.type || '';
    const notebookId = filters.notebookId ? Number(filters.notebookId) : null;

    return (data.resources || [])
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
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  }

  createResource(resourceData) {
    const allData = this._readData();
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
      // 结构化标签字段
      moduleRef: resourceData.moduleRef || null,
      stage: resourceData.stage || null,
      usage: resourceData.usage || null,
      category: resourceData.category || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    allData.resources = Array.isArray(allData.resources) ? allData.resources : [];
    allData.resources.push(resource);
    this._writeData(allData);
    return resource;
  }

  upsertResourceByStoragePath(resourceData) {
    const allData = this._readData();
    allData.resources = Array.isArray(allData.resources) ? allData.resources : [];
    const index = allData.resources.findIndex((item) => item.storagePath === resourceData.storagePath);
    if (index === -1) {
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
      allData.resources.push(resource);
      this._writeData(allData);
      return resource;
    }
    allData.resources[index] = {
      ...allData.resources[index],
      ...resourceData,
      updatedAt: new Date().toISOString()
    };
    this._writeData(allData);
    return allData.resources[index];
  }

  // 按 ID 获取单个资源
  getResourceById(resourceId) {
    const data = this._readData();
    return (data.resources || []).find((item) => item.id === Number(resourceId)) || null;
  }

  // 更新资源字段
  updateResource(resourceId, patch = {}) {
    const allData = this._readData();
    allData.resources = Array.isArray(allData.resources) ? allData.resources : [];
    const index = allData.resources.findIndex((item) => item.id === Number(resourceId));
    if (index === -1) throw new Error('Resource not found');
    allData.resources[index] = {
      ...allData.resources[index],
      ...patch,
      tags: Array.isArray(patch.tags) ? patch.tags : allData.resources[index].tags,
      updatedAt: new Date().toISOString()
    };
    this._writeData(allData);
    return allData.resources[index];
  }

  // 给资源追加标签（不覆盖已有）
  addResourceTags(resourceId, newTags = []) {
    const allData = this._readData();
    allData.resources = Array.isArray(allData.resources) ? allData.resources : [];
    const index = allData.resources.findIndex((item) => item.id === Number(resourceId));
    if (index === -1) throw new Error('Resource not found');
    const existing = Array.isArray(allData.resources[index].tags) ? allData.resources[index].tags : [];
    const merged = [...new Set([...existing, ...newTags.filter(Boolean)])];
    allData.resources[index].tags = merged;
    allData.resources[index].updatedAt = new Date().toISOString();
    this._writeData(allData);
    return allData.resources[index];
  }

  // 按标签查询资源（多标签 AND）
  listResourcesByTags(tags = [], filters = {}) {
    const data = this._readData();
    const notebookId = filters.notebookId ? Number(filters.notebookId) : null;
    const type = filters.type || '';
    const tagsToMatch = tags.filter(Boolean).map(t => t.toLowerCase());
    return (data.resources || [])
      .filter((item) => {
        if (type && item.type !== type) return false;
        if (notebookId && Number(item.notebookId) !== notebookId) return false;
        if (!tagsToMatch.length) return true;
        const itemTags = (Array.isArray(item.tags) ? item.tags : []).map(t => String(t).toLowerCase());
        return tagsToMatch.every(t => itemTags.some(it => it.includes(t)));
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  }

  // 按模块查询资源
  listResourcesByModule(notebookId, moduleRef) {
    return this.listResourcesByTags([`模块:${moduleRef}`], { notebookId });
  }

  // 获取笔记本下所有标签统计
  listResourceTags(notebookId) {
    const data = this._readData();
    const tagCount = {};
    (data.resources || [])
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

  deleteResource(resourceId) {
    const allData = this._readData();
    const exists = allData.resources.some((item) => item.id === Number(resourceId));
    if (!exists) {
      throw new Error('Resource not found');
    }
    allData.resources = allData.resources.filter((item) => item.id !== Number(resourceId));
    this._writeData(allData);
    return true;
  }

  // ========================================
  // 璁剧疆锛圫ettings锛夌浉鍏虫搷锟?
  // ========================================

  // 淇濆瓨API瀵嗛挜
  // Keep local policy changes in one synchronous read/atomic file replacement.
  momaAccountSettings(change) {
    const data = this._readData();
    const current = Object.fromEntries(Object.entries(data.settings || {}).filter(([k]) =>
      k === 'moma_policy_history_v1' || k.startsWith('api_key_moma') || k.startsWith('api_key_ark') || k.startsWith('api_key_ai_provider')));
    if (change) {
      const patch = change(current);
      this._writeData({...data,settings:{...data.settings,...patch}});
    }
    return current;
  }

  saveApiKey(provider, apiKey) {
    const allData = this._readData();
    
    // 绠€鍗曠殑base64缂栫爜
    const encoded = Buffer.from(apiKey).toString('base64');
    allData.settings[`api_key_${provider}`] = encoded;
    allData.settings[`api_key_${provider}_encrypted`] = true;
    allData.settings[`api_key_${provider}_updated_at`] = new Date().toISOString();
    
    this._writeData(allData);
  }

  // 鑾峰彇API瀵嗛挜
  getApiKey(provider) {
    const data = this._readData();
    const encoded = data.settings[`api_key_${provider}`];
    
    if (!encoded) return null;
    
    // 瑙ｇ爜
    if (data.settings[`api_key_${provider}_encrypted`]) {
      return Buffer.from(encoded, 'base64').toString('utf8');
    }
    
    return encoded;
  }

  // 淇濆瓨璁剧疆
  saveSetting(key, value) {
    const allData = this._readData();
    allData.settings[key] = value;
    allData.settings[`${key}_updated_at`] = new Date().toISOString();
    this._writeData(allData);
  }

  // 鑾峰彇璁剧疆
  getSetting(key) {
    const data = this._readData();
    return data.settings[key] || null;
  }

  // ========================================
  // 宸ュ叿鏂规硶
  // ========================================

  // 鍏抽棴鏁版嵁搴擄紙JSON鏂囦欢涓嶉渶瑕佸叧闂級

  // ========================================
  // Agent 记忆（agent_memories）Phase-5C Step 4
  // ========================================

  /**
   * 保存一条 Agent 记忆（upsert：同 notebookId 只保留最新一条）
   * 超出全局上限（50 条）时删除最旧的条目。
   */
  saveAgentMemory(entry) {
    const MAX_MEMORIES = 50;
    const allData = this._readData();
    allData.agent_memories = Array.isArray(allData.agent_memories) ? allData.agent_memories : [];

    // upsert：删除同 notebookId 的旧记录
    allData.agent_memories = allData.agent_memories.filter(
      (m) => m.notebookId !== entry.notebookId
    );

    // 全局上限：超出时删除最旧的条目
    while (allData.agent_memories.length >= MAX_MEMORIES) {
      allData.agent_memories.shift();
    }

    allData.agent_memories.push({ ...entry, id: Date.now() });
    this._writeData(allData);
  }

  /**
   * 获取所有 Agent 记忆（供 memory.js 检索使用）
   * @returns {Array}
   */
  getAgentMemories() {
    const data = this._readData();
    return Array.isArray(data.agent_memories) ? data.agent_memories : [];
  }

  // ──────────────────────────────────────────────────────
  //  Phase-7.5 M7.5.1：Agent 暂停状态持久化
  // ──────────────────────────────────────────────────────
  /**
   * 保存 Agent 暂停状态（用于失败时等待老师介入，再恢复）
   * 同一 notebookId 至多 1 条，重复保存覆盖。
   *
   * @param {Object} state - { notebookId, stage, reason, details, suggestions, stepLog, agentState, pausedAt }
   * @returns {Object} 保存后的状态
   */
  saveAgentPauseState(state = {}) {
    const allData = this._readData();
    allData.agent_pause_states = Array.isArray(allData.agent_pause_states) ? allData.agent_pause_states : [];
    const notebookId = Number(state.notebookId);
    if (!notebookId) throw new Error('saveAgentPauseState: notebookId 必填');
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
    // 同 notebookId 替换
    allData.agent_pause_states = allData.agent_pause_states.filter(
      (item) => Number(item.notebookId) !== notebookId
    );
    allData.agent_pause_states.push(entry);
    this._writeData(allData);
    return entry;
  }

  /**
   * 获取笔记本的 Agent 暂停状态。
   * @param {number} notebookId
   * @returns {Object|null}
   */
  getAgentPauseState(notebookId) {
    const data = this._readData();
    const id = Number(notebookId);
    return (data.agent_pause_states || []).find((item) => Number(item.notebookId) === id) || null;
  }

  /**
   * Phase-7.6 R8：写入生成审计日志（fire-and-forget 用）
   * 已构造好的 entry 直接 push；单 notebook 上限淘汰由 generation-audit.service 控制
   *
   * @param {Object} entry - 由 buildAuditEntry 构造的标准化对象
   * @returns {Object} 写入的 entry
   */
  createGenerationAudit(entry) {
    const allData = this._readData();
    allData.generation_audit = Array.isArray(allData.generation_audit) ? allData.generation_audit : [];
    allData.generation_audit.push(entry);
    // 单 notebook 上限淘汰（200 条）
    const MAX_PER_NB = 200;
    const sameNbCount = allData.generation_audit.filter(
      (e) => Number(e.notebookId) === Number(entry.notebookId)
    ).length;
    if (sameNbCount > MAX_PER_NB) {
      // 找到最老的 sameNbCount-MAX_PER_NB 条移除
      const sameNbSorted = allData.generation_audit
        .filter((e) => Number(e.notebookId) === Number(entry.notebookId))
        .sort((a, b) => (a.createdAt || '') < (b.createdAt || '') ? -1 : 1);
      const toRemove = new Set(sameNbSorted.slice(0, sameNbCount - MAX_PER_NB).map((e) => e.id));
      allData.generation_audit = allData.generation_audit.filter((e) => !toRemove.has(e.id));
    }
    this._writeData(allData);
    return entry;
  }

  /**
   * 清除笔记本的 Agent 暂停状态（恢复后调用）。
   * @param {number} notebookId
   * @returns {boolean} 是否有移除
   */
  clearAgentPauseState(notebookId) {
    const allData = this._readData();
    allData.agent_pause_states = Array.isArray(allData.agent_pause_states) ? allData.agent_pause_states : [];
    const id = Number(notebookId);
    const before = allData.agent_pause_states.length;
    allData.agent_pause_states = allData.agent_pause_states.filter(
      (item) => Number(item.notebookId) !== id
    );
    const removed = allData.agent_pause_states.length < before;
    if (removed) this._writeData(allData);
    return removed;
  }

  // ═══════════════════════════════════════════════════════════════
  //  v4.3.3 D13 · artifact dirty 信号传播（2026-05-18）
  //  当上游 stage artifact 改变（confirm / update content），下游 stage 的现有 artifact
  //  自动标 dirty=true，提示老师"上游改了，需要重算"。但不删除老 artifact。
  // ═══════════════════════════════════════════════════════════════

  /**
   * 上游某个 stage confirm 或 content 变化后，把下游所有 stage artifact 标 dirty
   * @param {number} notebookId
   * @param {string} upstreamStage - 上游 stage key（如 'lecture'）
   * @param {string} [reason] - 触发原因
   */
  markDownstreamDirty(notebookId, upstreamStage, reason = 'upstream changed', lessonNumbers = null) {
    // v4.8 第②批（Codex P1-1）：下游集合改由依赖图算（v2/stage-graph · 唯一真源 contracts.STAGE_REQUIREMENTS 的传递闭包）。
    //   旧实现按 8 阶段数组往后全标：homework 改了把 video 也标脏（video 只依赖 lecture）；material 不在数组里则静默不标。
    //   material 是全环节软依赖 → 图函数里特判为"之后全部"。
    const downstreamStages = require('../v2/stage-graph').downstreamStages(upstreamStage);
    if (!downstreamStages.length) return { affected: 0, downstreamStages: [] };
    const data = this._readData();
    data.artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
    const now = new Date().toISOString();
    let affected = 0;
    data.artifacts = data.artifacts.map((a) => {
      if (Number(a.notebookId) !== Number(notebookId)) return a;
      if (!downstreamStages.includes(a.stage)) return a;
      if (a.status === 'deleted') return a;
      // 已 dirty 就不重复标，但更新 reason
      const lesson = lessonNumbers && a.stage !== 'report' && require('../v2/artifact-lesson').getArtifactLessonNumber(a);
      if (lessonNumbers && lesson && !lessonNumbers.includes(lesson)) return a;
      if (a.dirty) return { ...a, dirtyReason: reason, dirtyAt: now };
      affected += 1;
      return { ...a, dirty: true, dirtyReason: reason, dirtyAt: now };
    });
    this._writeData(data);
    return { affected, downstreamStages };
  }

  /**
   * 显式清 dirty（老师重算 / 老师"沿用"上游变化时调用）
   */
  clearArtifactDirty(artifactId) {
    const data = this._readData();
    data.artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
    const idx = data.artifacts.findIndex((a) => Number(a.id) === Number(artifactId));
    if (idx < 0) return null;
    data.artifacts[idx] = {
      ...data.artifacts[idx],
      dirty: false,
      dirtyReason: null,
      dirtyAt: null,
      updatedAt: new Date().toISOString(),
    };
    this._writeData(data);
    return data.artifacts[idx];
  }

  // ═══════════════════════════════════════════════════════════════
  //  v4.3.3 D12 · SessionContext 真持久化（2026-05-18）
  //  之前所有 4 个 method 不存在，session.handlers 兜底返 null
  //  现在落到 data.sessions[notebookId] = { activeLessonNumber, activeDesignArtifactId, ... }
  // ═══════════════════════════════════════════════════════════════

  getSessionContext(notebookId) {
    const id = Number(notebookId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const data = this._readData();
    data.sessions = data.sessions && typeof data.sessions === 'object' ? data.sessions : {};
    return data.sessions[id] || null;
  }

  /**
   * 浅合并 patch 进现有 session
   * @param {number} notebookId
   * @param {object} patch - { activeLessonNumber, activeDesignArtifactId, activeLectureArtifactId, activePptOutlineId, activeQuizId, activeHomeworkId, activeMicroVideoId, activeReportId, lastStageKey, ... }
   */
  updateSessionContext(notebookId, patch = {}) {
    const id = Number(notebookId);
    if (!Number.isFinite(id) || id <= 0) return null;
    const data = this._readData();
    data.sessions = data.sessions && typeof data.sessions === 'object' ? data.sessions : {};
    const existing = data.sessions[id] || {};
    const next = {
      ...existing,
      ...patch,
      notebookId: id,
      updatedAt: new Date().toISOString(),
    };
    data.sessions[id] = next;
    this._writeData(data);
    return next;
  }

  /**
   * 切节课：找出该 notebook 下第 N 节的最新 design / lecture / ppt / quiz / homework / micro_video artifact id
   * 并把它们写进 session，让所有 stage 切到第 N 节时数据一致
   */
  switchActiveLesson(notebookId, lessonNumber) {
    const id = Number(notebookId);
    const ln = Number(lessonNumber);
    if (!Number.isFinite(id) || id <= 0) return null;
    if (!Number.isFinite(ln) || ln <= 0) return null;
    const allArtifacts = this.listArtifacts({ notebookId: id }) || [];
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
      // v4.3.3 Codex #3：统一为 video_prompt（实际生成 type），兜底兼容老 micro_video_plan
      activeMicroVideoId: pickLatestForLesson('video_prompt', 'video') || pickLatestForLesson('micro_video_plan', 'video'),
    };
    return this.updateSessionContext(id, patch);
  }

  /**
   * 单独切某类 artifact（如老师在历史版本里挑了不同 design）
   */
  setActiveArtifact(notebookId, kind, artifactId) {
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
  //  批 1（2026-09-07 · 账本改造）：ad-hoc 集合收口为方法
  //  此前 school-preset.service / workbench.handlers / generation-audit.service 直接翻 _readData，
  //  任何别的存储引擎都接不上。现在两个后端（本文件 / db-pg.js）同名实现，服务层只认方法。
  // ═══════════════════════════════════════════════════════════════
  // 2026-09-08 段落向量：JSON 账本（桌面 / 过渡）不建索引——返回空，检索自动退回关键词
  async listPassageHashes() { return []; }
  async listPassageVectors() { return []; }
  async upsertPassageVectors() { return 0; }

  listSchoolPresets() {
    const d = this._readData();
    return Array.isArray(d.schoolPresets) ? d.schoolPresets : [];
  }

  replaceSchoolPresets(list) {
    const d = this._readData();
    d.schoolPresets = Array.isArray(list) ? list : [];
    this._writeData(d);
    return d.schoolPresets;
  }

  getGlobalState(key) {
    const d = this._readData();
    const g = d.globalState && typeof d.globalState === 'object' ? d.globalState : {};
    return g[key] === undefined ? null : g[key];
  }

  setGlobalState(key, value) {
    const d = this._readData();
    d.globalState = d.globalState && typeof d.globalState === 'object' ? d.globalState : {};
    d.globalState[key] = value;
    this._writeData(d);
    return value;
  }

  listGenerationAudit(notebookId) {
    const d = this._readData();
    const nb = Number(notebookId);
    if (!Number.isFinite(nb)) return [];
    return (Array.isArray(d.generation_audit) ? d.generation_audit : []).filter((e) => Number(e.notebookId) === nb);
  }

  close() {
  }

  transaction(callback) {
    return callback();
  }
}

DatabaseManager.prototype.kind = 'json';
module.exports = DatabaseManager;

