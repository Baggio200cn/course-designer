const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');
const pkg = require('./package.json');

module.exports = defineConfig({
  plugins: [react()],
  // 版本唯一来源 = package.json（发版只 bump package.json，界面/标题/开场屏自动跟随）
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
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
