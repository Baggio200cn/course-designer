'use strict';

const fs = require('node:fs');
const path = require('node:path');

function devApiKey() {
  if (process.env.YUKE_TEST_PROVIDER === 'moma') {
    throw new Error('当前为 MoMA 开发任务，禁止读取火山开发凭据。');
  }
  const explicit = String(process.env.ARK_DEV_API_KEY || '').trim();
  if (explicit) return explicit;

  const file = path.join(__dirname, '..', '.claude', 'autopilot', 'dev-api-key.txt');
  let contents;
  try {
    contents = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const dedicated = contents?.split(/\r?\n/).map(line => line.trim())
    .find(line => line && !line.startsWith('#'));
  if (dedicated) return dedicated;
  throw new Error('未设置独立火山开发凭据，已停止。请配置 ARK_DEV_API_KEY 或本地开发凭据文件。');
}

module.exports = { devApiKey };
