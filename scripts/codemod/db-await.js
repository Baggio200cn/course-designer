#!/usr/bin/env node
'use strict';
/**
 * db-await.js — 批 1 · 526 处同步 db 调用一次改异步（2026-09-07 A 路线）
 *
 * 做什么：
 *   1. 从 db-simple.js 的类声明扫出全部公共方法名（唯一真源，不手写）；
 *   2. 遍历 src/main、src/server（--include 可加 scripts/verify-*.js 等）的 AST：
 *      · 找到 `db.<方法>(...)`（receiver：db / database / this.db / xxx.db）没被 await 的，前面插 `await `；
 *        若该调用是成员链的 object（如 `db.listArtifacts(...).filter(...)`）则包成 `(await db.listArtifacts(...)).filter`；
 *      · 把最近的外层函数改成 async（不是 async 的话）；
 *      · 记录被改成 async 的函数名 → 下一轮把它们的调用点也 await 掉（沿调用链传播到不动点）：
 *          - 同文件顶层函数 / 类方法 / 对象方法名；
 *          - 经 require 解析到的模块导出；
 *          - 全库唯一且非泛名的顶层函数名（处理 getDeps() 解构、_internal 解构这类无法静态解析的传递）；
 *      · 脚本里的测试小框架 `test(name, fn) { fn() }`：传入的回调被 async 化后，框架里的 fn() 也 await、框架也 async；
 *      · 顶层（无外层函数）需要 await 的文件：整体包进 `(async () => { ... })()`（只对 --include 进来的脚本做）。
 *   3. 无法自动改的（db 调用在 map/filter/sort/forEach 等同步回调里、getter、构造器、生成器）
 *      标 MANUAL 打印出来，人工处理。
 *
 * 只做"插入文本"，不重排版——通过 Babel 的位置信息从后往前插字符串，diff 只有 await/async 两种词。
 *
 * 用法：
 *   node scripts/codemod/db-await.js            # 干跑，只打报告
 *   node scripts/codemod/db-await.js --write    # 真写文件
 *   node scripts/codemod/db-await.js --write --include "scripts/verify-*.js"
 */
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const t = require('@babel/types');

const ROOT = path.resolve(__dirname, '../..');
const INDEX_FILE = path.join(ROOT, 'src/main/index.js');
const WRITE = process.argv.includes('--write');
const extraIncludes = [];
for (let i = 0; i < process.argv.length; i++) if (process.argv[i] === '--include') extraIncludes.push(process.argv[i + 1]);

// ── 1. db 方法名：从 db-simple.js 类声明扫出（rule 5：描述代码的清单只许脚本生成）──
function scanDbMethods() {
  const src = fs.readFileSync(path.join(ROOT, 'src/main/database/db-simple.js'), 'utf8');
  const ast = parser.parse(src, { sourceType: 'script', plugins: [] });
  const names = new Set();
  traverse(ast, {
    ClassMethod(p) {
      const k = p.node.key;
      if (!t.isIdentifier(k)) return;
      const n = k.name;
      if (n === 'constructor' || n.startsWith('_') || n === 'close' || n === 'transaction') return;
      names.add(n);
    },
  });
  return names;
}
const DB_METHODS = scanDbMethods();

// ── 2. 文件集合 ──
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); }
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
function globSimple(pattern) {
  const abs = path.resolve(ROOT, pattern);
  const dir = path.dirname(abs); const base = path.basename(abs);
  if (!base.includes('*')) return fs.existsSync(abs) ? [abs] : [];
  const re = new RegExp('^' + base.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => re.test(f)).map((f) => path.join(dir, f)) : [];
}
const EXCLUDE = new Set([
  path.join(ROOT, 'src/main/database/db-simple.js'),
  path.join(ROOT, 'src/main/database/db-pg.js'),
  path.join(ROOT, 'src/main/v2/ontology.js'),
]);
let FILES = [...walk(path.join(ROOT, 'src/main')), ...walk(path.join(ROOT, 'src/server'))];
for (const inc of extraIncludes) FILES.push(...globSimple(inc));
FILES = [...new Set(FILES)].filter((f) => !EXCLUDE.has(f) && !f.includes(path.join('src', 'main', 'database', 'pg')));
const isScript = (abs) => !abs.startsWith(path.join(ROOT, 'src') + path.sep);

