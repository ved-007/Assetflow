CREATE TABLE audit_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name) <> ''),
  department_id uuid,
  location text,
  scope_label text NOT NULL,
  opens_on date NOT NULL,
  closes_on date NOT NULL CHECK (closes_on >= opens_on),
  state text NOT NULL DEFAULT 'scheduled' CHECK (state IN ('scheduled','open','closed')),
  created_by uuid NOT NULL,
  opened_at timestamptz,
  closed_at timestamptz,
  closed_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,department_id) REFERENCES departments(workspace_id,id),
  FOREIGN KEY (workspace_id,created_by) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,closed_by) REFERENCES memberships(workspace_id,id),
  CHECK (num_nonnulls(department_id,location) = 1),
  CHECK ((state IN ('open','closed')) = (opened_at IS NOT NULL)),
  CHECK ((state = 'closed') = (closed_at IS NOT NULL AND closed_by IS NOT NULL))
);

CREATE TABLE audit_assignees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL,
  member_id uuid NOT NULL,
  member_label text NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (workspace_id,id),
  UNIQUE (workspace_id,cycle_id,member_id),
  FOREIGN KEY (workspace_id,cycle_id) REFERENCES audit_cycles(workspace_id,id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES memberships(workspace_id,id)
);

CREATE TABLE audit_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL,
  asset_id uuid NOT NULL,
  expected_tag text NOT NULL,
  expected_name text NOT NULL,
  expected_location text NOT NULL,
  expected_holder text,
  expected_version integer NOT NULL,
  observed text CHECK (observed IN ('verified','missing','damaged')),
  observed_location text,
  observed_asset_version integer,
  notes text,
  attachment_id uuid,
  verifier_id uuid,
  verifier_label text,
  verified_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (workspace_id,id),
  UNIQUE (workspace_id,cycle_id,asset_id),
  UNIQUE (workspace_id,cycle_id,id),
  FOREIGN KEY (workspace_id,cycle_id) REFERENCES audit_cycles(workspace_id,id),
  FOREIGN KEY (workspace_id,asset_id) REFERENCES assets(workspace_id,id),
  FOREIGN KEY (workspace_id,attachment_id) REFERENCES attachments(workspace_id,id),
  FOREIGN KEY (workspace_id,verifier_id) REFERENCES memberships(workspace_id,id),
  CHECK ((observed IS NULL) = (verifier_id IS NULL AND observed_asset_version IS NULL))
);

CREATE TABLE findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL,
  item_id uuid NOT NULL,
  observation_version integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('missing','damaged','location')),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','dismissed','superseded')),
  reviewer_id uuid,
  reviewer_label text,
  decision_reason text,
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (workspace_id,id),
  UNIQUE (workspace_id,item_id,kind,observation_version),
  FOREIGN KEY (workspace_id,cycle_id,item_id) REFERENCES audit_items(workspace_id,cycle_id,id),
  FOREIGN KEY (workspace_id,reviewer_id) REFERENCES memberships(workspace_id,id)
);

CREATE TABLE audit_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_label text NOT NULL,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  created_at timestamptz NOT NULL,
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,cycle_id) REFERENCES audit_cycles(workspace_id,id),
  FOREIGN KEY (workspace_id,actor_id) REFERENCES memberships(workspace_id,id)
);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['audit_cycles','audit_assignees','audit_items','findings','audit_corrections'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY workspace_scope ON %I TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context())',relation);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO assetflow_runtime',relation);
  END LOOP;
END
$$;
GRANT UPDATE ON audit_cycles,audit_items,findings TO assetflow_runtime;

CREATE FUNCTION guard_audit_cycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,public AS $$
BEGIN
  IF old.state = 'closed' THEN
    RAISE EXCEPTION 'Audit report is locked' USING ERRCODE = '23514';
  END IF;
  RETURN new;
END
$$;

CREATE FUNCTION guard_audit_rows() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT id FROM public.audit_cycles
    WHERE workspace_id = new.workspace_id AND id = new.cycle_id AND state = 'closed') THEN
    RAISE EXCEPTION 'Audit report is locked' USING ERRCODE = '23514';
  END IF;
  IF TG_TABLE_NAME = 'audit_items' AND TG_OP = 'UPDATE' THEN
    IF (new.asset_id,new.cycle_id,new.expected_tag,new.expected_name,new.expected_location,new.expected_holder,new.expected_version)
      IS DISTINCT FROM (old.asset_id,old.cycle_id,old.expected_tag,old.expected_name,old.expected_location,old.expected_holder,old.expected_version) THEN
      RAISE EXCEPTION 'Audit snapshot cannot change' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER immutable_closed_cycle BEFORE UPDATE ON audit_cycles FOR EACH ROW EXECUTE FUNCTION guard_audit_cycle();
CREATE TRIGGER immutable_items BEFORE INSERT OR UPDATE ON audit_items FOR EACH ROW EXECUTE FUNCTION guard_audit_rows();
CREATE TRIGGER immutable_findings BEFORE INSERT OR UPDATE ON findings FOR EACH ROW EXECUTE FUNCTION guard_audit_rows();
CREATE TRIGGER immutable_assignees BEFORE INSERT ON audit_assignees FOR EACH ROW EXECUTE FUNCTION guard_audit_rows();
