-- School sharing is explicitly granted. Billing schools and course names confer no access.
CREATE TABLE IF NOT EXISTS teaching_organizations (
  id text PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS teaching_memberships (
  organization_id text NOT NULL REFERENCES teaching_organizations(id),
  tenant text NOT NULL,
  role text NOT NULL CHECK (role IN ('teacher','reviewer','admin')),
  active boolean NOT NULL DEFAULT true,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (organization_id, tenant)
);
CREATE TABLE IF NOT EXISTS school_asset_candidates (
  id text PRIMARY KEY,
  organization_id text NOT NULL REFERENCES teaching_organizations(id),
  author text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','approved','rejected','withdrawn')),
  revision integer NOT NULL DEFAULT 1,
  doc jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS school_asset_org_status ON school_asset_candidates(organization_id,status);
CREATE TABLE IF NOT EXISTS teaching_authorization_events (
  id bigserial PRIMARY KEY,
  organization_id text NOT NULL REFERENCES teaching_organizations(id),
  actor text NOT NULL,
  action text NOT NULL,
  doc jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
