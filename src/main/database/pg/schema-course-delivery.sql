-- Export receipts contain hashes and selected revisions, never exported files or secrets.
CREATE TABLE IF NOT EXISTS course_delivery_packages (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  id uuid NOT NULL,
  doc jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, id),
  FOREIGN KEY (tenant, notebook_id) REFERENCES notebooks(tenant, id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS course_delivery_events (
  tenant text NOT NULL,
  notebook_id bigint NOT NULL,
  package_id uuid NOT NULL,
  sequence integer NOT NULL,
  doc jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant, notebook_id, package_id, sequence),
  FOREIGN KEY (tenant, notebook_id, package_id) REFERENCES course_delivery_packages(tenant, notebook_id, id) ON DELETE CASCADE
);
