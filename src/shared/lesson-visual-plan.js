'use strict';

const visual = require('./ppt-visual-review');

const POLICY = 'lesson-visual-plan-v1';
const text = value => Array.isArray(value) ? value.map(text).join('；') : String(value ?? '').trim();
const norm = value => text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const meaningful = value => norm(value).length >= 4;
const sorted = numbers => [...new Set((Array.isArray(numbers) ? numbers : []).map(Number).filter(n => Number.isInteger(n) && n > 0))].sort((a,b) => a-b);

// A synchronously computed version token for the browser and the server. Authority to store a
// decision remains with the authenticated server, which computes its own plan from current data.
function versionToken(parts) {
  const value = JSON.stringify(parts);
  let a = 2166136261, b = 5381;
  for (let i=0; i<value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return [POLICY, value.length, (a>>>0).toString(36), (b>>>0).toString(36)].join('.');
}

function sourcesOf(review, plan) {
  const rows = [];
  function add(raw, fromPlan) {
    if (!raw || typeof raw !== 'object') return;
    rows.push({
      term: text(raw.term), sourceId: text(fromPlan ? raw.id : raw.sourceId),
      sourceName: text(fromPlan ? raw.name : raw.sourceName), evidence: text(fromPlan ? raw.excerpt : raw.evidence),
      locator: text(raw.locator), kind: text(raw.kind), grounding: text(raw.grounding),
      purpose: text(raw.purpose), lessonNumbers: sorted(raw.lessonNumbers),
    });
  }
  for (const s of Array.isArray(review.sources) ? review.sources : []) add(s, false);
  for (const s of Array.isArray(plan.evidence) ? plan.evidence : []) add(s, true);
  const unique = new Map(rows.map(row => [JSON.stringify(row), row]));
  return [...unique.entries()].sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([,row]) => row);
}

// Ignore common styling instructions. A shared colour, lens instruction or anchor term alone
// doesn't imply that two lessons teach through the same scene.
const STYLE = /(?:16\s*[:：]\s*9|无(?:任何)?(?:文字|水印)|画面(?:简洁|干净)|浅景深|自然光|柔和光线|扁平插画|写实摄影|高清画质|统一配色|电影感|高清渲染|高分辨率)/gi;
function motif(scene) {
  const key = norm(text(scene).replace(STYLE,''));
  const grams = new Set();
  for (let i=0;i+2<key.length;i++) grams.add(key.slice(i,i+3));
  return { key, grams };
}

function similarity(a,b) {
  if (a.motif.key.length < 4 || b.motif.key.length < 4) return null;
  if (a.motif.key === b.motif.key) return '画面描述相同';
  if (Math.min(a.motif.grams.size,b.motif.grams.size) < 6) return null;
  const commonAnchors = a.anchors.filter(t => t && b.anchors.includes(t));
  let common = 0;
  for (const gram of a.motif.grams) if (b.motif.grams.has(gram)) common++;
  const overlap = 2*common/(a.motif.grams.size+b.motif.grams.size);
  if (overlap >= 0.6) return '主要画面描述相近';
  if (overlap >= 0.42 && commonAnchors.length >= 2) return '画面相近，且共同使用' + commonAnchors.slice(0,3).join('、');
  return null;
}

function describe(page, lessonNumber, index) {
  const review = page.visualReview || {}, plan = review.teachingPlan || {};
  const sources = sourcesOf(review, plan);
  const scene = text(page.imagePrompt);
  const rawNumber = Number(page.pageNumber);
  const pageNumber = Number.isSafeInteger(rawNumber) && rawNumber > 0 ? rawNumber : index + 1;
  return { page, review, plan, lessonNumber, pageNumber, id: page.id ?? page.pageId ?? (lessonNumber+':'+pageNumber),
    title: text(page.title), content: visual.pageContent(page), scene, route: visual.routePage(page),
    teachingPurpose: text(review.teachingUse) || text(plan.reason),
    sources, anchors: [...new Set(sources.map(s => norm(s.term)).filter(Boolean))], motif: motif(scene) };
}