// ── 3. 解析 ──
const fileState = new Map();
function parseFile(abs) {
  const src = fs.readFileSync(abs, 'utf8');
  const ast = parser.parse(src, { sourceType: 'unambiguous', allowReturnOutsideFunction: true, errorRecovery: false, plugins: ['objectRestSpread', 'optionalChaining', 'nullishCoalescingOperator', 'classProperties'] });
  return { abs, src, ast, edits: [], asyncified: new Set(), memberAsync: new Set(), manual: new Set(), awaits: 0, imports: new Map(), asyncNodes: new Set(), awaitedNodes: new Set(), needsWrap: false, harnessTargets: new Map() };
}
for (const f of FILES) {
  try { fileState.set(f, parseFile(f)); } catch (e) { console.error('✗ 解析失败', path.relative(ROOT, f), e.message); process.exit(2); }
}

// require 的参数：字符串字面量，或 path.resolve/join(__dirname, '..', 'src', ...)（verify 脚本的惯用写法）
function requireSpec(arg) {
  if (t.isStringLiteral(arg)) return arg.value;
  if (t.isCallExpression(arg) && t.isMemberExpression(arg.callee) && t.isIdentifier(arg.callee.object, { name: 'path' }) && t.isIdentifier(arg.callee.property) && /^(resolve|join)$/.test(arg.callee.property.name)) {
    const parts = [];
    for (const x of arg.arguments) {
      if (t.isIdentifier(x, { name: '__dirname' })) parts.push('.');
      else if (t.isStringLiteral(x)) parts.push(x.value);
      else return null;
    }
    if (!parts.length || parts[0] !== '.') return null;
    return './' + parts.slice(1).join('/');
  }
  return null;
}
function resolveReq(fromAbs, spec) {
  if (!spec.startsWith('.')) return null;
  let p = path.resolve(path.dirname(fromAbs), spec);
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.js');
  else if (!p.endsWith('.js')) p = p + '.js';
  return fs.existsSync(p) ? p : null;
}
for (const st of fileState.values()) {
  traverse(st.ast, {
    VariableDeclarator(p) {
      const init = p.node.init;
      if (!init || !t.isCallExpression(init) || !t.isIdentifier(init.callee, { name: 'require' }) || !init.arguments.length) return;
      const spec = requireSpec(init.arguments[0]);
      if (!spec) return;
      const mod = resolveReq(st.abs, spec);
      if (!mod) return;
      if (t.isIdentifier(p.node.id)) st.imports.set(p.node.id.name, { mod, key: null });
      else if (t.isObjectPattern(p.node.id)) {
        for (const prop of p.node.id.properties) {
          if (t.isObjectProperty(prop) && t.isIdentifier(prop.key) && t.isIdentifier(prop.value)) st.imports.set(prop.value.name, { mod, key: prop.key.name });
        }
      }
    },
  });
}

const ARRAY_CB = new Set(['map', 'filter', 'sort', 'forEach', 'find', 'findIndex', 'some', 'every', 'reduce', 'flatMap', 'findLast']);
const GENERIC = new Set(['get', 'set', 'list', 'run', 'start', 'stop', 'init', 'save', 'load', 'update', 'create', 'delete', 'remove', 'close', 'open', 'send', 'emit', 'on', 'off', 'push', 'pop', 'add', 'has', 'clear', 'reset', 'apply', 'call', 'bind', 'then', 'catch', 'finally', 'toString', 'render', 'build', 'validate', 'normalize', 'resolve', 'reject', 'next', 'write', 'read', 'end', 'log', 'warn', 'error', 'info', 'main', 'fn', 'cb', 'callback', 'test', 'check', 'ok', 'assert', 'it', 'expect', 'tag', 'emit', 'step', 'say']);
const HARNESS_PARAMS = new Set(['fn', 'cb', 'callback', 'body', 'run', 'testFn']);

const GLOBAL_MEMBER_ASYNC = new Set();
const GLOBAL_TOPLEVEL_ASYNC = new Map(); // name → Set(files)

// ── 2b. 用上一次 --write 留下的清单做种子：已经写进源码的 async 函数要继续参与传播（否则第二次跑脚本时接不上链）──
function seedFromManifest() {
  const mp = path.join(ROOT, 'scripts/codemod/db-await.manifest.txt');
  if (!fs.existsSync(mp)) return 0;
  const byFile = new Map();
  for (const line of fs.readFileSync(mp, 'utf8').split('\n')) {
    const [rel, name] = line.split('\t'); if (!rel || !name) continue;
    const abs = path.join(ROOT, rel);
    if (!byFile.has(abs)) byFile.set(abs, new Set());
    byFile.get(abs).add(name);
  }
  let n = 0;
  for (const [abs, names] of byFile) {
    const st = fileState.get(abs); if (!st) continue;
    traverse(st.ast, {
      Function(p) {
        if (!p.node.async) return;
        const info = fnNameInfo(p);
        if (!info.name || !names.has(info.name)) return;
        st.asyncified.add(info.name); n += 1;
        if (info.kind === 'top') { if (!GLOBAL_TOPLEVEL_ASYNC.has(info.name)) GLOBAL_TOPLEVEL_ASYNC.set(info.name, new Set()); GLOBAL_TOPLEVEL_ASYNC.get(info.name).add(abs); }
        else { st.memberAsync.add(info.name); if (!GENERIC.has(info.name)) GLOBAL_MEMBER_ASYNC.add(info.name); }
      },
    });
  }
  return n;
}

