'use strict';
module.exports = function requireArkDirectAuthorization(script) {
  if (process.env.YUKE_ALLOW_ARK_DIRECT !== '1' || process.env.YUKE_TEST_PROVIDER !== 'ark') {
    console.error(`[已阻止] ${script} 是历史火山直连测试。默认不读取凭据、不调用模型。请使用当前 MoMA 验收入口；确需单独测试火山时，必须同时显式设置 YUKE_TEST_PROVIDER=ark 和 YUKE_ALLOW_ARK_DIRECT=1。`);
    process.exit(2);
  }
  console.error(`[显式火山测试] ${script}：本进程允许向火山 API 发送付费请求；不会作为 MoMA 任务回退。`);
};