const RISK = /带电|高压电|裸露导线|触电|接线端子|防护罩|护目镜|个体防护|危险区域|安全隔离|急停|上锁挂牌|危化品|化学反应|滴定|注射|药物剂量|手术|急救|无菌操作|机械加工|旋转刀具|焊接|吊装|高处作业|消防疏散|无防护|电气检修|操作机床|工业机器人操作/;
const PRECISION = /(?:准确|逐字|精确|清晰可读|原样)(?:显示|还原|标注|绘制|复现|呈现)?.{0,8}(?:公式|刻度|数值|代码|标签|接线图)|(?:公式|刻度|接线图).{0,8}(?:必须准确|精确标注|逐字可读)/;
const ASSUMPTION = /教学(?:假设|类比|联想|示意)|假设(?:情境|场景|案例)|非(?:现场实证|实拍|实际设备)/;
function sharesSubject(left,right) {
  const clean = v => norm(text(v).replace(/教学|学生|教师|老师|课堂|画面|帮助|展示|本页|本节|理解|学习|说明|课程/g,' '));
  const a = clean(left), b = clean(right);
  for (let i=0;i+2<=a.length;i++) if (b.includes(a.slice(i,i+2))) return true;
  return false;
}

function evaluate(row, matches) {
  const issues = [];
  const add = (code,level,message) => issues.push({code,level,message});
  if (row.route === 'none') return issues;
  if (row.route === 'pending') add('scene-pending','fix','本页还没有可提交的画面方案，补充方案或选择不配图。');
  if (row.plan.route === 'diagram' && row.route !== 'diagram') add('diagram-data','fix','方案指定结构图，但本页尚无可渲染的结构数据。');
  if (row.route === 'ai' && !meaningful(row.scene)) add('missing-scene','fix','画面描述不足，请写清楚本页要展示的对象或动作。');
  if (!meaningful(row.teachingPurpose) || /^(?:辅助教学|帮助理解|辅助理解|教学需要|展示本页内容|配合教学)[。！]?$/.test(row.teachingPurpose)) {
    add('missing-purpose','fix','请说明画面的对象、关系或动作具体帮助学生掌握什么。');
  }
  if (row.route === 'ai') {
    const contentKey = norm(row.content);
    if (!row.title && !contentKey) add('missing-page-content','fix','缺少页面教学内容，请先补齐本页要讲的知识点。');
    const copiedTail = contentKey.length >= 12 && row.motif.key.endsWith(contentKey);
    const prefix = copiedTail ? row.motif.key.slice(0,-contentKey.length) : '';
    if (copiedTail && (!prefix || prefix === norm(row.title) ||
        (text(row.scene).includes('：') && norm(row.title) && prefix.endsWith(norm(row.title)) && prefix.length <= norm(row.title).length + 50))) {
      add('restated-content','fix','画面描述仍在复述页面要点，请写出可观察的对象、动作或关系。');
    }
    const complete = row.sources.filter(s => s.sourceId && s.evidence && !['style','imageStyle'].includes(s.kind));
    const hypothesized = ASSUMPTION.test(row.teachingPurpose + ' ' + row.scene);
    if (!complete.length && !hypothesized) add('missing-source','fix','缺少来源记录与原文摘录；如为教学假设，请写清对应关系与局限。');
    if (row.sources.some(s => !s.sourceId || !s.evidence)) add('incomplete-source','fix','有取材记录缺来源标识或原文摘录，请补齐或移除该记录。');
    if (hypothesized || row.sources.some(s => s.grounding === 'association')) add('teaching-association','review','这幅图使用教学联想，请核对映射关系和局限。');
    if (meaningful(row.teachingPurpose) && meaningful(row.scene) && complete.length && !hypothesized) {
      const target = row.title + ' ' + row.content;
      const usesDepictedAnchor = complete.some(s => norm(s.term).length >= 2 && norm(row.scene).includes(norm(s.term)));
      const goalLink = sharesSubject(row.teachingPurpose,target);
      const sceneLink = usesDepictedAnchor || sharesSubject(row.scene,row.teachingPurpose) || sharesSubject(row.scene,target);
      if (!goalLink || !sceneLink) add('teaching-link','review','画面对象、用途说明和本页知识点之间缺少可识别的对应，请核实它帮助学生理解什么。');
    }
    if (row.sources.some(s => s.lessonNumbers.length && !s.lessonNumbers.includes(row.lessonNumber))) add('foreign-lesson-source','review','有来源限定在其他课次，请说明为何适用于本页。');
    if (row.sources.some(s => s.term && !s.lessonNumbers.length) &&
        !complete.some(s => s.lessonNumbers.includes(row.lessonNumber) || (s.kind === 'design' && s.locator))) {
      add('unscoped-anchor','review','所用锚点未限定课次，请核对本页适用性。');
    }
    if (PRECISION.test(row.scene)) add('exact-labels','fix','精确标注请放进文字层或结构图，先修订文生图描述。');
  }
  if (RISK.test([row.title,row.content,row.scene,row.teachingPurpose].join(' '))) {
    add('professional-review','review','涉及专业操作、设备或安全条件，请由老师对照适用资料核实。');
  }
  if (row.plan.needsTeacher && !issues.some(i=>i.level === 'review' || i.level === 'fix')) add('planner-review','review','本页策划标明需要老师单独核对。');
  if (row.plan.route === 'none') add('proposed-omit','review','策划建议本页不配图，请老师选择是否采纳。');
  if (matches.length) add('scene-repeat','review','画面方案与其他页相近，明确教学复用理由或重新安排画面。');
  return issues;
}