function enclosingFunction(p) {
  let cur = p.parentPath;
  while (cur) { if (cur.isFunction()) return cur; cur = cur.parentPath; }
  return null;
}
function fnNameInfo(fnPath) {
  const n = fnPath.node; const par = fnPath.parentPath;
  if (t.isFunctionDeclaration(n) && n.id) return { kind: 'top', name: n.id.name };
  if (par.isVariableDeclarator() && t.isIdentifier(par.node.id)) return { kind: 'top', name: par.node.id.name };
  if (par.isObjectProperty() && t.isIdentifier(par.node.key) && par.node.value === n) return { kind: 'member', name: par.node.key.name };
  if (fnPath.isObjectMethod() && t.isIdentifier(n.key)) return { kind: 'member', name: n.key.name };
  if (fnPath.isClassMethod() && t.isIdentifier(n.key)) return { kind: 'member', name: n.key.name, classMethod: true };
  if (par.isAssignmentExpression() && par.node.right === n) {
    const L = par.node.left;
    if (t.isIdentifier(L)) return { kind: 'top', name: L.name };
    if (t.isMemberExpression(L) && t.isIdentifier(L.property)) return { kind: 'member', name: L.property.name };
  }
  return { kind: 'anon', name: null };
}
function loc(st, n) { return `${path.relative(ROOT, st.abs)}:${n.loc.start.line}`; }

function markAsync(st, fnPath, why) {
  const n = fnPath.node;
  if (n.async || st.asyncNodes.has(n)) return { kind: 'already' };
  if (fnPath.isClassMethod() && (n.kind === 'get' || n.kind === 'set' || n.kind === 'constructor')) { st.manual.add(`${loc(st, n)} ${n.kind} 不能 async（${why}）`); return null; }
  if (fnPath.isObjectMethod() && (n.kind === 'get' || n.kind === 'set')) { st.manual.add(`${loc(st, n)} ${n.kind} 不能 async（${why}）`); return null; }
  if (n.generator) { st.manual.add(`${loc(st, n)} 生成器函数不自动改（${why}）`); return null; }
  const par = fnPath.parentPath;
  if (par.isCallExpression() && par.node.callee !== n && t.isMemberExpression(par.node.callee) && t.isIdentifier(par.node.callee.property) && ARRAY_CB.has(par.node.callee.property.name) && par.node.arguments.includes(n)) {
    st.manual.add(`${loc(st, n)} db 调用在 .${par.node.callee.property.name}() 同步回调里，需改成 for..of（${why}）`); return null;
  }
  let pos;
  if (fnPath.isArrowFunctionExpression()) pos = n.start;
  else if (fnPath.isFunctionDeclaration() || fnPath.isFunctionExpression()) pos = n.start;
  else if (fnPath.isObjectMethod() || fnPath.isClassMethod()) {
    pos = n.key.start;
    if (n.static) { const m = st.src.slice(n.start, n.key.start); const i = m.indexOf('static'); pos = n.start + i + 'static'.length + 1; }
    if (n.computed) pos = st.src.lastIndexOf('[', n.key.start);
  }
  st.edits.push({ pos, text: 'async ' });
  st.asyncNodes.add(n);
  const info = fnNameInfo(fnPath);
  if (info.name) {
    if (info.kind === 'top') { st.asyncified.add(info.name); if (!GLOBAL_TOPLEVEL_ASYNC.has(info.name)) GLOBAL_TOPLEVEL_ASYNC.set(info.name, new Set()); GLOBAL_TOPLEVEL_ASYNC.get(info.name).add(st.abs); }
    else { st.memberAsync.add(info.name); if (!GENERIC.has(info.name)) GLOBAL_MEMBER_ASYNC.add(info.name); }
    st.asyncified.add(info.name);
  }
  // 测试小框架：这个回调是作为参数传给同文件顶层函数 X(name, fn) 的 → 记下 X 与参数位
  if (par.isCallExpression() && par.node.arguments.includes(n) && t.isIdentifier(par.node.callee)) {
    const X = par.node.callee.name; const idx = par.node.arguments.indexOf(n);
    const b = par.scope.getBinding(X);
    if (b && (b.path.isFunctionDeclaration() || (b.path.isVariableDeclarator() && b.path.node.init && t.isFunction(b.path.node.init)))) {
      const fnNode = b.path.isFunctionDeclaration() ? b.path.node : b.path.node.init;
      const param = fnNode.params[idx];
      if (t.isIdentifier(param) && HARNESS_PARAMS.has(param.name)) st.harnessTargets.set(fnNode, param.name);
    }
  }
  return info;
}

