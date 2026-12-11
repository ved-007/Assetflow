CREATE TABLE label_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  department_id uuid,
  category_id uuid,
  name text NOT NULL,
  effective_at timestamptz NOT NULL,
  CHECK (num_nonnulls(department_id,category_id) = 1),
  FOREIGN KEY (workspace_id,department_id) REFERENCES departments(workspace_id,id),
  FOREIGN KEY (workspace_id,category_id) REFERENCES categories(workspace_id,id)
);
CREATE INDEX department_name_history ON label_history (workspace_id,department_id,effective_at DESC,id);
CREATE INDEX category_name_history ON label_history (workspace_id,category_id,effective_at DESC,id);
INSERT INTO label_history (workspace_id,department_id,name,effective_at) SELECT workspace_id,id,name,created_at FROM departments;
INSERT INTO label_history (workspace_id,category_id,name,effective_at) SELECT workspace_id,id,name,created_at FROM categories;

CREATE TABLE assignment_department_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  assignment_id uuid NOT NULL,
  department_id uuid,
  department_label text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  CHECK (ends_at IS NULL OR ends_at >= starts_at),
  FOREIGN KEY (workspace_id,assignment_id) REFERENCES assignments(workspace_id,id),
  FOREIGN KEY (workspace_id,department_id) REFERENCES departments(workspace_id,id)
);
CREATE UNIQUE INDEX one_open_department_fact ON assignment_department_history (workspace_id,assignment_id) WHERE ends_at IS NULL;
CREATE INDEX department_facts_by_assignment ON assignment_department_history (workspace_id,assignment_id,starts_at DESC);
INSERT INTO assignment_department_history (workspace_id,assignment_id,department_id,department_label,starts_at,ends_at)
SELECT workspace_id,id,snapshot_department_id,snapshot_department,starts_at,ended_at FROM assignments;

ALTER TABLE label_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_department_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_scope ON label_history TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
CREATE POLICY workspace_scope ON assignment_department_history TO assetflow_runtime USING (workspace_id = workspace_context()) WITH CHECK (workspace_id = workspace_context());
GRANT SELECT,INSERT ON label_history TO assetflow_runtime;
GRANT SELECT,INSERT,UPDATE ON assignment_department_history TO assetflow_runtime;

CREATE FUNCTION retain_directory_label() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR new.name IS DISTINCT FROM old.name THEN
    IF TG_TABLE_NAME = 'departments' THEN
      INSERT INTO public.label_history (workspace_id,department_id,name,effective_at) VALUES (new.workspace_id,new.id,new.name,new.updated_at);
    ELSE
      INSERT INTO public.label_history (workspace_id,category_id,name,effective_at) VALUES (new.workspace_id,new.id,new.name,new.updated_at);
    END IF;
  END IF;
  RETURN new;
END $$;
CREATE TRIGGER retain_department_label AFTER INSERT OR UPDATE OF name ON departments FOR EACH ROW EXECUTE FUNCTION retain_directory_label();
CREATE TRIGGER retain_category_label AFTER INSERT OR UPDATE OF name ON categories FOR EACH ROW EXECUTE FUNCTION retain_directory_label();

CREATE FUNCTION retain_assignment_department() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.assignment_department_history (workspace_id,assignment_id,department_id,department_label,starts_at,ends_at)
    VALUES (new.workspace_id,new.id,new.snapshot_department_id,new.snapshot_department,new.starts_at,new.ended_at);
  ELSIF new.ended_at IS DISTINCT FROM old.ended_at THEN
    UPDATE public.assignment_department_history SET ends_at = new.ended_at
    WHERE workspace_id = new.workspace_id AND assignment_id = new.id AND ends_at IS NULL;
  END IF;
  RETURN new;
END $$;
CREATE TRIGGER retain_assignment_department AFTER INSERT OR UPDATE OF ended_at ON assignments FOR EACH ROW EXECUTE FUNCTION retain_assignment_department();

CREATE FUNCTION retain_member_department_change() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog,public AS $$
BEGIN
  IF new.department_id IS DISTINCT FROM old.department_id THEN
    WITH previous AS (
      UPDATE public.assignment_department_history h SET ends_at = greatest(h.starts_at,new.updated_at)
      FROM public.assignments a
      WHERE a.workspace_id = new.workspace_id AND a.holder_member_id = new.id AND a.ended_at IS NULL
        AND h.workspace_id = a.workspace_id AND h.assignment_id = a.id AND h.ends_at IS NULL
      RETURNING h.assignment_id,h.ends_at
    )
    INSERT INTO public.assignment_department_history (workspace_id,assignment_id,department_id,department_label,starts_at)
    SELECT new.workspace_id,p.assignment_id,new.department_id,d.name,p.ends_at FROM previous p
    LEFT JOIN public.departments d ON d.workspace_id = new.workspace_id AND d.id = new.department_id;
  END IF;
  RETURN new;
END $$;
CREATE TRIGGER retain_member_department_change AFTER UPDATE OF department_id ON memberships FOR EACH ROW EXECUTE FUNCTION retain_member_department_change();
