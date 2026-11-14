-- Reviewed rule bindings: immutable receipt, removed with the owning course.
CREATE TABLE IF NOT EXISTS norm_pack_adoptions (
  tenant TEXT NOT NULL,
  notebook_id BIGINT NOT NULL,
  receipt TEXT NOT NULL,
  doc JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, receipt),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks(tenant, id) ON DELETE CASCADE
);
