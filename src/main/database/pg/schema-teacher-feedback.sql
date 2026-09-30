-- 老师反馈台账（2026-09-30 课程会话重构 D0 · 方案 §3「台账通道形状不变改读 PG」）
--   原来两本台账写在代码目录 .claude/autopilot/*.jsonl：不按租户隔离（两所学校同一个 notebookId 会互相"忽略"掉对方的质检问题），
--   部署时代码目录被替换还有丢数风险。现在：Postgres 为准、按租户隔离；JSONL 保留一版双写（report-dossier 的过程留痕计数仍读它）。
--   kind：reject（老师标不满意）| ignore（老师判定质检误报）| steer（课程会话一句话改）| sample_edit（样章通过时的理由）
--   读写只经 src/main/services/teacher-feedback-store.service.js（首次使用时幂等执行本文件）。
--
--   为什么不放进 schema.sql：同 schema-norm-packs.sql——按需建表，schema.sql 一字不动（广纺织金样捕获器的假钟不受新表影响）。
--   2026-09-30 D 前拍板①修正金样检测器后，新表进 schema.sql 也不会再让金样变化（D0 实测：代码不动、临时把本表 DDL 追加进 schema.sql
--   重捕获，4 例 × 20 链与金样逐字相等）；这里仍按需建表，只是沿用 C3 的做法、少动一处。
--   另一条 D0 实测：金样对"链上多一次查询"仍敏感（pglite 写文件取假钟时间 → 其后用例报告 spanMs 差 1ms），
--   所以只读的复核先看课程标记 notebook.hasTeacherFeedback，没记过反馈不查本表（见存取模块 mayHaveFeedback）。
CREATE TABLE IF NOT EXISTS teacher_feedback (
  id             bigserial   PRIMARY KEY,
  tenant         text        NOT NULL,
  notebook_id    bigint      NOT NULL,
  kind           text        NOT NULL,
  lesson_number  int,
  stage          text,
  artifact_id    bigint,
  reasons        jsonb,
  text           text,
  meta           jsonb,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teacher_feedback_nb ON teacher_feedback (tenant, notebook_id, kind, stage);
CREATE INDEX IF NOT EXISTS teacher_feedback_kind ON teacher_feedback (tenant, kind, id);