function insertAwait(st, callPath) {
  const n = callPath.node;
  if (st.awaitedNodes.has(n)) return false;
  const par = callPath.parentPath;
  if (par.isAwaitExpression()) return false;
  const needParen = (par.isMemberExpression() || par.isOptionalMemberExpression()) && par.node.object === n;
  if (needParen) { st.edits.push({ pos: n.start, text: '(await ' }); st.edits.push({ pos: n.end, text: ')' }); }
  else st.edits.push({ pos: n.start, text: 'await ' });
  st.awaitedNodes.add(n);
  st.awaits += 1;
  return true;
}
function isDbReceiver(obj) {
  if (t.isIdentifier(obj)) return obj.name === 'db' || obj.name === 'database';
  if (t.isMemberExpression(obj) && t.isIdentifier(obj.property, { name: 'db' })) return true;
  return false;
}
// 全库唯一顶层 async 函数名（非泛名）→ 允许跨文件按名匹配（getDeps()/_internal 解构这类静态解析不到的传递）
function uniqueAsyncOwner(name) {
  if (GENERIC.has(name) || name.length < 5) return null;
  const s = GLOBAL_TOPLEVEL_ASYNC.get(name);
  if (!s || s.size !== 1) return null;
  const f = [...s][0];
  return isScript(f) ? null : f;
}

function pass() {
  let added = 0;
  for (const st of fileState.values()) {
    const handle = (p, target) => {
      if (p.parentPath.isAwaitExpression() || st.awaitedNodes.has(p.node)) return;
      const fn = enclosingFunction(p);
      if (!fn) {
        // 顶层：main().catch(...) 这类放行；其余 await + 整文件包 IIFE（只对脚本）
        const par = p.parentPath;
        if ((par.isMemberExpression()) && par.node.object === p.node && t.isIdentifier(par.node.property) && /^(then|catch|finally)$/.test(par.node.property.name)) return;
        if (!isScript(st.abs)) { st.manual.add(`${loc(st, p.node)} 顶层/模块初始化里调用 ${target}`); return; }
        st.needsWrap = true;
        if (insertAwait(st, p)) added += 1;
        return;
      }
      if (fn.node.async || st.asyncNodes.has(fn.node)) { if (insertAwait(st, p)) added += 1; return; }
      const info = markAsync(st, fn, target);
      if (info === null) return;
      if (insertAwait(st, p)) added += 1;
    };
    // 2026-09-07 线上 401 根因：db?.getApiKey?.('ark_endpoint_text') 是 OptionalCallExpression，第一版只访 CallExpression → 10 处漏网，
    //   Promise 被当成 endpoint 字符串送去上游。可选链与普通调用同一套规则。
    const visit = (p) => {
        const callee = p.node.callee;
        let target = null;
        if ((t.isMemberExpression(callee) || t.isOptionalMemberExpression(callee)) && !callee.computed && t.isIdentifier(callee.property)) {
          const prop = callee.property.name;
          if (isDbReceiver(callee.object) && DB_METHODS.has(prop)) target = `db.${prop}`;
          else if (t.isIdentifier(callee.object) && st.imports.has(callee.object.name)) {
            const im = st.imports.get(callee.object.name); const ms = fileState.get(im.mod);
            if (ms && ms.asyncified.has(prop)) target = `${path.basename(im.mod)}.${prop}`;
          } else if (t.isThisExpression(callee.object)) {
            if (st.memberAsync.has(prop)) target = `this.${prop}`;
          } else if (GLOBAL_MEMBER_ASYNC.has(prop)) target = `*.${prop}`;
          else if (t.isIdentifier(callee.object) && !isDbReceiver(callee.object)) {
            const owner = uniqueAsyncOwner(prop);
            const b = p.scope.getBinding(callee.object.name);
            const boundToFn = b && (b.path.isFunctionDeclaration() || (b.path.isVariableDeclarator() && b.path.node.init && t.isFunction(b.path.node.init)));
            if (owner && owner !== st.abs && !boundToFn) target = `${path.basename(owner)}.${prop}`;
          }
          else if (t.isIdentifier(callee.object) && /^(deps|d)$/.test(callee.object.name) && GLOBAL_TOPLEVEL_ASYNC.has(prop) && GLOBAL_TOPLEVEL_ASYNC.get(prop).has(INDEX_FILE)) target = `deps.${prop}`;
        } else if (t.isIdentifier(callee)) {
          const name = callee.name;
          const b = p.scope.getBinding(name);
          const localFn = b && (b.path.isFunctionDeclaration() || b.kind === 'param' || (b.path.isVariableDeclarator() && b.path.node.init && t.isFunction(b.path.node.init)));
          if (st.asyncified.has(name) && (!b || localFn || b.path.isVariableDeclarator())) target = name;
          else if (st.imports.has(name)) { const im = st.imports.get(name); const ms = fileState.get(im.mod); if (ms && ms.asyncified.has(im.key || name)) target = `${path.basename(im.mod)}:${name}`; }
          else if (!localFn) { const owner = uniqueAsyncOwner(name); if (owner && owner !== st.abs) target = `${path.basename(owner)}:${name}`; }
          // 测试小框架里的 fn()
          if (!target && b && b.kind === 'param') {
            const fnPath = enclosingFunction(p);
            if (fnPath && st.harnessTargets.get(fnPath.node) === name) target = `harness:${name}()`;
          }
        }
        // 立即调用的函数表达式 (() => { db... })()：函数被 async 化后，调用本身也要 await
        if (!target && t.isFunction(callee) && st.asyncNodes.has(callee)) target = 'iife';   // 只认本次改成 async 的，原本就 async 的 IIFE 多是有意的后台任务
        if (!target) return;
        handle(p, target);
    };
    traverse(st.ast, { CallExpression: visit, OptionalCallExpression: visit });
  }
  return added;
}

