/**
 * 系统级 handlers
 *
 * 处理的 channel：
 *   schedule:get, schedule:save（教学进度表）
 *   settings:saveApiKey, settings:getApiKey（API 密钥）
 *   util:openExternalUrl（外部链接）
 *   workspace:getNotebookRoot, workspace:openNotebookRoot（工作区目录）
 *
 * 直接 require（稳定依赖）：
 *   path, electron { app, shell }
 *
 * 运行时依赖（通过 getDeps 惰性获取）：
 *   { db, patchCourseProject, ensureNotebookWorkspaceState, ensureNotebookWorkspaceDirs }
 *
 * 本地工具（从 index.js 提取，纯函数）：
 *   normalizeScheduleInput, getTeacherWorkspaceRoot
 */

const path = require('path');
const { app, shell, net, BrowserWindow } = require('../host/electron');
const mammoth = require('mammoth');

// Phase-8 M0+（2026-05-02）：URL 抓取改走统一 web-extractor service
// 该 service 封装了 4 层策略：站点专属 → httpGet+Defuddle → BrowserWindow+Defuddle → 兜底
// 详见 src/main/services/web-extractor.service.js 顶部注释
const webExtractor = require('../services/web-extractor.service');

/**
 * @deprecated Phase-8 M0+ 起此函数仅作为 web-extractor 不可用时的兜底
 * Phase-7.7 D4（2026-04-30）：用隐藏 BrowserWindow 抓取 SPA 网站
 *
 * @param {string} url
 * @returns {Promise<string>} 页面渲染后的纯文本（最多 8000 字）
 */
async function fetchUrlContentWithBrowser(url) {
  return new Promise((resolve, reject) => {
    let win = null;
    let settled = false;

    const cleanup = () => {
      try {
        if (win && !win.isDestroyed()) {
          win.destroy();
          win = null;
        }
      } catch {}
    };
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(val);
    };

    // 30 秒总超时（含加载 + 等待 JS 渲染）
    const timer = setTimeout(() => done(reject, new Error('页面加载超时（30秒）')), 30000);

    try {
      win = new BrowserWindow({
        show: false,
        width: 1280,
        height: 800,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          // 拒绝弹窗 / 自动播放等干扰
          backgroundThrottling: false,
        },
      });

      win.webContents.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      );

      // 关闭弹窗、新窗口跳转
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

      let loadFinished = false;

      win.webContents.on('did-finish-load', async () => {
        if (loadFinished) return;
        loadFinished = true;
        try {
          // 等 2.5 秒让 SPA 的 React/Vue 初始化 + 数据请求完成
          await new Promise((r) => setTimeout(r, 2500));
          if (settled || !win || win.isDestroyed()) return;
          // 取页面主体文本，优先 main/article 区域
          const text = await win.webContents.executeJavaScript(
            `
            (function() {
              try {
                // 移除 script/style 减少噪音
                document.querySelectorAll('script,style,noscript').forEach(el => el.remove());
                const main = document.querySelector('main, article, [role="main"], .content, #content');
                const body = main || document.body;
                if (!body) return '';
                return (body.innerText || body.textContent || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 8000);
              } catch (e) {
                return '__ERR__' + e.message;
              }
            })()
          `,
            true
          );
          clearTimeout(timer);
          done(resolve, String(text || ''));
        } catch (e) {
          clearTimeout(timer);
          done(reject, new Error(`提取内容失败：${e.message}`));
        }
      });

      win.webContents.on('did-fail-load', (event, errorCode, errorDesc) => {
        clearTimeout(timer);
        done(reject, new Error(`加载失败（${errorCode}）：${errorDesc || '未知原因'}`));
      });

      win.loadURL(url).catch((e) => {
        clearTimeout(timer);
        done(reject, e);
      });
    } catch (e) {
      clearTimeout(timer);
      done(reject, e);
    }
  });
}

// ── URL 文本提取工具（纯函数） ───────────────────────────────────────────────────

/**
 * 发起 HTTP/HTTPS GET 请求，返回响应文本
 * 使用 Electron net 模块（Chromium 网络栈），兼容 CDN/反爬站点
 * ⚠ 2026-08-27 F34 排查确认：本函数已无任何调用方（死代码，抓取统一走 web-extractor）——
 *   保留仅为 @deprecated 历史兜底说明；若要复活必须先加 fetch 兜底（Web 替身无 net.request）
 * 自动跟随重定向，超时 15 秒，内容上限 500KB
 */
