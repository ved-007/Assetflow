CREATE TABLE auth_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  "ipAddress" text,
  "userAgent" text,
  "userId" uuid NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE
);
CREATE INDEX auth_sessions_user ON auth_sessions ("userId");

CREATE TABLE auth_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" uuid NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX auth_accounts_user ON auth_accounts ("userId");

CREATE TABLE auth_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_verifications_identifier ON auth_verifications (identifier);

GRANT SELECT, INSERT, UPDATE, DELETE ON auth_users, auth_sessions, auth_accounts, auth_verifications TO assetflow_runtime;

ALTER TABLE memberships ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE memberships ADD FOREIGN KEY (user_id) REFERENCES auth_users(id);

INSERT INTO workspaces (name, kind) VALUES ('AssetFlow', 'real');

CREATE FUNCTION real_workspace() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
RETURN (SELECT id FROM public.workspaces WHERE kind = 'real');
REVOKE ALL ON FUNCTION real_workspace() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION real_workspace() TO assetflow_runtime;

CREATE TABLE demo_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  FOREIGN KEY (workspace_id, actor_id) REFERENCES memberships(workspace_id, id)
);
ALTER TABLE demo_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON demo_sessions TO assetflow_runtime
  USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
CREATE POLICY demo_token_lookup ON demo_sessions FOR SELECT TO assetflow_runtime
  USING (token_hash = current_setting('assetflow.demo_token_hash', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON demo_sessions TO assetflow_runtime;

CREATE TABLE demo_admissions (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  requester_hash text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX demo_admissions_requester ON demo_admissions (requester_hash, created_at);

CREATE FUNCTION admit_demo(new_workspace uuid, requester text, server_time timestamptz, replacement uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
BEGIN
  IF new_workspace IS DISTINCT FROM public.workspace_context() THEN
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
REVOKE ALL ON FUNCTION admit_demo(uuid, text, timestamptz, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admit_demo(uuid, text, timestamptz, uuid) TO assetflow_runtime;

CREATE FUNCTION purge_expired_demos(server_time timestamptz) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE purged integer;
BEGIN
  DELETE FROM public.workspaces WHERE kind = 'demo' AND expires_at <= server_time
    AND created_at <= now() - interval '1 hour';
  GET DIAGNOSTICS purged = ROW_COUNT;
  RETURN purged;
END
$$;
REVOKE ALL ON FUNCTION purge_expired_demos(timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_expired_demos(timestamptz) TO assetflow_runtime;
