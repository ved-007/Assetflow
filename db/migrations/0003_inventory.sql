ALTER TABLE assets ADD COLUMN custom_definition_version integer NOT NULL DEFAULT 1;
CREATE INDEX assets_by_category ON assets (workspace_id, category_id, tag);
CREATE INDEX assets_by_department ON assets (workspace_id, home_department_id, tag);
CREATE INDEX memberships_by_department ON memberships (workspace_id, department_id);

CREATE TABLE events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  actor_label text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  entity_label text NOT NULL,
  occurred_at timestamptz NOT NULL,
  correlation_id uuid NOT NULL,
  changes jsonb NOT NULL DEFAULT '{}',
  department_id uuid,
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, actor_id) REFERENCES memberships(workspace_id, id),
  FOREIGN KEY (workspace_id, department_id) REFERENCES departments(workspace_id, id)
);
CREATE INDEX events_by_entity ON events (workspace_id, entity_type, entity_id, occurred_at DESC, id);
CREATE INDEX events_by_time ON events (workspace_id, occurred_at DESC, id);

CREATE TABLE command_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  command text NOT NULL,
  key uuid NOT NULL,
  payload_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, actor_id, command, key),
  FOREIGN KEY (workspace_id, actor_id) REFERENCES memberships(workspace_id, id)
);

CREATE TABLE attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  owner_id uuid NOT NULL,
  filename text NOT NULL,
  object_key text NOT NULL,
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
  checksum text NOT NULL CHECK (checksum ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('quarantine','clean','rejected')),
  fixture text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, object_key),
  FOREIGN KEY (workspace_id, owner_id) REFERENCES memberships(workspace_id, id),
  FOREIGN KEY (workspace_id, asset_id) REFERENCES assets(workspace_id, id)
);
CREATE INDEX attachments_asset ON attachments (workspace_id, asset_id);

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['events','command_receipts','attachments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY workspace_scope ON %I TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context())', relation);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO assetflow_runtime', relation);
  END LOOP;
END
$$;
GRANT UPDATE, DELETE ON attachments TO assetflow_runtime;
