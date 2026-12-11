CREATE TABLE category_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  category_id uuid NOT NULL,
  version integer NOT NULL,
  fields jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, category_id, version),
  FOREIGN KEY (workspace_id, category_id) REFERENCES categories(workspace_id, id)
);
INSERT INTO category_definitions (workspace_id,category_id,version,fields,created_at)
SELECT workspace_id,id,version,definitions,updated_at FROM categories;

ALTER TABLE category_definitions ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON category_definitions TO assetflow_runtime
  USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
GRANT SELECT, INSERT ON category_definitions TO assetflow_runtime;

CREATE FUNCTION snapshot_category_fields() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR new.version <> old.version THEN
    INSERT INTO public.category_definitions (workspace_id,category_id,version,fields,created_at)
    VALUES (new.workspace_id,new.id,new.version,new.definitions,new.updated_at);
  END IF;
  RETURN new;
END
$$;

CREATE TRIGGER snapshot_category_fields_after_change
AFTER INSERT OR UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION snapshot_category_fields();