const validReason = reason => typeof reason === 'string' && reason.trim().length <= 500 &&
  meaningful(reason) && !/^(?:已(?:经)?(?:核对|确认)|同意|通过|合理|没有问题|不配图)[。！]?$/.test(reason.trim());

function makePlanDecision(row, action, reason) {
  if (!row || !row.snapshot || !row.allowedActions?.includes(action)) throw Error('当前页不能采用这项处理，请先修订所列问题。');
  if (!validReason(reason)) throw Error('请填写具体的教学理由或核对说明（最多 500 字）。');
  return { version: 1, pageNumber: row.pageNumber, snapshot: action === 'omit' ? row.omitSnapshot : row.snapshot, action, reason: reason.trim() };
}

const rowKey = row => JSON.stringify([row.lessonNumber,String(row.id)]);
function matchesOf(row, pool) {
  if (row.route !== 'ai' || !row.scene) return [];
  const matches = [];
  for (const ref of pool) {
    if (row === ref) continue;
    const reason = similarity(row,ref);
    if (reason) matches.push({lessonNumber:ref.lessonNumber,pageNumber:ref.pageNumber,title:ref.title,reason,
      scope:ref.lessonNumber === row.lessonNumber ? 'within-lesson' : 'cross-lesson',
      comparedVersion:versionToken([ref.lessonNumber,ref.pageNumber,ref.title,ref.content,ref.scene,ref.teachingPurpose,ref.sources,
        text(ref.plan.sourceFingerprint),text(ref.plan.planFingerprint)])});
  }
  return matches.sort((a,b)=>a.lessonNumber-b.lessonNumber || a.pageNumber-b.pageNumber);
}
function snapshotOf(row, issues, matches, worldFingerprint, themeFingerprint) {
  return versionToken([row.lessonNumber,row.id,row.pageNumber,visual.snapshot(row.page),row.route,row.teachingPurpose,row.sources,
    text(worldFingerprint || row.review.worldFingerprint),text(themeFingerprint || row.page.referenceReceipt?.themeFingerprint),
    text(row.plan.sourceFingerprint),text(row.plan.planFingerprint),text(row.plan.route),Boolean(row.plan.needsTeacher),
    issues.map(i=>i.code),matches.map(m=>m.comparedVersion)]);
}
function validFor(row, stored, snapshot) {
  return stored?.version === 1 && Number(stored.pageNumber) === row.pageNumber && stored.snapshot === snapshot && validReason(stored.reason);
}

