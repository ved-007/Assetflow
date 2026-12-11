ALTER FUNCTION public.workspace_context() SET search_path = pg_catalog;

-- Managed providers commonly keep extensions in a dedicated, non-API schema.
-- On installations without that schema, retain the existing extension location.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions')
    AND EXISTS (
      SELECT 1 FROM pg_extension e
      JOIN pg_namespace n ON n.oid = e.extnamespace
      WHERE e.extname = 'btree_gist' AND e.extrelocatable AND n.nspname = 'public'
    ) THEN
    ALTER EXTENSION btree_gist SET SCHEMA extensions;
  END IF;
END
$$;
