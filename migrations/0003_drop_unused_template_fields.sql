-- #523 — drop template fields the new design does not use:
--   section: applicableTo, defaultScope, identifier, icon
--   item:    icon, number
-- Some stored JSON columns hold a JSON string literal wrapping the document
-- (double-encoded); unwrap those before walking sections and re-encode after.
-- json_remove is a no-op for a path that is absent, so this is safe to re-run.

WITH doc AS (
  SELECT id,
         CASE WHEN json_type(schema) = 'text'
              THEN json_extract(schema, '$')
              ELSE schema END AS body,
         json_type(schema) = 'text' AS wrapped
  FROM templates
  WHERE schema IS NOT NULL
),
rebuilt AS (
  SELECT id, wrapped,
    json_set(
      body,
      '$.sections',
      COALESCE((
        SELECT json_group_array(
          CASE WHEN json_extract(s.value, '$.items') IS NULL
            THEN json_remove(s.value, '$.applicableTo', '$.defaultScope', '$.identifier', '$.icon')
            ELSE json_set(
              json_remove(s.value, '$.applicableTo', '$.defaultScope', '$.identifier', '$.icon'),
              '$.items',
              (SELECT json_group_array(json_remove(i.value, '$.icon', '$.number'))
               FROM json_each(json_extract(s.value, '$.items')) i)
            )
          END
        )
        FROM json_each(json_extract(body, '$.sections')) s
      ), json_array())
    ) AS new_body
  FROM doc
)
UPDATE templates
SET schema = (
  SELECT CASE WHEN wrapped THEN json_quote(new_body) ELSE new_body END
  FROM rebuilt WHERE rebuilt.id = templates.id
)
WHERE id IN (SELECT id FROM rebuilt);

WITH doc AS (
  SELECT id,
         CASE WHEN json_type(template_snapshot) = 'text'
              THEN json_extract(template_snapshot, '$')
              ELSE template_snapshot END AS body,
         json_type(template_snapshot) = 'text' AS wrapped
  FROM inspections
  WHERE template_snapshot IS NOT NULL
),
rebuilt AS (
  SELECT id, wrapped,
    json_set(
      body,
      '$.sections',
      COALESCE((
        SELECT json_group_array(
          CASE WHEN json_extract(s.value, '$.items') IS NULL
            THEN json_remove(s.value, '$.applicableTo', '$.defaultScope', '$.identifier', '$.icon')
            ELSE json_set(
              json_remove(s.value, '$.applicableTo', '$.defaultScope', '$.identifier', '$.icon'),
              '$.items',
              (SELECT json_group_array(json_remove(i.value, '$.icon', '$.number'))
               FROM json_each(json_extract(s.value, '$.items')) i)
            )
          END
        )
        FROM json_each(json_extract(body, '$.sections')) s
      ), json_array())
    ) AS new_body
  FROM doc
)
UPDATE inspections
SET template_snapshot = (
  SELECT CASE WHEN wrapped THEN json_quote(new_body) ELSE new_body END
  FROM rebuilt WHERE rebuilt.id = inspections.id
)
WHERE id IN (SELECT id FROM rebuilt);
