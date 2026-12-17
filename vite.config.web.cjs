/**
 * vite.config.web.cjs — 驭课 Web 版前端构建（Phase-11 W0，2026-08-23）
 *   与原桌面版同一份 React 源码；区别只有两点（2026-09-29 桌面版删除后，本文件是唯一的前端构建配置）：
 *   ① base=/yuke/（挂在 Caddy 子路径下）② index.html 前置注入 /yuke/api-bridge.js（在浏览器里定义 window.electronAPI）
 *   用法：npx vite build --config vite.config.web.cjs   → dist/web/
 */
const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');
const pkg = require('./package.json');
const BASE = process.env.YUKE_BASE || '/yuke';

module.exports = defineConfig({
  plugins: [
    react(),
    {
      name: 'yuke-web-bridge',
      transformIndexHtml(html) {
        const assistant = process.env.YUKE_MOMA_ASSISTANT === '1'
          ? '<script defer src="/moma-assistant/widget.js"></script>' : '';
        html = html.replace('</head>', assistant + '</head>');
        return html.replace('<script type="module"', `<script src="${BASE}/api-bridge.js"></script>\n    <script type="module"`);
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_STAMP__: JSON.stringify(new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })),
    __YUKE_WEB__: 'true',
  },
  root: './src/renderer',
  base: BASE + '/',
  build: { outDir: '../../dist/web', emptyOutDir: true,
    commonjsOptions: { include: [/node_modules/, /image-reference\.js$/, /reference-theme\.js$/, /ppt-visual-review\.js$/, /lesson-visual-plan\.js$/, /teaching-preservation\.js$/, /teacher-turn-policy\.js$/, /teacher-edit-segment\.js$/, /teacher-edit-fields\.js$/, /blueprint-evidence\.js$/, /batch-lesson-context\.js$/, /image-order-policy\.js$/, /diagram-renderer\.service\.js$/, /teacher-slide-layout\.js$/, /slide-point-plan\.js$/, /slide-table\.js$/, /lecture-notes\.js$/] },
  },
});
