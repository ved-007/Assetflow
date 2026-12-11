-- Preserve existing records and migration checksums while retiring visitor access.
REVOKE ALL ON TABLE demo_sessions FROM assetflow_runtime;
REVOKE EXECUTE ON FUNCTION admit_demo(uuid, text, timestamptz, uuid) FROM assetflow_runtime;
REVOKE EXECUTE ON FUNCTION purge_expired_demos(timestamptz) FROM assetflow_runtime;

CREATE OR REPLACE FUNCTION scheduled_workspaces(server_time timestamptz)
RETURNS TABLE (id uuid, timezone text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.timezone FROM public.workspaces w WHERE w.kind = 'real'
$$;
