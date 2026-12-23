ALTER TABLE audit_items ADD COLUMN revisions jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE findings DROP CONSTRAINT findings_kind_check;
ALTER TABLE findings ADD CONSTRAINT findings_kind_check CHECK (kind IN ('missing','damaged','location','reversal'));
ALTER TABLE audit_assignees ADD COLUMN active boolean NOT NULL DEFAULT true;
GRANT UPDATE (active,updated_at) ON audit_assignees TO assetflow_runtime;
CREATE TRIGGER immutable_assignee_updates BEFORE UPDATE ON audit_assignees FOR EACH ROW EXECUTE FUNCTION guard_audit_rows();

CREATE TABLE job_heartbeat (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL,
  delivered integer NOT NULL, skipped integer NOT NULL, failed integer NOT NULL
);
ALTER TABLE job_heartbeat ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON job_heartbeat TO assetflow_runtime
  USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
GRANT SELECT,INSERT,UPDATE ON job_heartbeat TO assetflow_runtime;
