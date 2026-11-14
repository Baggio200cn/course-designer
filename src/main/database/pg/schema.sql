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

-- ═══════════════════════════════════════════════════════════════════════════
-- 批 2（2026-09-07）· 任务模型：老师按生成 → API 登记一张单立即回单号 → Worker 领单逐步做 →
--   进度/产物/错误写回这里 → 前端按单号看，刷新重登都能接着看 → Worker 崩了租约过期自动回队列。
-- ═══════════════════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS jobs (
  id               bigserial PRIMARY KEY,
  tenant           text        NOT NULL,
  channel          text        NOT NULL,         -- 就是 IPC 通道名：Worker 调同一批 handler，不复制逻辑
  payload          jsonb       NOT NULL,
  idempotency_key  text,                          -- 同租户同键的单在排队/在跑时不重复登记（老师点两次=一张单）
  status           text        NOT NULL DEFAULT 'queued',   -- queued | running | done | failed | cancelled
  attempt          int         NOT NULL DEFAULT 0,
  max_attempts     int         NOT NULL DEFAULT 3,
  not_before       timestamptz NOT NULL DEFAULT now(),      -- 失败重试的退避
  lease_until      timestamptz,                             -- 租约：过期即视为 Worker 已死，可被别人领走
  heartbeat_at     timestamptz,
  worker           text,
  scope            jsonb,                                   -- {notebookId, lessonNumber}：列表过滤 + 用量归因
  progress         jsonb,                                   -- {step, total, text}
  checkpoint       jsonb,                                   -- handler 自己记的断点（如已落库的产物 id），重试时带回
  result           jsonb,
  error            text,
  cancel_requested boolean     NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_claim ON jobs (status, not_before, created_at);
CREATE INDEX IF NOT EXISTS jobs_tenant_created ON jobs (tenant, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_updated ON jobs (updated_at);
CREATE UNIQUE INDEX IF NOT EXISTS jobs_idem_live ON jobs (tenant, idempotency_key) WHERE status IN ('queued', 'running') AND idempotency_key IS NOT NULL;

-- handler 在跑的过程中发的事件（原来经 webContents.send 直推 SSE）：Worker 写这里，API 进程转推给该租户的浏览器
CREATE TABLE IF NOT EXISTS job_events (
  seq        bigserial PRIMARY KEY,
  job_id     bigint      NOT NULL,
  tenant     text        NOT NULL,
  channel    text        NOT NULL,
  payload    jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS job_events_job ON job_events (job_id);

-- 2026-09-27 服务端托管化第三块：运行事件日志——一批生成（目标直达 / 按节批量 / 配图批量）的"经过"，按运行单号串起来，保留 90 天。
--   job_events 是给浏览器转推的临时通道（1 小时清）；这张表是给老师和维护工程师回看的（src/main/jobs/run-events.js）。
CREATE TABLE IF NOT EXISTS run_events (
  seq           bigserial PRIMARY KEY,
  run_id        bigint      NOT NULL,     -- 运行单 = 那张 jobs.id（目标直达 / 批量运行单）
  job_id        bigint,                   -- 实际写这条事件的单（运行单内同进程执行时等于 run_id）
  tenant        text        NOT NULL,
  notebook_id   bigint,
  lesson_number int,
  type          text        NOT NULL,     -- started / step / lesson.done / lesson.fail / finished …
  payload       jsonb,                    -- 摘要（>4000 字截断）
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS run_events_run ON run_events (run_id, seq);
CREATE INDEX IF NOT EXISTS run_events_created ON run_events (created_at);

-- 2026-09-08 素材段落向量（doubao-embedding-vision）：按租户、按段落文本 sha1 存一份，跨课自动去重
CREATE TABLE IF NOT EXISTS passage_vectors (
  tenant     text NOT NULL,
  hash       text NOT NULL,
  dims       int  NOT NULL,
  vec        jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, hash)
);

-- Worker 心跳：healthz 据此报"有没有活着的 Worker"
CREATE TABLE IF NOT EXISTS workers (
  name         text PRIMARY KEY,
  started_at   timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  info         jsonb
);

-- 2026-09-11 商用计量（src/server/credit.js）：学校额度池 + 按节 Credit。
--   余额 = 未过期的入账（年度额度 / 加油包 / 结转）− 本期已扣（charged）− 生成中占用（held，180 分钟内）
CREATE TABLE IF NOT EXISTS credit_schools (
  id            text PRIMARY KEY,
  name          text        NOT NULL,
  tier          text        NOT NULL,
  max_accounts  int,
  valid_from    timestamptz NOT NULL,
  valid_to      timestamptz NOT NULL,
  period_start  timestamptz NOT NULL,
  status        text        NOT NULL DEFAULT 'active',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- 流水：入账为正（grant 年度额度 / pack 加油包 / carry 结转 / pack_carry / adjust），扣减为负（stage 环节 / rebuild 清空重做 / image 配图超额）
CREATE TABLE IF NOT EXISTS credit_ledger (
  id          bigserial PRIMARY KEY,
  school_id   text        NOT NULL,
  tenant      text,
  notebook_id bigint,
  lesson      int,
  stage       text,
  kind        text        NOT NULL,
  credits     int         NOT NULL,
  status      text        NOT NULL DEFAULT 'charged',
  idem_key    text,
  note        text,
  expires_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_idem ON credit_ledger (idem_key);
CREATE INDEX IF NOT EXISTS credit_ledger_school ON credit_ledger (school_id, created_at);
-- 每节的配图计数与清空重做状态
CREATE TABLE IF NOT EXISTS credit_lesson_meter (
  tenant          text    NOT NULL,
  notebook_id     bigint  NOT NULL,
  lesson          int     NOT NULL,
  school_id       text,
  images          int     NOT NULL DEFAULT 0,
  rebuilds        int     NOT NULL DEFAULT 0,
  rebuild_pending boolean NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, lesson)
);

-- 2026-09-14 管理员账号控制台一期（src/server/access-log.js）：账号 × 码 × IP × 日期 一行，UPSERT 累计
CREATE TABLE IF NOT EXISTS access_events (
  tenant   text NOT NULL DEFAULT '',        -- 登录失败时为空串
  code     text NOT NULL DEFAULT '',        -- 用的哪个邀请码（一账号多码时区分）
  kind     text NOT NULL,                   -- login | login_failed | active
  ip       text NOT NULL,
  ua       text,
  day      date NOT NULL DEFAULT current_date,
  first_at timestamptz NOT NULL DEFAULT now(),
  last_at  timestamptz NOT NULL DEFAULT now(),
  hits     int  NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, tenant, code, ip, day)
);
CREATE INDEX IF NOT EXISTS access_events_tenant ON access_events (tenant, last_at DESC);
CREATE INDEX IF NOT EXISTS access_events_ip ON access_events (ip, last_at DESC);

-- 管理员查看留痕：谁、看了哪个账号、看了什么（保留 180 天）
CREATE TABLE IF NOT EXISTS admin_audit (
  id     bigserial PRIMARY KEY,
  admin  text NOT NULL,
  target text NOT NULL DEFAULT '',
  what   text NOT NULL,
  ip     text,
  at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_at ON admin_audit (at DESC);

-- 2026-09-29 课程会话重构 B1（一门课 = 一个托管会话，方案 .claude/candidates/2026-09-29-课程会话重构方案.md §2.1）
--   会话不拥有产物：产物仍在 artifacts；这里只记"这门课走到哪一步、在等谁"。状态机见 src/main/v2/course-flow-machine.js，
--   读写只经 src/main/jobs/flow-store.js（乐观锁 rev；每次写 rev+1）。JSON 账本 / 桌面版没有这张表 → 通道回 NO_SERVER_FLOW。
--   全部 IF NOT EXISTS：已上线库启动时 ensureSchema 自动补表 / 补列 / 补索引，不动存量数据。
CREATE TABLE IF NOT EXISTS course_flows (
  id               bigserial   PRIMARY KEY,
  tenant           text        NOT NULL,
  notebook_id      bigint      NOT NULL,
  status           text        NOT NULL,   -- intake|blueprint_pending|sample_running|sample_review|batch_running|acceptance|done|paused|failed|abandoned
  activity         jsonb,                  -- null = 等老师；{kind:'blueprint_gen'|'blueprint_revise'|'sample'|'batch'|'rework', stage?, jobId, since}
  required_action  jsonb,                  -- {kind:'intake_missing'|'submit_intake'|'confirm_blueprint'|'review_sample'|'accept'|'segment_failed'|…, items:[…]}
  sample_lesson    int,
  plan             jsonb,
  norm_pack        jsonb,
  cursor           jsonb,
  segments         jsonb,
  sample_snapshot  jsonb,
  outcome          jsonb,
  rework_counts    jsonb,
  resume_to        text,
  rev              int         NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz
);
-- 一课一个在跑会话（done / abandoned 之外同课只能有一行）
CREATE UNIQUE INDEX IF NOT EXISTS course_flows_live ON course_flows (tenant, notebook_id) WHERE status NOT IN ('done', 'abandoned');
CREATE INDEX IF NOT EXISTS course_flows_tenant_nb ON course_flows (tenant, notebook_id, id);
-- 运行事件按会话串起来（会话级事件 run_id = 0；段内事件 run_id = 段单号）
ALTER TABLE run_events ADD COLUMN IF NOT EXISTS flow_id bigint;
CREATE INDEX IF NOT EXISTS run_events_flow ON run_events (flow_id, seq);


CREATE TABLE IF NOT EXISTS course_archive_files (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  storage_path text NOT NULL,
  artifact_id bigint NOT NULL,
  first_stored_at timestamptz,
  PRIMARY KEY (tenant, notebook_id, storage_path),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks (tenant, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS course_retention_receipts (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  material_id text NOT NULL,
  expires_on date NOT NULL,
  reminder_days integer NOT NULL CHECK (reminder_days IN (1, 7, 14)),
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, material_id, expires_on, reminder_days),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks (tenant, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS course_archive_download_receipts (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  storage_path text NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, storage_path),
  FOREIGN KEY (tenant, notebook_id, storage_path)
    REFERENCES course_archive_files (tenant, notebook_id, storage_path) ON DELETE CASCADE
);
