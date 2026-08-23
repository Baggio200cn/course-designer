'use strict';
/**
 * write-safe.js — 导出落盘统一出口（2026-08-22）
 * 老师反馈：进度表 Word 正被 Word 打开时重新导出 → EBUSY 弹窗"覆盖原来目录下的文件失败"。
 * Windows 对正在打开的 docx/pptx/pdf 加独占锁，覆盖必败。正确行为不是报错，而是：
 *   自动改名另存为「原名（2）.ext」「原名（3）.ext」…，返回实际写入路径，并把原因留给上层提示。
 * 只接管"锁住/无权限"类错误（EBUSY/EPERM/EACCES/ETXTBSY）；磁盘满、目录不存在等仍照常抛出。
 */
const fs = require('fs');
const path = require('path');

const LOCK_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'ETXTBSY']);

// 最近的改名记录：实际路径 → { from, reason }；上层用 renameInfo(actualPath) 查
const renames = new Map();

function altName(outputPath, n) {
  const ext = path.extname(outputPath);
  const base = outputPath.slice(0, outputPath.length - ext.length);
  return `${base}（${n}）${ext}`;
}

function rawWrite(p, data, encoding) {
  if (encoding) fs.writeFileSync(p, data, encoding); else fs.writeFileSync(p, data);
}

/**
 * @returns {string} 实际写入的路径（等于 outputPath，或被锁时改名后的路径）
 */
function writeFileSafe(outputPath, data, encoding) {
  try {
    rawWrite(outputPath, data, encoding);
    renames.delete(String(outputPath));
    return outputPath;
  } catch (e) {
    if (!LOCK_CODES.has(e && e.code)) throw e;
    for (let n = 2; n <= 30; n += 1) {
      const alt = altName(outputPath, n);
      try {
        rawWrite(alt, data, encoding);
        const reason = `原文件正被其他程序（通常是 Word/PowerPoint/PDF 阅读器）打开，已另存为「${path.basename(alt)}」。关掉原文件后再导出即可覆盖。`;
        renames.set(String(alt), { from: outputPath, reason });
        writeFileSafe.lastRename = { from: outputPath, to: alt, reason, at: Date.now() };
        return alt;
      } catch (e2) {
        if (!LOCK_CODES.has(e2 && e2.code)) throw e2;
      }
    }
    throw new Error(`${e.message}（已尝试另存 29 次仍被锁，请关闭占用该文件的程序后重试）`);
  }
}

/**
 * 异步版：给 pptxgenjs.writeFile 这类"库自己写盘"的调用用。
 * writeFn(path) 被锁时换「（2）」「（3）」…重试；返回实际路径。
 */
async function withLockFallback(outputPath, writeFn) {
  try {
    await writeFn(outputPath);
    renames.delete(String(outputPath));
    return outputPath;
  } catch (e) {
    if (!LOCK_CODES.has(e && e.code)) throw e;
    for (let n = 2; n <= 30; n += 1) {
      const alt = altName(outputPath, n);
      try {
        await writeFn(alt);
        const reason = `原文件正被其他程序（通常是 Word/PowerPoint/PDF 阅读器）打开，已另存为「${path.basename(alt)}」。关掉原文件后再导出即可覆盖。`;
        renames.set(String(alt), { from: outputPath, reason });
        writeFileSafe.lastRename = { from: outputPath, to: alt, reason, at: Date.now() };
        return alt;
      } catch (e2) {
        if (!LOCK_CODES.has(e2 && e2.code)) throw e2;
      }
    }
    throw new Error(`${e.message}（已尝试另存 29 次仍被锁，请关闭占用该文件的程序后重试）`);
  }
}

/** 上层拿实际路径查：是否是改名另存的结果 → { from, reason } | null */
function renameInfo(actualPath) { return renames.get(String(actualPath)) || null; }

module.exports = { writeFileSafe, withLockFallback, renameInfo, LOCK_CODES };
