-- Course-local immutable source versions. No cross-account deduplication.
CREATE TABLE IF NOT EXISTS course_basis_blobs (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  hash text NOT NULL,
  doc jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, hash),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks(tenant, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS course_basis_versions (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  revision integer NOT NULL,
  fingerprint text NOT NULL,
  manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, revision),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks(tenant, id) ON DELETE CASCADE
);