console.log(`种子：清单里已 async 的函数 ${seedFromManifest()} 个`);
let round = 0; let total = 0;
for (;;) {
  round += 1;
  const n = pass();
  total += n;
  console.log(`轮 ${round}：新增 await ${n}`);
  if (n === 0 || round > 30) break;
}

// ── 报告 ──
let files = 0; let manualCount = 0; let wrapped = 0;
const asyncFns = [];
for (const st of fileState.values()) {
  if (!st.edits.length && !st.manual.size) continue;
  files += 1;
  const rel = path.relative(ROOT, st.abs);
  console.log(`\n${rel}: await +${st.awaits} · async 化 ${[...st.asyncNodes].length} 个函数${st.needsWrap ? ' · 顶层包 IIFE' : ''}${st.asyncified.size ? '：' + [...st.asyncified].join(', ') : ''}`);
  for (const m of st.manual) { console.log('  MANUAL ' + m); manualCount += 1; }
  for (const name of st.asyncified) asyncFns.push(`${rel}\t${name}`);
  if (st.needsWrap) wrapped += 1;
}
console.log(`\n═══ 合计：${files} 个文件 · ${total} 处 await · 包 IIFE ${wrapped} 个 · MANUAL ${manualCount} 处 ═══`);
console.log('db 方法集（来自 db-simple 类声明）：' + DB_METHODS.size + ' 个');

const manifestPath = path.join(ROOT, 'scripts/codemod/db-await.manifest.txt');
if (WRITE) {
  for (const st of fileState.values()) {
    if (!st.edits.length) continue;
    const edits = st.edits.slice().sort((a, b) => b.pos - a.pos);
    let out = st.src;
    for (const e of edits) out = out.slice(0, e.pos) + e.text + out.slice(e.pos);
    if (st.needsWrap) {
      // 包 IIFE：从第一条非 directive 语句起到文件尾
      const body = st.ast.program.body;
      const first = body.length ? body[0] : null;
      const startPos = first ? first.start : out.length;
      // startPos 是原文位置；edits 全在 startPos 之后才安全——顶层 await 的位置 ≥ first.start，async 标记也都在语句内
      const head = out.slice(0, startPos); const tail = out.slice(startPos);
      out = head + '(async () => {\n' + tail.replace(/\s*$/, '') + '\n})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });\n';
    }
    fs.writeFileSync(st.abs, out, 'utf8');
  }
  const prev = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, 'utf8').split('\n').filter(Boolean) : [];
  fs.writeFileSync(manifestPath, [...new Set([...prev, ...asyncFns])].sort().join('\n') + '\n', 'utf8');
  console.log(`已写入 ${files} 个文件；async 化函数清单 → ${path.relative(ROOT, manifestPath)}`);
} else {
  console.log('（干跑，未写文件；加 --write 才写）');
}
process.exit(manualCount ? 3 : 0);
