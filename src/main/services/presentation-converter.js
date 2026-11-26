'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

function available() {
  return process.platform === 'linux' && ['/usr/bin/soffice', '/usr/bin/bwrap', '/usr/bin/prlimit'].every(f => fs.existsSync(f));
}

async function convertPresentation(buffer, from, to) {
  if (!['ppt', 'pptx'].includes(from) || !['pdf', 'ppt', 'pptx'].includes(to)) throw new Error('演示文件转换类型无效');
  if (!available()) throw new Error('服务器未配备隔离的 PowerPoint 转换器，请将文件另存为 PDF 或 PPTX。');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'yuke-slide-convert-'));
  const input = path.join(dir, 'deck.' + from);
  const output = path.join(dir, 'out');
  try {
    await fsp.writeFile(input, buffer);
    await fsp.mkdir(output);
    const args = ['--as=4294967296', '--cpu=100', '--fsize=209715200', '--', '/usr/bin/bwrap',
      '--unshare-all', '--die-with-parent', '--new-session', '--cap-drop', 'ALL', '--clearenv',
      '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib'];
    if (fs.existsSync('/lib64')) args.push('--ro-bind', '/lib64', '/lib64');
    for (const entry of ['/etc/ld.so.cache', '/etc/fonts', '/etc/libreoffice', '/var/cache/fontconfig']) {
      if (fs.existsSync(entry)) args.push('--ro-bind', entry, entry);
    }
    args.push('--tmpfs', '/tmp', '--proc', '/proc', '--dev', '/dev',
      '--ro-bind', input, '/input/deck.' + from, '--bind', output, '/out', '--chdir', '/tmp',
      '--setenv', 'HOME', '/tmp', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'LANG', 'C.UTF-8',
      '--setenv', 'SAL_USE_VCLPLUGIN', 'svp', '/usr/bin/soffice', '-env:UserInstallation=file:///tmp/profile',
      '--headless', '--norestore', '--nodefault', '--convert-to', to, '--outdir', '/out', '/input/deck.' + from);
    await run('/usr/bin/prlimit', args, { timeout: 110000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024 });
    const converted = path.join(output, 'deck.' + to);
    const stat = await fsp.lstat(converted);
    if (!stat.isFile() || !stat.size || stat.size > 200 * 1024 * 1024) throw new Error('输出无效');
    return await fsp.readFile(converted);
  } catch (error) {
    console.warn('[presentation-converter] conversion failed', error.code || error.signal || error.name);
    throw new Error('演示文件转换未完成。请检查源文件能否正常打开、是否有密码，或另存为 PDF 再上传。');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

async function readPresentationStyle(buffer, extension) {
  const pdf = await convertPresentation(buffer, extension, 'pdf');
  const { PDFParse } = require('pdf-parse');
  const { samplePdfPages } = require('./reference-pdf-visuals');
  const parser = new PDFParse({ data: pdf });
  try {
    const result = await parser.getText();
    const visualPages = await samplePdfPages(parser, result.total);
    if (visualPages.pages.length !== visualPages.sampledPages.length || !visualPages.pages.every(p => p.dataUrl)) {
      throw new Error('演示文件部分页面未能成像，请重试。');
    }
    return { text: result.text, slideCount: result.total, visualPages };
  } finally {
    await parser.destroy();
  }
}

module.exports = { available, convertPresentation, readPresentationStyle };
