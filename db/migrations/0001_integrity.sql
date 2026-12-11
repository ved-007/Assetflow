CREATE EXTENSION IF NOT EXISTS btree_gist;

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'assetflow_runtime') THEN
    CREATE ROLE assetflow_runtime NOLOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS;
  END IF;
END
$$;

CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('real', 'demo')),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  currency char(3) NOT NULL DEFAULT 'INR',
  expires_at timestamptz,
  seed_version integer NOT NULL DEFAULT 0,
  next_tag integer NOT NULL DEFAULT 1 CHECK (next_tag > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'demo') = (expires_at IS NOT NULL))
);
CREATE UNIQUE INDEX one_real_workspace ON workspaces (kind) WHERE kind = 'real';

CREATE TABLE departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> ''),
  parent_id uuid,
  head_id uuid,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, parent_id) REFERENCES departments(workspace_id, id)
);
CREATE UNIQUE INDEX department_normalized_name ON departments (workspace_id, lower(btrim(name)));

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> ''),
  definitions jsonb NOT NULL DEFAULT '[]',
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE UNIQUE INDEX category_normalized_name ON categories (workspace_id, lower(btrim(name)));

CREATE TABLE memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  department_id uuid,
  role text NOT NULL CHECK (role IN ('admin','manager','head','employee')),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, user_id),
  FOREIGN KEY (workspace_id, department_id) REFERENCES departments(workspace_id, id)
);
ALTER TABLE departments ADD FOREIGN KEY (workspace_id, head_id)
  REFERENCES memberships(workspace_id, id);

CREATE TABLE assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  tag text NOT NULL CHECK (tag ~ '^AF-[0-9]{4,}$'),
  serial text,
  name text NOT NULL CHECK (btrim(name) <> ''),
  category_id uuid NOT NULL,
  home_department_id uuid,
  location text NOT NULL CHECK (btrim(location) <> ''),
  condition text NOT NULL CHECK (condition IN ('excellent','good','fair','damaged')),
  acquired_on date NOT NULL,
  cost_minor bigint CHECK (cost_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'INR',
  bookable boolean NOT NULL,
  custom_values jsonb NOT NULL DEFAULT '{}',
  service_due_on date,
  retire_on date,
  lifecycle text CHECK (lifecycle IN ('lost','retired','disposed')),
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, tag),
  FOREIGN KEY (workspace_id, category_id) REFERENCES categories(workspace_id, id),
  FOREIGN KEY (workspace_id, home_department_id) REFERENCES departments(workspace_id, id)
);
CREATE UNIQUE INDEX asset_normalized_serial ON assets (workspace_id, lower(btrim(serial)))
  WHERE btrim(serial) <> '';

CREATE TABLE assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  holder_member_id uuid,
  holder_department_id uuid,
  snapshot_department_id uuid,
  snapshot_holder text NOT NULL,
  snapshot_department text,
  starts_at timestamptz NOT NULL,
  ended_at timestamptz,
  due_on date,
  condition text NOT NULL CHECK (condition IN ('excellent','good','fair','damaged')),
  notes text,
  end_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id),
  FOREIGN KEY (workspace_id, holder_member_id) REFERENCES memberships(workspace_id, id),
  FOREIGN KEY (workspace_id, holder_department_id) REFERENCES departments(workspace_id, id),
  FOREIGN KEY (workspace_id, snapshot_department_id) REFERENCES departments(workspace_id, id),
  CHECK (num_nonnulls(holder_member_id, holder_department_id) = 1),
  CHECK (ended_at IS NULL OR ended_at > starts_at)
);
CREATE UNIQUE INDEX one_open_assignment ON assignments (workspace_id, asset_id)
  WHERE ended_at IS NULL;

CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  organizer_id uuid NOT NULL,
  department_id uuid,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  cancellation_reason text,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id),
  FOREIGN KEY (workspace_id, organizer_id) REFERENCES memberships(workspace_id, id),
  FOREIGN KEY (workspace_id, department_id) REFERENCES departments(workspace_id, id),
  CHECK (ends_at > starts_at),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    workspace_id WITH =, asset_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&
  ) WHERE (cancelled_at IS NULL)
);

CREATE FUNCTION workspace_context() RETURNS uuid
LANGUAGE sql STABLE
RETURN nullif(current_setting('assetflow.workspace_id', true), '')::uuid;

ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON workspaces TO assetflow_runtime
  USING (id = workspace_context()) WITH CHECK (id = workspace_context());
GRANT SELECT, INSERT, UPDATE, DELETE ON workspaces TO assetflow_runtime;

DO $$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['departments','categories','memberships','assets','assignments','bookings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY workspace_scope ON %I TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context())', relation);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO assetflow_runtime', relation);
  END LOOP;
END
$$;
