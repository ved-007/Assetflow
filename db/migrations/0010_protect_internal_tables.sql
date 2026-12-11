-- Authentication records are shared across workspaces and accessed by Better Auth
-- through the restricted runtime role. Other database roles receive no RLS policy.
ALTER TABLE auth_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_verifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY auth_runtime ON auth_users TO assetflow_runtime USING (true) WITH CHECK (true);
CREATE POLICY auth_runtime ON auth_sessions TO assetflow_runtime USING (true) WITH CHECK (true);
CREATE POLICY auth_runtime ON auth_accounts TO assetflow_runtime USING (true) WITH CHECK (true);
CREATE POLICY auth_runtime ON auth_verifications TO assetflow_runtime USING (true) WITH CHECK (true);

-- These tables are managed by the migration owner or SECURITY DEFINER functions.
ALTER TABLE assetflow_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_cleanup_schedule ENABLE ROW LEVEL SECURITY;

-- Some managed databases grant API roles access to new public-schema objects.
-- Do not change the provider's defaults or permissions on unrelated objects.
DO $$
DECLARE
  api_role text;
  relation text;
  protected_function text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
      FOREACH relation IN ARRAY ARRAY[
        'auth_users', 'auth_sessions', 'auth_accounts', 'auth_verifications',
        'assetflow_migrations', 'demo_admissions', 'demo_cleanup_schedule',
        'workspaces', 'departments', 'categories', 'memberships', 'assets',
        'assignments', 'bookings', 'demo_sessions', 'events', 'command_receipts',
        'attachments', 'category_definitions', 'custody_requests', 'notifications',
        'outbox', 'repairs', 'audit_cycles', 'audit_assignees', 'audit_items',
        'findings', 'audit_corrections', 'label_history', 'assignment_department_history'
      ] LOOP
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', relation, api_role);
      END LOOP;
      FOREACH protected_function IN ARRAY ARRAY[
        'real_workspace()', 'admit_demo(uuid,text,timestamptz,uuid)',
        'purge_expired_demos(timestamptz)', 'scheduled_workspaces(timestamptz)'
      ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', protected_function, api_role);
      END LOOP;
    END IF;
  END LOOP;
END
$$;
