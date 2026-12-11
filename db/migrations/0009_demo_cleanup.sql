-- Keep the hourly admission history when the corresponding sandbox is removed.
ALTER TABLE demo_admissions DROP CONSTRAINT demo_admissions_workspace_id_fkey;
CREATE INDEX expiring_demo_workspaces ON workspaces (expires_at, id) WHERE kind = 'demo';
CREATE INDEX demo_admissions_created_at ON demo_admissions (created_at);

CREATE OR REPLACE FUNCTION admit_demo(new_workspace uuid, requester text, server_time timestamptz, replacement uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF new_workspace IS DISTINCT FROM public.workspace_context() OR NOT EXISTS (
    SELECT id FROM public.workspaces WHERE id = new_workspace AND kind = 'demo' AND expires_at > server_time
  ) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(31022, 2);
  IF (SELECT count(*) FROM public.demo_admissions
      WHERE requester_hash = requester AND created_at > server_time - interval '1 hour') >= 20
     OR (SELECT count(*) FROM public.workspaces
         WHERE kind = 'demo' AND expires_at > server_time AND id IS DISTINCT FROM replacement) >= 100
     OR (SELECT count(*) FROM public.demo_admissions a JOIN public.workspaces w ON w.id = a.workspace_id
         WHERE a.requester_hash = requester AND w.expires_at > server_time AND w.id IS DISTINCT FROM replacement
     ) >= 6 THEN
    RETURN false;
  END IF;
  INSERT INTO public.demo_admissions VALUES (new_workspace, requester, server_time);
  RETURN true;
END
$$;

CREATE TABLE demo_cleanup_schedule (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  next_due_at timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO demo_cleanup_schedule DEFAULT VALUES;

CREATE OR REPLACE FUNCTION purge_expired_demos(server_time timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  cutoff timestamptz := least(server_time, statement_timestamp());
  purged integer;
BEGIN
  UPDATE public.demo_cleanup_schedule
  SET next_due_at = date_bin(interval '1 hour', cutoff, timestamptz '2000-01-01 00:00:00+00') + interval '1 hour'
  WHERE singleton AND next_due_at <= cutoff;
  IF NOT FOUND THEN RETURN NULL; END IF;

  WITH expired AS (
    SELECT id FROM public.workspaces
    WHERE kind = 'demo' AND expires_at <= cutoff
    ORDER BY expires_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.workspaces w USING expired WHERE w.id = expired.id;
  GET DIAGNOSTICS purged = ROW_COUNT;

  DELETE FROM public.demo_admissions a
  WHERE a.created_at <= cutoff - interval '1 hour'
    AND NOT EXISTS (SELECT id FROM public.workspaces w WHERE w.id = a.workspace_id);

  IF EXISTS (SELECT id FROM public.workspaces WHERE kind = 'demo' AND expires_at <= cutoff) THEN
    UPDATE public.demo_cleanup_schedule SET next_due_at = cutoff + interval '1 minute' WHERE singleton;
  END IF;
  RETURN purged;
END
$$;
