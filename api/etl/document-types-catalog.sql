-- Catálogo Wave document_types (HR + marítimo + activos + prevención)
-- Idempotente: solo inserta códigos que faltan en la empresa activa.
-- Uso en Windows (PowerShell):
--   Get-Content $env:USERPROFILE\Desktop\document-types.sql -Raw | docker exec -i wave-postgres psql -U wave -d wave_prod

BEGIN;

-- Debe haber exactamente 1 empresa activa (Nachipa en stage/prod).
DO $$
DECLARE
  biz_count int;
  biz_id uuid;
BEGIN
  SELECT count(*) INTO biz_count FROM businesses WHERE deleted_at IS NULL;
  IF biz_count <> 1 THEN
    RAISE EXCEPTION 'Se esperaba 1 empresa activa, hay %', biz_count;
  END IF;
  SELECT id INTO biz_id FROM businesses WHERE deleted_at IS NULL LIMIT 1;

  -- CO
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CO', 'contrato', 'general',
    'crew', FALSE,
    'hr', 'hr', TRUE, 'employee_supervisor',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CO' AND dt.deleted_at IS NULL
  );

  -- ANE
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'ANE', 'anexo contrato aumento y prev delito', 'general',
    'crew', FALSE,
    'hr', 'hr', FALSE, 'supervisor',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'ANE' AND dt.deleted_at IS NULL
  );

  -- CD
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CD', 'cédula de identidad', 'general',
    'crew_and_external', TRUE,
    'hr', 'hr', TRUE, 'employee_supervisor',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CD' AND dt.deleted_at IS NULL
  );

  -- CE
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CE', 'certificado académico', 'general',
    'crew_and_external', TRUE,
    'hr', 'hr', TRUE, 'employee_supervisor',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CE' AND dt.deleted_at IS NULL
  );

  -- RI
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'RI', 'reglamento interno', 'general',
    'crew_and_external', TRUE,
    'hr', 'prevention_admin_hr_assets', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'RI' AND dt.deleted_at IS NULL
  );

  -- WL
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'WL', 'carta de amonestación', 'prevencion',
    'crew', FALSE,
    'prevention_or_admin', 'prevention_or_admin', FALSE, 'supervisor',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'WL' AND dt.deleted_at IS NULL
  );

  -- VI
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'VI', 'vigencia libreta de embarco', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'VI' AND dt.deleted_at IS NULL
  );

  -- TI
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'TI', 'título libreta de embarco', 'maritimo',
    'crew', FALSE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'TI' AND dt.deleted_at IS NULL
  );

  -- DT
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'DT', 'datos personales libreta de embarco', 'maritimo',
    'crew', FALSE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'DT' AND dt.deleted_at IS NULL
  );

  -- CR
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CR', 'certificado médico libreta de embarco', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CR' AND dt.deleted_at IS NULL
  );

  -- HA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'HA', 'habilitación practicaje (pasadas)', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'HA' AND dt.deleted_at IS NULL
  );

  -- OM
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OM', 'omi 1-13 primeros auxilios', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OM' AND dt.deleted_at IS NULL
  );

  -- OI
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OI', 'omi 1-19 supervivencia personal', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OI' AND dt.deleted_at IS NULL
  );

  -- OF
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OF', 'omi 3-26 formación gente de mar', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OF' AND dt.deleted_at IS NULL
  );

  -- OC
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OC', 'omi 1-28 control multitudes', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OC' AND dt.deleted_at IS NULL
  );

  -- OA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OA', 'omi 1-10 cargas peligrosas', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OA' AND dt.deleted_at IS NULL
  );

  -- OP
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OP', 'omi 1-20 prevención y lucha contra incendio', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OP' AND dt.deleted_at IS NULL
  );

  -- OS
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OS', 'omi 1-21 seguridad social', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OS' AND dt.deleted_at IS NULL
  );

  -- OV
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OV', 'omi varios', 'maritimo',
    'crew', TRUE,
    'hr', 'hr', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OV' AND dt.deleted_at IS NULL
  );

  -- AS
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'AS', 'asignación de activo', 'activo',
    'crew', FALSE,
    'assets', 'assets', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'AS' AND dt.deleted_at IS NULL
  );

  -- DA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'DA', 'devolución activos', 'activo',
    'crew_and_external', FALSE,
    'assets', 'assets', TRUE, 'employee',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'DA' AND dt.deleted_at IS NULL
  );

  -- EN
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EN', 'entrega de epp', 'prevencion',
    'crew_and_external', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EN' AND dt.deleted_at IS NULL
  );

  -- EX
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EX', 'examen ocupacional básico', 'prevencion',
    'crew', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EX' AND dt.deleted_at IS NULL
  );

  -- EA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EA', 'examen ocupacional altura', 'prevencion',
    'crew', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EA' AND dt.deleted_at IS NULL
  );

  -- EE
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EE', 'examen ocupacional trabajo a bordo', 'prevencion',
    'crew', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EE' AND dt.deleted_at IS NULL
  );

  -- EM
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EM', 'examen ocupacional espacios confinados', 'prevencion',
    'crew', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EM' AND dt.deleted_at IS NULL
  );

  -- EC
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EC', 'examen ocupacional exposición a ruido', 'prevencion',
    'crew', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EC' AND dt.deleted_at IS NULL
  );

  -- EO
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EO', 'examen ocupacional conducción vehículo', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EO' AND dt.deleted_at IS NULL
  );

  -- HI
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'HI', 'historia ocupacional', 'prevencion',
    'crew', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'HI' AND dt.deleted_at IS NULL
  );

  -- CU
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CU', 'cuestionario de salud', 'prevencion',
    'crew', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CU' AND dt.deleted_at IS NULL
  );

  -- DS
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'DS', 'derecho a saber', 'prevencion',
    'crew', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'DS' AND dt.deleted_at IS NULL
  );

  -- NT
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'NT', 'nómina de trabajadores', 'prevencion',
    'external', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'NT' AND dt.deleted_at IS NULL
  );

  -- SA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'SA', 'certificado de siniestralidad', 'prevencion',
    'external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'SA' AND dt.deleted_at IS NULL
  );

  -- RS
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'RS', 'rs (nombre por confirmar)', 'prevencion',
    'external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'RS' AND dt.deleted_at IS NULL
  );

  -- MP
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'MP', 'matriz de peligros (miper)', 'prevencion',
    'external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'MP' AND dt.deleted_at IS NULL
  );

  -- AF
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'AF', 'af · afiliación (nombre por confirmar)', 'prevencion',
    'external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'AF' AND dt.deleted_at IS NULL
  );

  -- PS
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'PS', 'procedimiento de trabajo seguro', 'prevencion',
    'external', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'PS' AND dt.deleted_at IS NULL
  );

  -- PA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'PA', 'pa (nombre por confirmar)', 'prevencion',
    'external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'company'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'PA' AND dt.deleted_at IS NULL
  );

  -- OD
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'OD', 'informar los riesgos laborales (odi)', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'OD' AND dt.deleted_at IS NULL
  );

  -- DE
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'DE', 'de (nombre por confirmar)', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    'person'::"AccreditationScope", TRUE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'DE' AND dt.deleted_at IS NULL
  );

  -- CA
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'CA', 'certificado de capacitación', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'CA' AND dt.deleted_at IS NULL
  );

  -- EXT-01
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'EXT-01', 'uso y manejo de extintores', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'EXT-01' AND dt.deleted_at IS NULL
  );

  -- ODI-01
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'ODI-01', 'obligación de informar los riesgos (odi)', 'prevencion',
    'crew_and_external', TRUE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'ODI-01' AND dt.deleted_at IS NULL
  );

  -- PP
  INSERT INTO document_types (
    id, code, name, subtype, applies_to, requires_expiry,
    upload_by, view_by, crew_can_view, visibility,
    accreditation_pack, accreditation_pack_required,
    business_id, state, created_at, updated_at
  )
  SELECT
    gen_random_uuid(), 'PP', 'check list post permiso de trabajo', 'prevencion',
    'external', FALSE,
    'prevention_or_admin', 'prevention_or_admin', TRUE, 'employee',
    NULL, FALSE,
    biz_id, TRUE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  WHERE NOT EXISTS (
    SELECT 1 FROM document_types dt
    WHERE dt.business_id = biz_id AND dt.code = 'PP' AND dt.deleted_at IS NULL
  );

END $$;

SELECT b.name AS empresa, count(*) AS tipos
FROM document_types dt
JOIN businesses b ON b.id = dt.business_id
WHERE dt.deleted_at IS NULL AND b.deleted_at IS NULL
GROUP BY b.name;

COMMIT;
