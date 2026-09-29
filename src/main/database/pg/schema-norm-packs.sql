-- 学校规范包（2026-09-30 课程会话重构 C3 · 方案 §2.4）
--   平台级表（不带 tenant）：平台管理员经 /api/admin/norm-packs 新建；版本不可变——编辑 = 插入新版本，永不 UPDATE doc。
--   内置包（src/main/norm-packs/*.json）不入库；库内包 id 不许与内置包同名（新学校用新 id）。
--   读写只经 src/main/services/norm-pack-store.service.js（首次使用时幂等执行本文件）；课程只存引用 + 快照
--   （notebook.normPackRef / notebook.normPack），已绑课程的快照在老师点「升级」之前不随新版本变化。
--
--   为什么不放进 schema.sql：pglite 执行每条 DDL 都会调用 Date.now()，广纺织金样捕获器（scripts/e2e/capture-gz-golden.js）
--   用单调假钟，schema.sql 多一张表 → 其后所有时间戳整体偏移 → 金样里信息图链的 promptSha（对未规范化的原文求哈希）跟着变
--   （prompt 规范化后的全文逐字相同）。C3 实测坐实后改为按需建表，schema.sql 一字不动，金样不变。
CREATE TABLE IF NOT EXISTS norm_packs (
  id          text        NOT NULL,
  version     int         NOT NULL,
  doc         jsonb       NOT NULL,
  status      text        NOT NULL DEFAULT 'active',
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, version)
);
