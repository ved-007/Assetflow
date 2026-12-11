ALTER TABLE attachments ADD COLUMN purpose text NOT NULL DEFAULT 'asset' CHECK (purpose IN ('asset','repair','audit'));

CREATE TABLE repairs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL,
  reporter_id uuid NOT NULL,
  reporter_label text NOT NULL,
  description text NOT NULL CHECK (btrim(description) <> ''),
  priority text NOT NULL CHECK (priority IN ('low','normal','high','urgent')),
  attachment_id uuid,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','rejected','approved','assigned','in_progress','resolved')),
  approver_id uuid,
  technician_id uuid,
  technician_label text,
  decision_reason text,
  resolution text,
  resolved_condition text CHECK (resolved_condition IN ('excellent','good','fair','damaged')),
  opened_at timestamptz NOT NULL,
  approved_at timestamptz,
  resolved_at timestamptz,
  next_service_on date,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id,id),
  FOREIGN KEY (workspace_id,asset_id) REFERENCES assets(workspace_id,id),
  FOREIGN KEY (workspace_id,reporter_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,approver_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,technician_id) REFERENCES memberships(workspace_id,id),
  FOREIGN KEY (workspace_id,attachment_id) REFERENCES attachments(workspace_id,id),
  CHECK ((state IN ('approved','assigned','in_progress','resolved')) = (approved_at IS NOT NULL)),
  CHECK ((state IN ('assigned','in_progress','resolved')) = (technician_id IS NOT NULL)),
  CHECK ((state = 'resolved') = (resolved_at IS NOT NULL)),
  CHECK (resolved_at IS NULL OR resolved_at >= approved_at),
  CHECK (approver_id IS NULL OR reporter_id <> approver_id)
);
CREATE UNIQUE INDEX one_active_asset_repair ON repairs (workspace_id,asset_id)
  WHERE state IN ('approved','assigned','in_progress');
CREATE INDEX repair_board ON repairs (workspace_id,state,opened_at DESC,id);
CREATE INDEX repair_intervals ON repairs (workspace_id,asset_id,approved_at,resolved_at) WHERE approved_at IS NOT NULL;

ALTER TABLE repairs ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON repairs TO assetflow_runtime
  USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
GRANT SELECT, INSERT, UPDATE ON repairs TO assetflow_runtime;
