const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');
const pkg = require('./package.json');

module.exports = defineConfig({
  plugins: [react()],
  // 版本唯一来源 = package.json（发版只 bump package.json，界面/标题/开场屏自动跟随）
  // __BUILD_STAMP__（2026-08-06 新增）：界面上直接显示本次构建时间。
  // 教训：老师连续 3 轮反馈"还是没修好"，我无法判断他跑的是新代码还是旧安装包，
  // 白白烧掉 3 个来回。构建戳让"跑没跑到修复"这件事一眼可见，不用再猜。
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_STAMP__: JSON.stringify(
      new Date().toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }),
    ),
  },
  root: './src/renderer',
  base: './',
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true
  },
  server: {
    port: 5173
  }
});
