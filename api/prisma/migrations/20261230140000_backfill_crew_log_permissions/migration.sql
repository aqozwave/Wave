-- Copia a "embarcados.log" el acceso a la bitácora que cada rol tenía vía "embarcados":
-- embarcados:read → ver, embarcados:update → crear. Editar y eliminar quedan sin marcar.
-- Superadmin y Administrador reciben las cuatro acciones. No cambia tablas.
WITH source AS (
  SELECT
    r."id",
    r."key",
    r."is_system",
    r."permissions",
    COALESCE(
      (SELECT e->'actions' FROM jsonb_array_elements(r."permissions") e
       WHERE e->>'resource' = 'embarcados' LIMIT 1),
      '[]'::jsonb
    ) AS crew_actions,
    COALESCE(
      (SELECT e->'actions' FROM jsonb_array_elements(r."permissions") e
       WHERE e->>'resource' = 'embarcados.log' LIMIT 1),
      '[]'::jsonb
    ) AS log_actions
  FROM "roles" r
  WHERE jsonb_typeof(r."permissions") = 'array'
),
granted AS (
  SELECT
    s."id",
    s."permissions",
    CASE
      WHEN s."is_system" AND s."key" IN ('superadmin', 'admin')
        THEN '["read", "create", "update", "deactivate"]'::jsonb
      ELSE (
        SELECT COALESCE(jsonb_agg(a.action ORDER BY a.pos), '[]'::jsonb)
        FROM (VALUES ('read', 1), ('create', 2), ('update', 3), ('deactivate', 4)) AS a(action, pos)
        WHERE s.log_actions ? a.action
          OR (a.action = 'read' AND s.crew_actions ? 'read')
          OR (a.action = 'create' AND s.crew_actions ? 'update')
      )
    END AS actions
  FROM source s
)
UPDATE "roles" r
SET
  "permissions" = COALESCE(
      (SELECT jsonb_agg(t.e ORDER BY t.pos)
       FROM jsonb_array_elements(g."permissions") WITH ORDINALITY AS t(e, pos)
       WHERE t.e->>'resource' IS DISTINCT FROM 'embarcados.log'),
      '[]'::jsonb
    ) || jsonb_build_array(
      jsonb_build_object('resource', 'embarcados.log', 'actions', g.actions)
    ),
  "updated_at" = NOW()
FROM granted g
WHERE r."id" = g."id"
  AND jsonb_array_length(g.actions) > 0;
