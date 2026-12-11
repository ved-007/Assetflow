ALTER TABLE assignments ADD COLUMN return_condition text CHECK (return_condition IN ('excellent','good','fair','damaged'));
ALTER TABLE assignments ADD COLUMN return_notes text;
ALTER TABLE events ALTER COLUMN actor_id DROP NOT NULL;

CREATE TABLE custody_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  source_assignment_id uuid,
  source_label text,
  requester_id uuid NOT NULL,
  requester_label text NOT NULL,
  target_member_id uuid,
  target_department_id uuid,
  target_label text,
  target_department_label text,
  type text NOT NULL CHECK (type IN ('allocation','transfer','return')),
  state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','approved','rejected','stale')),
  expected_return_on date,
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  review_department_id uuid,
  reviewer_id uuid,
  decision_reason text,
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,asset_id) REFERENCES assets(workspace_id,id),
  FOREIGN KEY (workspace_id,source_assignment_id) REFERENCES assignments(workspace_id,id),
  FOREIGN KEY (workspace_id,requester_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,target_member_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,target_department_id) REFERENCES departments(workspace_id,id),
  FOREIGN KEY (workspace_id,review_department_id) REFERENCES departments(workspace_id,id),
  FOREIGN KEY (workspace_id,reviewer_id) REFERENCES memberships(workspace_id,id),
  CHECK ((type = 'allocation') = (source_assignment_id IS NULL)),
  CHECK (num_nonnulls(target_member_id,target_department_id) = CASE WHEN type = 'return' THEN 0 ELSE 1 END),
  CHECK (reviewer_id IS NULL OR (reviewer_id <> requester_id AND reviewer_id IS DISTINCT FROM target_member_id))
);
CREATE UNIQUE INDEX one_duplicate_open_custody_request ON custody_requests
  (workspace_id, requester_id, asset_id, type, source_assignment_id, target_member_id, target_department_id)
  NULLS NOT DISTINCT WHERE state = 'requested';
CREATE INDEX custody_review_queue ON custody_requests (workspace_id, state, type, created_at DESC,id);
CREATE INDEX assignment_due ON assignments (workspace_id,due_on,id) WHERE ended_at IS NULL AND due_on IS NOT NULL;

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL,
  event_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('alert','approval','booking','info')),
  title text NOT NULL,
  message text NOT NULL,
  href text NOT NULL,
  dedupe_key text NOT NULL,
  read_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id,id),
  UNIQUE (workspace_id,recipient_id,dedupe_key),
  FOREIGN KEY (workspace_id,recipient_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,event_id) REFERENCES events(workspace_id,id)
);
CREATE INDEX notification_inbox ON notifications (workspace_id,recipient_id,created_at DESC,id);

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL,
  entity_id uuid NOT NULL,
  occurrence text NOT NULL,
  due_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  lease_token uuid,
  leased_until timestamptz,
  completed_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id,id),
  UNIQUE (workspace_id,kind,entity_id,occurrence)
);
CREATE INDEX outbox_due ON outbox (workspace_id,due_at,id) WHERE completed_at IS NULL AND failed_at IS NULL;

DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['custody_requests','notifications','outbox'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY workspace_scope ON %I TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context())', relation);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO assetflow_runtime', relation);
  END LOOP;
END
$$;

CREATE FUNCTION scheduled_workspaces(server_time timestamptz) RETURNS TABLE (id uuid, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id,w.timezone FROM public.workspaces w WHERE w.expires_at IS NULL OR w.expires_at > server_time
$$;
REVOKE ALL ON FUNCTION scheduled_workspaces(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION scheduled_workspaces(timestamptz) TO assetflow_runtime;
