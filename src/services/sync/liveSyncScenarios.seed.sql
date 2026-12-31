CREATE EXTENSION IF NOT EXISTS pgcrypto;
UPDATE users SET password_hash = crypt(:'pw', gen_salt('bf', 10)), must_change_password = false WHERE username = 'admin';
WITH u AS (INSERT INTO users (username, password_hash, full_name, personnel_code, created_at, updated_at)
  SELECT n, crypt(:'pw', gen_salt('bf', 10)), f, p, 1, 1 FROM (VALUES ('op1','اپراتور یک','P-1'),('op2','اپراتور دو','P-2'),('sup1','سرپرست یک','P-3')) v(n,f,p) RETURNING id, username)
INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM u JOIN roles r ON r.code = CASE WHEN u.username = 'sup1' THEN 'SUPERVISOR' ELSE 'OPERATOR' END;
INSERT INTO operational_units (code, name, created_at, updated_at) VALUES ('U1','واحد یک',1,1);
INSERT INTO unit_operators SELECT o.id, u.id FROM operational_units o, users u WHERE u.username IN ('op1','op2');
INSERT INTO unit_supervisors (unit_id, user_id) SELECT o.id, u.id FROM operational_units o, users u WHERE u.username = 'sup1';
INSERT INTO locations (code, name, created_at, updated_at) VALUES ('L1','سالن',1,1);
INSERT INTO location_units (location_id, unit_id) SELECT l.id, o.id FROM locations l, operational_units o;
INSERT INTO asset_classes (name, created_at, updated_at) VALUES ('پمپ',1,1);
INSERT INTO field_definitions (class_id, field_key, label, data_type, required, deleted, synced, sort_order, created_at, updated_at)
  SELECT id, k, l, t, false, false, true, o, 1, 1 FROM asset_classes, (VALUES ('temp','دما','number',1),('note','یادداشت','text',2),('photo','عکس','image',3)) v(k,l,t,o);
INSERT INTO sub_functions (code, tag, name, location_id, created_at, updated_at) SELECT 'SF'||i,'T'||i,'جایگاه '||i,(SELECT id FROM locations),1,1 FROM generate_series(1,3) i;
INSERT INTO asset_entries (asset_code, asset_name, class_id, sub_function_id, nfc_tag_id, created_at, updated_at)
  SELECT 'A'||row_number() over (order by s.id), 'پمپ '||row_number() over (order by s.id), (SELECT id FROM asset_classes), s.id, 'TAG'||s.id, 1, 1 FROM sub_functions s;
INSERT INTO form_definitions (code, title, active, created_at, updated_at) VALUES ('F1','گزارش مشاهده',true,1,1);
INSERT INTO form_definition_units SELECT f.id, o.id FROM form_definitions f, operational_units o;
INSERT INTO form_fields (form_definition_id, field_key, label, data_type, required, sort_order, created_at, updated_at)
  SELECT id, k, l, t, r, o, 1, 1 FROM form_definitions, (VALUES ('note','شرح','text',true,1),('amount','مقدار','number',false,2),('pic','عکس','image',false,3)) v(k,l,t,r,o);
CREATE FUNCTION live_round(op text, due_ms bigint) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE s bigint; now_ms bigint := (extract(epoch FROM clock_timestamp())*1000)::bigint;
BEGIN
  INSERT INTO log_sheets (template_name, scope_summary, operational_unit_id, status, origin, assignee_user_id, assignment_type, assigned_at, due_at,
      scan_mode, field_definitions_snapshot, sheet_field_definitions_snapshot, created_at, updated_at)
  SELECT 'راند زنده', 'سالن', o.id, CASE WHEN op IS NULL THEN 'PENDING' ELSE 'IN_PROGRESS' END, 'MANUAL', (SELECT id FROM users WHERE username = op),
      CASE WHEN op IS NULL THEN NULL ELSE 'SELF_CLAIMED' END, now_ms, now_ms + due_ms, 'NFC',
      (SELECT jsonb_agg(jsonb_build_object('key', field_key, 'label', label, 'dataType', data_type, 'classId', class_id, 'order', sort_order)) FROM field_definitions),
      '[{"key":"shift","label":"شیفت","dataType":"text","order":1}]'::jsonb, now_ms, now_ms
  FROM operational_units o RETURNING id INTO s;
  INSERT INTO log_sheet_entries (log_sheet_id, asset_id, asset_name, class_id, form_data, created_at, updated_at)
  SELECT s, a.id, a.asset_name, a.class_id, '{}'::jsonb, now_ms, now_ms FROM asset_entries a ORDER BY a.id;
  RETURN s;
END $f$;