function httpGet(url) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => { if (!settled) { settled = true; fn(val); } };

    const request = net.request({
      url,
      method: 'GET',
      redirect: 'follow'
    });

    // 使用真实 Chrome User-Agent，避免被 CDN 拦截
    request.setHeader('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36');
    request.setHeader('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
    request.setHeader('Accept-Language', 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7');
    request.setHeader('Cache-Control', 'no-cache');

    const timer = setTimeout(() => {
      try { request.abort(); } catch (_) {}
      done(reject, new Error('请求超时（15秒）'));
    }, 15000);

    request.on('response', (response) => {
      clearTimeout(timer);
      if (response.statusCode !== 200) {
        done(reject, new Error(`HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      let totalSize = 0;
      response.on('data', (chunk) => {
        chunks.push(chunk);
        totalSize += chunk.length;
        if (totalSize > 500 * 1024) {
          // 超过 500KB 截断，已足够提取文本
          done(resolve, Buffer.concat(chunks).toString('utf8'));
        }
      });
      response.on('end', () => done(resolve, Buffer.concat(chunks).toString('utf8')));
      response.on('error', (e) => done(reject, e));
    });

    request.on('error', (e) => { clearTimeout(timer); done(reject, e); });
    request.end();
  });
}

/**
 * 从 HTML 字符串中提取可读文本（去标签、去脚本/样式）
 * 返回最多 3000 字（避免 prompt 过长）
 */
function extractTextFromHtml(html, maxChars = 3000) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[\s]{3,}/g, '\n')
    .trim();
  // 优先保留前 maxChars 字内容
  return text.length > maxChars ? text.slice(0, maxChars) + '…（已截断至 3000 字）' : text;
}

// ── 本地工具（纯函数） ─────────────────────────────────────────────────────────

/**
 * 验证并规范化教学进度表数组，确保每条目有 topic 和正值 hours
 * @param {Array} schedule
 * @returns {Array<{ week, topic, hours, methods, assignment }>}
 */
function normalizeScheduleInput(schedule) {
  const list = Array.isArray(schedule) ? schedule : [];
  return list.map((item, index) => {
    const week = Number(item?.week) || index + 1;
    const topic = String(item?.topic || '').trim();
    const hours = Number(item?.hours) || 0;
    const methods = String(item?.methods || '').trim();
    const assignment = String(item?.assignment || '').trim();
    if (!topic) throw new Error(`Schedule item ${index + 1} is missing topic`);
    if (hours <= 0) throw new Error(`第 ${index + 1} 条进度表时长必须大于 0`);
    return { week, topic, hours, methods, assignment };
  });
}

/** 返回教师工作区根目录路径 */
function getTeacherWorkspaceRoot() {
  return path.join(app.getPath('documents'), '驭课Agent工作区');
}

// ── 注册入口 ──────────────────────────────────────────────────────────────────

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {Function} getDeps
 */
function register(ipcMain, getDeps) {
  // ── 教学进度表 ─────────────────────────────────────────────────────────────

  ipcMain.handle('schedule:get', async (event, notebookId) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const schedule = await db.getTeachingSchedule(notebookId);
      return { success: true, data: schedule };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('schedule:save', async (event, { notebookId, schedule }) => {
    const { db, patchCourseProject } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const normalized = normalizeScheduleInput(schedule);
      const saved = await db.saveTeachingSchedule(notebookId, normalized);
      await patchCourseProject(notebookId, {
        schedule: normalized,
        dirty: true,
        dirtyReason: 'schedule-updated',
        dirtyAt: new Date().toISOString()
      });
      return { success: true, data: saved };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // ── API 密钥管理 ───────────────────────────────────────────────────────────

  const policy = require('../../server/moma-policy');
  const session = () => require('../../server/context').current();
  for (const [channel, run] of Object.entries({
    'system:verifyModelConnection': (args) => require('../api/verify-model-connection').verifyModelConnection(getDeps().db,args.provider),
    'settings:momaPolicy': (args) => policy.describe(getDeps().db, session(), args.scope),
    'settings:arkProfile': () => require('../../server/ark-settings').settings(getDeps().db, session()),
    'settings:applyArkProfile': (args) => require('../../server/ark-settings').settings(getDeps().db, session(), args),
    'settings:applyMomaPolicy': (args) => policy.apply(getDeps().db, session(), args),
    'settings:momaUsage': (args) => require('../../server/moma-usage').report(session(), args),
  })) {
    ipcMain.handle(channel, async (_event, args = {}) => {
      try { return { success:true, data:await run(args || {}) }; }
      catch (error) { return { success:false, error:error.message }; }
    });
  }
  ipcMain.handle('settings:saveApiKey', async (event, { provider, apiKey }) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      if (typeof provider !== 'string') throw Error('无效的配置项');
      if (session()?.userId && (/^moma/i.test(provider) || /^ai_provider_/i.test(provider))) throw Error('请在 MoMA 页面授权整份模型配置');
      if (session()?.userId && /^ark_(endpoint|model)/.test(provider)) {
        const actor = policy.authority(session());
        if (actor.school && !actor.admin) throw Error('请由本校管理员设置模型');
      }
      if (provider === 'ai_provider') {
        if (!['ark', 'moma'].includes(apiKey)) throw new Error('请选择火山引擎或 MoMA');
        const tenant = require('../../server/context').current()?.userId;
        if (tenant && process.env.YUKE_PG_URL) {
          const jobs = require('../jobs/job-store');
          for (const status of ['queued', 'running']) {
            if ((await jobs.list({ tenant, status, limit: 1 })).length) throw new Error('当前有排队或运行任务，请完成或取消后再切换服务商');
          }
        }
        const required = apiKey === 'moma' ? ['moma', 'moma_model_text'] : ['ark', 'ark_endpoint_text'];
        for (const key of required) {
          if (!String(await db.getApiKey(key) || '').trim()) throw new Error('请先保存所选平台的API密钥和文字模型，再启用');
        }
      }
      if (provider === 'ai_provider' && session()?.userId) await policy.selectProvider(db,session(),apiKey);
      else if (session()?.userId && /^ark(?:$|_)/.test(provider)) await policy.saveArkSetting(db,session(),provider,apiKey);
      else await db.saveApiKey(provider, apiKey);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  ipcMain.handle('settings:getApiKey', async (event, provider) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const apiKey = await db.getApiKey(provider);
      const redact = session()?.userId && policy.SECRETS.includes(provider);
      return { success: true, data: redact && apiKey ? '••••••••' : apiKey };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // ── 声音复刻合成（v4.3.3 功能5+ · 周老师真声朗读 · 2026-05-30）────────────
  //   读 settings 里 voice_clone_api_key + voice_clone_speaker_id，调火山声音复刻
  //   合成选段文本，返回 base64 mp3 给 renderer 播放。
  ipcMain.handle('v2:synthesizeLectureVoice', async (event, payload = {}) => {
    const { db } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      await require('../api/provider-selection').requireArkCapability(db, '声音复刻');
      const text = String(payload.text || '').trim();
      if (!text) return { success: false, error: '请先选中要朗读的讲稿段落' };
      // 防超额：单次合成限 1000 字符（声音复刻按字符计费，选段朗读足够）
      if (text.length > 1000) {
        return { success: false, error: `选段过长（${text.length} 字），单次最多 1000 字。请选更短的一段（按字符计费）。` };
      }
      const apiKey = await db.getApiKey('voice_clone_api_key');
      const speakerId = await db.getApiKey('voice_clone_speaker_id');
      if (!apiKey || !speakerId) {
        return { success: false, error: '未配置声音复刻。请在「API 配置」填入声音复刻 API Key 和音色 ID。' };
      }
      const { synthesizeVoice } = require('../api/volc-voice-clone');
      const speedRatio = Number(payload.speedRatio) > 0 ? Number(payload.speedRatio) : 1.0;
      const result = await synthesizeVoice({ apiKey, speakerId, text, speedRatio });
      return result; // { success, audioBase64, encoding } 或 { success:false, error }
    } catch (error) {
      console.error('[v2:synthesizeLectureVoice] 异常：', error);
      return { success: false, error: error.message };
    }
  });

  // ── 外部链接 ───────────────────────────────────────────────────────────────

  ipcMain.handle('util:openExternalUrl', async (event, url) => {
    try {
      const target = String(url || '').trim();
      if (!/^https?:\/\//i.test(target)) {
        return { success: false, error: 'invalid url' };
      }
      await shell.openExternal(target);
      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // ── 工作区目录 ─────────────────────────────────────────────────────────────

  // 获取笔记本工作区根路径（并确保目录已创建）
  ipcMain.handle('workspace:getNotebookRoot', async (event, notebookId) => {
    const { db, ensureNotebookWorkspaceState, ensureNotebookWorkspaceDirs } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(Number(notebookId)));
      if (!notebook) return { success: false, error: 'Notebook not found' };
      return {
        success: true,
        data: {
          rootPath: notebook.workspacePath || ensureNotebookWorkspaceDirs(notebook),
          docsRoot: getTeacherWorkspaceRoot()
        }
      };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });

  // ── 参考资料：URL 文本提取 ─────────────────────────────────────────────────────
  // Phase-8 M0+（2026-05-02）：4 层抓取策略（src/main/services/web-extractor.service.js）
  //   ① 站点专属规则（知乎/CSDN/简书/微信公众号）—— 命中则毫秒级精准提取
  //   ② httpGet HTML + Defuddle —— 服务端渲染网站，秒级
  //   ③ BrowserWindow + 自动滚动 + 启发式点击「展开全文」+ Defuddle —— SPA 网站，10-15 秒
  //   ④ 兜底 raw text —— 前三层全部失败时
  //
  // 升级说明：相比原 D4 的双层（httpGet → BrowserWindow innerText），现在新增：
  //   - Defuddle 取代 innerText：从满页噪声中精准提取主文（基于 Mozilla Readability，2025 升级版）
  //   - 自动滚动 4 轮：触发懒加载 / 折叠展开
  //   - 启发式点击「展开全文 / Read more」
  //   - 中国常用站点专属规则
  //   - 输出 markdown 格式，AI 上下文更友好
  ipcMain.handle('system:fetchUrlContent', async (event, url) => {
    try {
      const result = await webExtractor.extractFromUrl(url, { preferMarkdown: true });
      if (!result.success) {
        return { success: false, error: result.error };
      }
      // 兼容老调用方：text 字段保留为主要内容（markdown 优先），保留旧字段名
      return {
        success: true,
        data: {
          text: result.data.markdown || result.data.text,
          charCount: result.data.charCount,
          url: result.data.url,
          method: result.data.method,        // 'site:知乎专栏' / 'http+defuddle' / 'browser+defuddle' / 'raw'
          title: result.data.title || '',    // 新增字段：页面标题
        },
      };
    } catch (err) {
      console.error('[system:fetchUrlContent] 未捕获异常：', err);
      return { success: false, error: `抓取异常：${err.message}` };
    }
  });

  // ── v4.3.0 D3（2026-05-18）：.pptx 参考素材解析 ─────────────────────────────
  //   提取每页文字 + 排版密度，给 AI 学风格（不抄具体内容）
  /**
   * system:readXlsxContent — Excel 表格解析（2026-08-06 老师实测发现缺失）
   *
   * 为什么必须有：老师的《课程结构明细表》就是 .xlsx，里面是**最结构化的课程骨架**
   *   （周次/课次/篇章/主题/学时/授课方式/作业次数），比任何 Word 都更适合喂给 AI。
   *   此前上传白名单漏了 xlsx，老师第一次实测就撞上——这类"最该支持的格式反而不支持"
   *   属于典型的开发者视角盲区。
   *
   * 实现：xlsx 本质是 zip+XML，用已有的 jszip 直接读，不新增依赖（H8）。
   *   逐行拼成 "单元格 | 单元格" 的文本，保留行列关系，AI 能看懂表结构。
   */
  /**
   * 2026-08-08 大文件进料口（老师实测反馈：参考课件 pptx 超 20MB 被拒）。
   * 20MB 限制的由来是"renderer 整文件转 base64 走 IPC"的搬运成本；但老师的课件
   * 带图片超 20MB 太常见，而我们只提取文字——图片再大都与解析无关。
   * 解法：renderer 对大文件改传 filePath（Electron 的 File 自带磁盘路径），
   * 主进程直接读盘。**四个解析 handler 共用本函数取料，解析实现仍是唯一一份**。
   * 上限 200MB 防误拖视频；路径必须是已存在的绝对路径文件。
   */
  const payloadBuffer = ({ base64, filePath }) => {
    if (base64) return Buffer.from(base64, 'base64');
    const p = String(filePath || '').trim();
    if (!p) throw new Error('文件内容为空');
    const fs = require('fs');
    if (!path.isAbsolute(p)) throw new Error('文件路径无效');
    if (global.__yukeFileReadGuard) global.__yukeFileReadGuard(p);   // Web 版路径越权闸（2026-08-24；桌面版无此钩子）
    const st = fs.statSync(p);
    if (!st.isFile()) throw new Error('不是文件');
    if (st.size > 200 * 1024 * 1024) throw new Error('超过 200MB——这不像课程文档，请确认没拖错文件（如视频）');
    return fs.readFileSync(p);
  };

  ipcMain.handle('system:readXlsxContent', async (event, { base64, filePath, filename, maxChars }) => {
    try {
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(payloadBuffer({ base64, filePath }));

      // 共享字符串表：xlsx 把重复文本抽到这里，单元格只存下标
      let shared = [];
      const ssFile = zip.file('xl/sharedStrings.xml');
      if (ssFile) {
        const ss = await ssFile.async('string');
        const siRe = /<si>([\s\S]*?)<\/si>/g;
        let m;
        while ((m = siRe.exec(ss)) !== null) {
          const tRe = /<t[^>]*>([\s\S]*?)<\/t>/g;
          let t, buf = '';
          while ((t = tRe.exec(m[1])) !== null) buf += t[1];
          shared.push(buf);
        }
      }

      // 遍历所有工作表
      const sheetNames = Object.keys(zip.files)
        .filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
        .sort();
      if (!sheetNames.length) return { success: false, error: '未找到工作表（文件可能损坏）' };

      const out = [];
      for (const name of sheetNames) {
        const xml = await zip.file(name).async('string');
        const rowRe = /<row[^>]*>([\s\S]*?)<\/row>/g;
        let rm;
        const rows = [];
        while ((rm = rowRe.exec(xml)) !== null) {
          // 2026-08-07 修复：原正则 `<c ...>(内容)</c>` **不认自闭合空单元格**。
          //   xlsx 里带样式的空格写成 `<c r="D1" s="5"/>`，此时 [^>]* 会吃掉 ` s="5"/`，
          //   然后把**下一个单元格的内容**当成自己的 → D 抢走 E 的值，整行右侧全错位。
          //   老师表里 C1:D1 是合并单元格（章节跨两列），D1 正是自闭合空格，
          //   于是表头「标题」被 D 吞掉 → 解析器找不到「标题」列 → 整张表识别失败。
          //   两种形态都要认：自闭合（无值）与常规（有值）。
          const cRe = /<c\s+r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
          let c;
          const cells = [];
          while ((c = cRe.exec(rm[1])) !== null) {
            // 自闭合单元格 c[4] 为 undefined —— 那就是一个真正的空格，跳过（位置留空即可）
            const vm = c[4] ? c[4].match(/<v>([\s\S]*?)<\/v>/) : null;
            if (!vm) continue;
            const isShared = /t="s"/.test(c[3]);
            const val = isShared ? (shared[Number(vm[1])] || '') : vm[1];
            // XML 实体还原：老师表格里的中文引号在 xlsx 里存成 &quot;，不还原会原样进 prompt
            const plain = String(val)
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
              .replace(/&amp;/g, '&')
              .trim();
            // ══════════════════════════════════════════════════════════════
            // 2026-08-07 修复：原来是 `if (plain) cells.push(plain)` —— 读了列字母
            //   r="C5" 却**不用**，只把非空值依次追加。xlsx 会省略空单元格，
            //   于是中间任何一个空格都让后面所有列**左移一位**。
            //   老师的《课程结构明细表》里「章节」「篇章」只在每篇首行写、
            //   「案例/三师同堂/实训录制」大量留空 → 列整体错位，
            //   第 1 次课的「案例」被读成了「实训录制」的值"第一集"。
            //   这类错位**不报错、只出错数据**，是最难发现的一种。
            //   → 按列字母定位落座，空列补空串，保证列序与表头一一对应。
            // ══════════════════════════════════════════════════════════════
            const colIdx = c[1].split('').reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
            if (colIdx >= 0) cells[colIdx] = plain;
          }
          if (cells.length) {
            for (let i = 0; i < cells.length; i += 1) if (cells[i] === undefined) cells[i] = '';
            // 整行都空就不要（避免表格底部的空行进来）
            if (cells.some((x) => String(x).trim())) rows.push(cells.join(' | '));
          }
        }
        if (rows.length) {
          out.push('【工作表 ' + (sheetNames.length > 1 ? name.replace(/.*\//, '') : '') + '】');
          out.push(rows.join(String.fromCharCode(10)));
        }
      }

      const raw = out.join(String.fromCharCode(10)).trim();
      if (raw.length < 10) return { success: false, error: '表格内容过少（可能是空表或纯图片表）' };
      const LIMIT = Math.max(1000, Math.min(Number(maxChars) || 8000, 200000));
      const text = raw.length > LIMIT ? raw.slice(0, LIMIT) + '…（已截断至 ' + LIMIT + ' 字）' : raw;
      return { success: true, data: { text, charCount: text.length, filename: String(filename || '表格') } };
    } catch (error) {
      console.error('[system:readXlsxContent]', error);
      return { success: false, error: 'Excel 解析失败：' + error.message };
    }
  });


  /**
   * system:readEpubContent — 电子教材 epub 解析（2026-08-10 Sprint C9 · 老师反馈 bug01
   * 「整本书的上传不支持 .epub，这个是电子教材的基本格式」）。
   * epub = zip + XHTML：按 OPF spine 顺序抽正文；spine 解析失败退回"全部 html 按路径序"。
   * 复用 jszip（H8 零新依赖）+ payloadBuffer（>20MB 走磁盘路径）。
   */
  ipcMain.handle('system:readEpubContent', async (event, { base64, filePath, filename, maxChars }) => {
    try {
      const JSZip = require('jszip');
      const zip = await JSZip.loadAsync(payloadBuffer({ base64, filePath }));
      const stripHtml = (s) => String(s || '')
        .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&')
        .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*\n+/g, '\n').trim();

      // ① 标准路径：container.xml → OPF → spine 顺序
      let docPaths = [];
      try {
        const container = await zip.file('META-INF/container.xml').async('string');
        const opfPath = (container.match(/full-path="([^"]+)"/) || [])[1];
        const opf = await zip.file(opfPath).async('string');
        const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
        const manifest = {};
        const itemRe = /<item\s+[^>]*?id="([^"]+)"[^>]*?href="([^"]+)"[^>]*?\/?>/g;
        let m;
        while ((m = itemRe.exec(opf)) !== null) manifest[m[1]] = opfDir + decodeURIComponent(m[2]);
        const spineRe = /<itemref\s+[^>]*?idref="([^"]+)"/g;
        while ((m = spineRe.exec(opf)) !== null) if (manifest[m[1]]) docPaths.push(manifest[m[1]]);
      } catch (_) { docPaths = []; }
      // ② 兜底：全部 html/xhtml 按路径序
      if (!docPaths.length) {
        docPaths = Object.keys(zip.files).filter((f) => /\.x?html?$/i.test(f)).sort();
      }
      const parts = [];
      for (const p of docPaths) {
        const f = zip.file(p);
        if (!f) continue;
        const t = stripHtml(await f.async('string'));
        if (t.length > 30) parts.push(t);
      }
      const raw = parts.join('\n\n').trim();
      if (raw.length < 50) return { success: false, error: 'epub 里没抽到正文（可能是纯图片扫描版电子书）' };
      const LIMIT = Math.max(1000, Math.min(Number(maxChars) || 60000, 200000));
      const text = raw.length > LIMIT ? raw.slice(0, LIMIT) + `…（已截断至 ${LIMIT} 字，全书共 ${raw.length} 字）` : raw;
      return { success: true, data: { text, charCount: text.length, chapters: docPaths.length, filename: String(filename || 'epub 电子书') } };
    } catch (error) {
      console.error('[system:readEpubContent]', error);
      return { success: false, error: `epub 解析失败：${error.message}` };
    }
  });

  ipcMain.handle('system:readPptxContent', async (event, { base64, filePath, filename, maxChars, contentMode, includeVisualPages, reviewerImageText }) => {
    try {
      let buffer = payloadBuffer({ base64, filePath });
      const extension = path.extname(filename || '').toLowerCase() === '.ppt' ? 'ppt' : 'pptx';
      const converter = require('../services/presentation-converter');
      if (contentMode === 'style' && includeVisualPages && converter.available()) {
        const data = await converter.readPresentationStyle(buffer, extension);
        const limit = Math.max(1000, Math.min(Number(maxChars) || 8000, 200000));
        return { success: true, data: { ...data, text: data.text.slice(0, limit), totalChars: data.text.length, filename } };
      }
      if (extension === 'ppt') buffer = await converter.convertPresentation(buffer, extension, 'pptx');
      const { parsePptxBuffer, formatForStyleReference, formatForContentReference } = require('../services/pptx-parser.service');
      const parsed = await parsePptxBuffer(buffer, { includeVisualPages, reviewerImageText });
      if (parsed.slideCount === 0) {
        return { success: false, error: '未提取到任何幻灯片（文件可能损坏或加密）' };
      }
      const text = contentMode === 'full' ? formatForContentReference(parsed) : formatForStyleReference(parsed);
      return {
        success: true,
        data: {
          text: (() => { const L = Math.max(1000, Math.min(Number(maxChars) || 8000, 200000));   // F4：同上
                         return text.length > L ? text.slice(0, L) + `
…（已截断 ${L} 字）` : text; })(),
          slideCount: parsed.slideCount,
          totalChars: parsed.totalChars,
          extractionEvidence: parsed.extractionEvidence,
          ...(parsed.visualPreviews ? { visualPreviews: parsed.visualPreviews } : {}),
          filename: String(filename || 'PPT 文件'),
        },
      };
    } catch (error) {
      console.error('[system:readPptxContent]', error);
      return { success: false, error: `解析失败：${error.message}` };
    }
  });

  // ── 参考资料：.docx 教案解析 ──────────────────────────────────────────────────
  // 接受 base64 编码的 .docx 文件内容，用 mammoth 提取纯文本
  ipcMain.handle('system:readDocxContent', async (event, { base64, filePath, filename, maxChars, includeVisualPages }) => {
    try {
      const buffer = payloadBuffer({ base64, filePath });
      // mammoth 提取纯文本（忽略格式，只要文字）
      const result = await mammoth.extractRawText({ buffer });
      const raw = String(result.value || '').trim();
      if (raw.length < 20) {
        return { success: false, error: '文档内容过少或格式不支持' };
      }
      // 截取前 5000 字
      // F4（2026-08-05）：截断上限可由调用方指定。默认值＝旧行为（零回归）；
      //   课程素材上传传 60000 —— 老师真实课标 673KB docx 抽出约 2-5 万字，
      //   旧的 5000/8000 会把章节表整段截没，正是 F6「六个篇名丢失」的根因之一。
      const _LIMIT = Math.max(1000, Math.min(Number(maxChars) || 5000, 200000));
      const text = raw.length > _LIMIT ? raw.slice(0, _LIMIT) + `…（已截断至 ${_LIMIT} 字）` : raw;
      const evidence = await require('../services/office-extraction-evidence').docxEvidence(buffer, raw, { includeVisualPages });
      return {
        success: true,
        data: { text, charCount: text.length, filename: String(filename || '文档'), ...evidence }
      };
    } catch (error) {
      return { success: false, error: `解析失败：${error.message}` };
    }
  });

  // ── v4.3.0 D6.4（2026-05-18）：PDF 数字版文本抽取 ────────────────────────────
  //   仅支持数字版（有 text layer）；扫描版（图片版）抽不到，需要走 OCR 单页
  //   依赖：pdf-parse@2.x（class API：new PDFParse({data}).getText()）
  ipcMain.handle('system:readPdfContent', async (event, { base64, filePath, filename, maxChars, includeVisualPages }) => {
    let parser = null;
    try {
      const buffer = payloadBuffer({ base64, filePath });
      let PDFParse;
      try {
        ({ PDFParse } = require('pdf-parse'));
      } catch (e) {
        return { success: false, error: `pdf-parse 依赖未安装或加载失败：${e.message}` };
      }
      parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      const raw = String(result?.text || '').trim();
      const visualPages = includeVisualPages ? await require('../services/reference-pdf-visuals').samplePdfPages(parser, result.total || result.pages?.length || 1) : null;
      if (raw.length < 20 && !visualPages) {
        return {
          success: false,
          error: '未提取到可读文本。常见原因：扫描版 PDF（图片版）不支持文本抽取，请用截图导出后走图片 OCR'
        };
      }
      // F4（2026-08-05）：截断上限可由调用方指定。默认值＝旧行为（零回归）；
      //   课程素材上传传 60000 —— 老师真实课标 673KB docx 抽出约 2-5 万字，
      //   旧的 5000/8000 会把章节表整段截没，正是 F6「六个篇名丢失」的根因之一。
      const _LIMIT = Math.max(1000, Math.min(Number(maxChars) || 8000, 200000));
      const text = raw.length > _LIMIT ? raw.slice(0, _LIMIT) + `
…（已截断 ${_LIMIT} 字）` : raw;
      return {
        success: true,
        data: {
          text,
          ...(visualPages ? { visualPages } : {}),
          charCount: text.length,
          pageCount: result?.pages?.length || result?.total || 0,
          filename: String(filename || 'PDF 文件'),
        },
      };
    } catch (error) {
      console.error('[system:readPdfContent]', error);
      return { success: false, error: `PDF 解析失败：${error.message}` };
    } finally {
      if (parser && typeof parser.destroy === 'function') {
        try { await parser.destroy(); } catch (_) { /* ignore */ }
      }
    }
  });

  // ── v4.3.0 D6.4（2026-05-18）：图片 OCR（复用多模态文本 endpoint，无需新模型）─
  //   走 ARK chatVision（doubao-seed-2.0-pro 多模态 ep-m-...）
  //   prompt：「逐字提取所有文字，保留段落/列表结构，纯文本输出」
  ipcMain.handle('v2:readImageOcr', async (event, { base64, filename, notebookId, mode } = {}) => {
    try {
      if (!base64) return { success: false, error: '图片内容为空' };
      const { db } = getDeps();
      const { resolveProviderConfig, createAiClientByConfig } = require('../api/provider-config');
      if (mode === 'conversation') {
        const data = await require('../services/conversation-screenshot.service')
          .recognize(db, notebookId, base64, resolveProviderConfig, createAiClientByConfig);
        return { success: true, data };
      }
      const config = await resolveProviderConfig({ payload: {}, db });
      if (!config?.apiKey || !config?.endpointId) {
        return { success: false, error: 'API Key 或文本类 Endpoint 未配置（设置 → API 配置）' };
      }
      const aiClient = createAiClientByConfig(config);
      if (typeof aiClient.chatVision !== 'function') {
        return { success: false, error: 'AI 客户端不支持 chatVision（请检查 provider 类型）' };
      }
      // 从 filename 推断图片格式
      const lower = String(filename || '').toLowerCase();
      const fmt = lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'jpeg'
                : lower.endsWith('.webp') ? 'webp'
                : lower.endsWith('.bmp') ? 'bmp'
                : 'png';

      const systemPrompt = '你是一个专业的 OCR 引擎。任务：逐字提取图片中所有可见文字，保留原始段落、列表、表格结构。纯文本输出，不要解释、不要总结、不要 markdown 包装。';
      const userPrompt = '请提取这张图片中的所有文字内容。';

      const rawText = await aiClient.chatVision({
        systemPrompt,
        userPrompt,
        imageData: base64,
        imageFormat: fmt,
        temperature: 0.1,
        maxTokens: 4000,
      });
      const text = String(rawText || '').trim();
      if (text.length < 5) {
        return { success: false, error: 'AI 未能从图片中识别出文字（图片可能模糊或无文字）' };
      }
      const finalText = text.length > 8000 ? text.slice(0, 8000) + '\n…（已截断 8000 字）' : text;
      const { sha256 } = require('../services/office-extraction-evidence');
      return {
        success: true,
        data: {
          text: finalText,
          charCount: finalText.length,
          filename: String(filename || '图片'),
          ocrEndpoint: config.endpointId,
          extractionEvidence: {
            schemaVersion: 1, format: 'image', sourceSha256: sha256(Buffer.from(base64, 'base64')),
            paragraphs: [{ locator: 'image:1/ocr:1', text: finalText, origin: 'ocr-model', textSha256: sha256(finalText), reviewed: false }],
            coverage: { nativeText: 'not-applicable', imageUnderstanding: 'ocr-unreviewed', truncated: text.length > 8000 },
          },
        },
      };
    } catch (error) {
      console.error('[v2:readImageOcr]', error);
      return { success: false, error: `图片 OCR 失败：${error.message}` };
    }
  });

  // 用系统文件管理器打开笔记本工作区目录
  ipcMain.handle('workspace:openNotebookRoot', async (event, notebookId) => {
    const { db, ensureNotebookWorkspaceState } = getDeps();
    try {
      if (!db) throw new Error('Database not initialized');
      const notebook = await ensureNotebookWorkspaceState(await db.getNotebookById(Number(notebookId)));
      if (!notebook?.workspacePath) {
        return { success: false, error: 'Notebook workspace not found' };
      }
      const result = await shell.openPath(notebook.workspacePath);
      if (result) return { success: false, error: result };
      return { success: true, data: { rootPath: notebook.workspacePath } };
    } catch (error) {
      return { success: false, error: error.message };
    }
  });
}

module.exports = { register };