function buildLessonVisualPlan({lessonNumber,pages = [],referenceLessons = [],worldFingerprint = '',themeFingerprint = '',decisions} = {}) {
  const ln = Number(lessonNumber);
  if (!Number.isInteger(ln) || ln < 1) throw Error('课程视觉方案需要明确课次');
  const local = pages.map((p,i)=>describe(p,ln,i));
  const seen = new Set(local.map(rowKey));
  const other = [];
  for (const lesson of referenceLessons) {
    const number = Number(lesson.lessonNumber);
    if (!Number.isInteger(number) || number < 1 || !Array.isArray(lesson.pages)) continue;
    lesson.pages.forEach((p,i) => {
      const row = describe(p,number,i), key = rowKey(row);
      if (!seen.has(key)) { seen.add(key); other.push(row); }
    });
  }
  const pool = [...local,...other].filter(r=>r.route === 'ai' && r.scene);
  const storedFor = row => {
    const candidate = row.lessonNumber !== ln ? undefined : Array.isArray(decisions) ?
      decisions.find(d=>Number(d?.pageNumber)===row.pageNumber) : decisions?.[row.pageNumber];
    return candidate === undefined ? row.review.lessonDecision : candidate;
  };
  const matchCache = new Map();
  const allMatches = row => {
    if (!matchCache.has(row)) matchCache.set(row,matchesOf(row,pool));
    return matchCache.get(row);
  };
  // Omission is bound to actual content/evidence and the original matching scenes. Independent
  // of other teachers' omit toggles, so omitting two similar pages cannot invalidate both decisions.
  const omittedKeys = new Set();
  for (const ref of pool) {
    const stored = storedFor(ref);
    if (stored?.action !== 'omit') continue;
    const all = allMatches(ref);
    if (validFor(ref,stored,snapshotOf(ref,evaluate(ref,all),all,worldFingerprint,themeFingerprint))) omittedKeys.add(rowKey(ref));
  }
  const omittedMatches = new Set(pool.filter(p=>omittedKeys.has(rowKey(p))).map(p=>JSON.stringify([p.lessonNumber,p.pageNumber])));
  const rows = local.map(row=>{
    const all = allMatches(row);
    const matches = all.filter(m=>!omittedMatches.has(JSON.stringify([m.lessonNumber,m.pageNumber])));
    const issues = evaluate(row,matches);
    const snapshot = snapshotOf(row,issues,matches,worldFingerprint,themeFingerprint);
    const omitSnapshot = matches.length === all.length ? snapshot : snapshotOf(row,evaluate(row,all),all,worldFingerprint,themeFingerprint);
    const hasFix = issues.some(i=>i.level === 'fix');
    const allowedActions = row.route === 'none' ? [] : ['omit'];
    if (!hasFix && row.route !== 'none') allowedActions.push(matches.length ? 'reuse' : 'accept');
    const stored = storedFor(row), decisionSnapshot = stored?.action === 'omit' ? omitSnapshot : snapshot;
    const valid = validFor(row,stored,decisionSnapshot) && allowedActions.includes(stored.action);
    const decision = valid ? {version:1,pageNumber:row.pageNumber,snapshot:decisionSnapshot,action:stored.action,reason:stored.reason.trim()} : null;
    const stale = Boolean(stored && !valid);
    const omitted = row.route === 'none' || decision?.action === 'omit';
    const blocked = !omitted && !decision && (issues.length > 0 || stale);
    return { id:row.id, pageNumber:row.pageNumber,title:row.title,route:omitted ? 'none' : row.route,
      teachingPurpose:row.teachingPurpose,scene:row.scene,sources:row.sources,issues,matches,snapshot,omitSnapshot,allowedActions,decision,stale,blocked,
      bulkEligible:!omitted && !blocked,actionable:blocked,
      status:omitted ? 'omit' : blocked ? 'needs-review' : decision?.action==='reuse' ? 'intentional-reuse' : decision ? 'excepted' : 'ready' };
  });
  const counts={ai:0,diagram:0,none:0,pending:0,bulkEligible:0,needsReview:0,stale:0,intentionalReuse:0};
  for (const row of rows) {
    counts[row.route]++;
    if(row.bulkEligible) counts.bulkEligible++;
    if(row.blocked) counts.needsReview++;
    if(row.stale) counts.stale++;
    if(row.status==='intentional-reuse') counts.intentionalReuse++;
  }
  return {version:1,lessonNumber:ln,rows,counts};
}

function ensurePlanPageAllowed(row) {
  if (!row || row.blocked || !['ai','diagram','none'].includes(row.route)) {
    const page = row?.pageNumber ? '第' + row.pageNumber + '页' : '本页';
    const reason = row?.stale ? '上次决定对应的方案已变化。' : row?.issues?.[0]?.message || '';
    throw Error(page + '有待处理事项。' + reason + '请修改并确认，或选择不配图。');
  }
  return row.route;
}

module.exports={buildLessonVisualPlan,makePlanDecision,ensurePlanPageAllowed};
