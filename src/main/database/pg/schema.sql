-- ═══════════════════════════════════════════════════════════════════════════
-- 驭课 Postgres 数据层 · 第一批 schema（2026-09-07）
--   设计：一张表对应 db-simple JSON 里的一个集合，"索引列 + doc jsonb"。
--   - 每张表都带 tenant（多租户：邀请码用户 / _system）
--   - seq bigserial = 插入顺序（复刻 JSON 数组的位置语义：稳定排序的平局顺序、
--     环形上限"滚掉最旧"、agent_memories 的 shift）
--   - 本批不加业务字段唯一约束 / 外键（存量数据含 INV5 软重复），只有主键与索引
--   - 全部 IF NOT EXISTS：幂等，可每次启动重跑
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS notebooks (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  doc         jsonb   NOT NULL,
  updated_at  text,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);

CREATE TABLE IF NOT EXISTS frameworks (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  notebook_id bigint,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS frameworks_tenant_nb ON frameworks (tenant, notebook_id);

CREATE TABLE IF NOT EXISTS modules (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  notebook_id bigint,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS modules_tenant_nb ON modules (tenant, notebook_id);

CREATE TABLE IF NOT EXISTS artifacts (
  tenant        text    NOT NULL,
  id            bigint  NOT NULL,
  notebook_id   bigint,
  type          text,
  stage         text,
  status        text,
  lesson_number int,
  confirmed     boolean,
  doc           jsonb   NOT NULL,
  updated_at    text,
  seq           bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS artifacts_tenant_nb ON artifacts (tenant, notebook_id);
CREATE INDEX IF NOT EXISTS artifacts_tenant_nb_type_stage ON artifacts (tenant, notebook_id, type, stage);

CREATE TABLE IF NOT EXISTS operations (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  notebook_id bigint,
  doc         jsonb   NOT NULL,
  created_at  text,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS operations_tenant_nb ON operations (tenant, notebook_id);
CREATE INDEX IF NOT EXISTS operations_tenant_seq ON operations (tenant, seq);

CREATE TABLE IF NOT EXISTS backend_events (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  notebook_id bigint,
  doc         jsonb   NOT NULL,
  created_at  text,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS backend_events_tenant_nb ON backend_events (tenant, notebook_id);
CREATE INDEX IF NOT EXISTS backend_events_tenant_seq ON backend_events (tenant, seq);

CREATE TABLE IF NOT EXISTS workflow_states (
  tenant      text    NOT NULL,
  notebook_id bigint  NOT NULL,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, notebook_id)
);

CREATE TABLE IF NOT EXISTS resources (
  tenant       text    NOT NULL,
  id           bigint  NOT NULL,
  notebook_id  bigint,
  storage_path text,
  doc          jsonb   NOT NULL,
  seq          bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS resources_tenant_nb ON resources (tenant, notebook_id);
CREATE INDEX IF NOT EXISTS resources_tenant_storage ON resources (tenant, storage_path);

-- settings.value 存原始 JS 值（字符串/数字/对象）的 jsonb 形式
CREATE TABLE IF NOT EXISTS settings (
  tenant text  NOT NULL,
  key    text  NOT NULL,
  value  jsonb,
  PRIMARY KEY (tenant, key)
);

CREATE TABLE IF NOT EXISTS agent_memories (
  tenant      text    NOT NULL,
  id          bigint  NOT NULL,
  notebook_id bigint,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, id)
);
CREATE INDEX IF NOT EXISTS agent_memories_tenant_seq ON agent_memories (tenant, seq);

CREATE TABLE IF NOT EXISTS agent_pause_states (
  tenant      text    NOT NULL,
  notebook_id bigint  NOT NULL,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, notebook_id)
);

-- entry.id 可能是字符串或数字：索引列存 text，读回时以 doc 为准
CREATE TABLE IF NOT EXISTS generation_audit (
  tenant      text    NOT NULL,
  id          text,
  notebook_id bigint,
  created_at  text,
  doc         jsonb   NOT NULL,
  seq         bigserial
);
CREATE INDEX IF NOT EXISTS generation_audit_tenant_nb ON generation_audit (tenant, notebook_id);

CREATE TABLE IF NOT EXISTS sessions (
  tenant      text    NOT NULL,
  notebook_id bigint  NOT NULL,
  doc         jsonb   NOT NULL,
  seq         bigserial,
  PRIMARY KEY (tenant, notebook_id)
);

-- services/school-preset.service 用的 schoolPresets 集合
CREATE TABLE IF NOT EXISTS school_presets (
  tenant text  NOT NULL,
  id     text,
  doc    jsonb NOT NULL,
  seq    bigserial
);
CREATE INDEX IF NOT EXISTS school_presets_tenant_seq ON school_presets (tenant, seq);

-- db-simple JSON 里的 ad-hoc globalState（_recoverable 等）
CREATE TABLE IF NOT EXISTS global_state (
  tenant text  NOT NULL,
  key    text  NOT NULL,
  value  jsonb,
  PRIMARY KEY (tenant, key)
);
