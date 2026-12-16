/**
 * Catálogo Wave de tipos de documento (no es ETL Mongo).
 * Carga el maestro completo por empresa: HR, marítimo, activos y prevención.
 *
 * Uso (DATABASE_URL del entorno apuntando al target):
 *   npm run etl:document-type-catalog
 *   npm run etl:document-type-catalog -- --apply
 *
 * Empresa:
 *   - Si hay exactamente una empresa activa → la usa.
 *   - Si hay más → exige BUSINESS_ID=<uuid> en el entorno.
 *
 * Idempotente: upsert por (businessId, code) con deletedAt null.
 * En update no pisa el name (puede haberse corregido a mano).
 * Solo escribe con --apply; sin flag es dry-run.
 */

import {
  PrismaClient,
  type AccreditationScope,
  type Prisma,
} from "@prisma/client";

/** Una fila del catálogo Wave (fuente de verdad del script). */
type CatalogRow = {
  code: string;
  name: string;
  /** general | prevencion | maritimo | activo | finiquito | requerimiento */
  subtype: string;
  /** crew | external | crew_and_external */
  appliesTo: "crew" | "external" | "crew_and_external";
  requiresExpiry: boolean;
  /** Quién sube (RR.HH. = hr, Prevención = prevention_or_admin, etc.). */
  uploadBy: string;
  viewBy: string;
  crewCanView: boolean;
  /** Legacy alineado a crewCanView / migración D41. */
  visibility: string;
  /** Pack habilitación; null = fuera del pack. */
  accreditationPack: AccreditationScope | null;
};

/**
 * Catálogo completo Wave.
 * Base: migración add_document_types (HR / marítimo / activo / prev. ocupacional).
 * Plus: pack Prevención (Anexo A) + evidencias de capacitación / PT.
 * Códigos únicos; si un código está en pack y en HR, manda el nombre HR
 * y se conserva accreditationPack del pack.
 */
const WAVE_DOCUMENT_TYPE_CATALOG: readonly CatalogRow[] = [
  // ——— General / RR.HH. ———
  {
    code: "CO",
    name: "Contrato",
    subtype: "general",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee_supervisor",
    accreditationPack: "person",
  },
  {
    code: "ANE",
    name: "Anexo contrato aumento y prev delito",
    subtype: "general",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: false,
    visibility: "supervisor",
    accreditationPack: null,
  },
  {
    code: "CD",
    name: "Cédula de identidad",
    subtype: "general",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee_supervisor",
    accreditationPack: "person",
  },
  {
    code: "CE",
    name: "Certificado académico",
    subtype: "general",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee_supervisor",
    accreditationPack: "person",
  },
  {
    code: "RI",
    name: "Reglamento interno",
    subtype: "general",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "prevention_admin_hr_assets",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "WL",
    name: "Carta de amonestación",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: false,
    visibility: "supervisor",
    accreditationPack: null,
  },

  // ——— Marítimo / libreta ———
  {
    code: "VI",
    name: "Vigencia libreta de embarco",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "TI",
    name: "Título libreta de embarco",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "DT",
    name: "Datos personales libreta de embarco",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "CR",
    name: "Certificado médico libreta de embarco",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "HA",
    name: "Habilitación practicaje (pasadas)",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OM",
    name: "OMI 1-13 primeros auxilios",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OI",
    name: "OMI 1-19 supervivencia personal",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OF",
    name: "OMI 3-26 formación gente de mar",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OC",
    name: "OMI 1-28 control multitudes",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OA",
    name: "OMI 1-10 cargas peligrosas",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OP",
    name: "OMI 1-20 prevención y lucha contra incendio",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OS",
    name: "OMI 1-21 seguridad social",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "OV",
    name: "OMI varios",
    subtype: "maritimo",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "hr",
    viewBy: "hr",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },

  // ——— Activos ———
  {
    code: "AS",
    name: "Asignación de activo",
    subtype: "activo",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "assets",
    viewBy: "assets",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "DA",
    name: "Devolución activos",
    subtype: "activo",
    appliesTo: "crew_and_external",
    requiresExpiry: false,
    uploadBy: "assets",
    viewBy: "assets",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "person",
  },

  // ——— Prevención ocupacional (expediente tripulante) ———
  {
    code: "EN",
    name: "Entrega de EPP",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "person",
  },
  {
    code: "EX",
    name: "Examen ocupacional básico",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EA",
    name: "Examen ocupacional altura",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EE",
    name: "Examen ocupacional trabajo a bordo",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EM",
    name: "Examen ocupacional espacios confinados",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EC",
    name: "Examen ocupacional exposición a ruido",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EO",
    name: "Examen ocupacional conducción vehículo",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "person",
  },
  {
    code: "HI",
    name: "Historia ocupacional",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "CU",
    name: "Cuestionario de salud",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "DS",
    name: "Derecho a saber",
    subtype: "prevencion",
    appliesTo: "crew",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },

  // ——— Pack Prevención · empresa externa (Anexo A) ———
  {
    code: "NT",
    name: "Nómina de trabajadores",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "SA",
    name: "Certificado de siniestralidad",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "RS",
    name: "RS (nombre por confirmar)",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "MP",
    name: "Matriz de peligros (MIPER)",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "AF",
    name: "AF · Afiliación (nombre por confirmar)",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "PS",
    name: "Procedimiento de trabajo seguro",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },
  {
    code: "PA",
    name: "PA (nombre por confirmar)",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "company",
  },

  // ——— Pack Prevención · persona (códigos solo pack / no en migración HR) ———
  {
    code: "OD",
    name: "Informar los riesgos laborales (ODI)",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "person",
  },
  {
    code: "DE",
    name: "DE (nombre por confirmar)",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: "person",
  },

  // ——— Fuera de pack: capacitación / PT ———
  {
    code: "CA",
    name: "Certificado de capacitación",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "EXT-01",
    name: "Uso y manejo de extintores",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "ODI-01",
    name: "Obligación de informar los riesgos (ODI)",
    subtype: "prevencion",
    appliesTo: "crew_and_external",
    requiresExpiry: true,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
  {
    code: "PP",
    name: "Check list post permiso de trabajo",
    subtype: "prevencion",
    appliesTo: "external",
    requiresExpiry: false,
    uploadBy: "prevention_or_admin",
    viewBy: "prevention_or_admin",
    crewCanView: true,
    visibility: "employee",
    accreditationPack: null,
  },
];

/** ¿Hay flag --apply en argv? */
function wantsApply(): boolean {
  return process.argv.includes("--apply");
}

/** Nombre en minúsculas (mismo criterio que API / seed Wave). */
function normalizeName(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Resuelve la empresa destino.
 * Una sola activa → esa; si no, BUSINESS_ID obligatorio.
 */
async function resolveTargetBusiness(
  prisma: PrismaClient,
): Promise<{ id: string; name: string }> {
  const envId = process.env.BUSINESS_ID?.trim() || null;
  if (envId) {
    const row = await prisma.business.findFirst({
      where: { id: envId, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!row) {
      throw new Error(
        `BUSINESS_ID=${envId} no existe o está borrada en esta base`,
      );
    }
    return row;
  }

  const businesses = await prisma.business.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });

  if (businesses.length === 0) {
    throw new Error("No hay empresas activas en esta base");
  }
  if (businesses.length === 1) {
    return businesses[0]!;
  }

  const list = businesses.map((b) => `  ${b.id}  ${b.name}`).join("\n");
  throw new Error(
    `Hay ${businesses.length} empresas; definí BUSINESS_ID=<uuid>.\n${list}`,
  );
}

async function main(): Promise<void> {
  const apply = wantsApply();
  const prisma = new PrismaClient();
  const mode = apply ? "APPLY" : "DRY-RUN";

  // Códigos duplicados en el catálogo = error de mantenimiento del script.
  const seenCodes = new Set<string>();
  for (const row of WAVE_DOCUMENT_TYPE_CATALOG) {
    const key = row.code.toUpperCase();
    if (seenCodes.has(key)) {
      throw new Error(`Catálogo con código duplicado: ${row.code}`);
    }
    seenCodes.add(key);
  }

  console.log(
    `[etl:document-type-catalog] modo=${mode} filas catálogo=${WAVE_DOCUMENT_TYPE_CATALOG.length}`,
  );

  try {
    const business = await resolveTargetBusiness(prisma);
    console.log(
      `[etl:document-type-catalog] empresa=${business.name} id=${business.id}`,
    );

    const existing = await prisma.documentType.findMany({
      where: { businessId: business.id, deletedAt: null },
      select: {
        id: true,
        code: true,
        name: true,
        subtype: true,
        appliesTo: true,
        requiresExpiry: true,
        uploadBy: true,
        viewBy: true,
        crewCanView: true,
        visibility: true,
        accreditationPack: true,
      },
    });
    const byCode = new Map(
      existing.map((row) => [row.code.toUpperCase(), row]),
    );

    let wouldCreate = 0;
    let wouldUpdate = 0;
    let unchanged = 0;
    let written = 0;

    for (const item of WAVE_DOCUMENT_TYPE_CATALOG) {
      const codeKey = item.code.toUpperCase();
      const current = byCode.get(codeKey);

      const createData: Prisma.DocumentTypeCreateInput = {
        code: item.code,
        name: normalizeName(item.name),
        subtype: item.subtype,
        appliesTo: item.appliesTo,
        requiresExpiry: item.requiresExpiry,
        uploadBy: item.uploadBy,
        viewBy: item.viewBy,
        crewCanView: item.crewCanView,
        visibility: item.visibility,
        accreditationPack: item.accreditationPack,
        accreditationPackRequired: item.accreditationPack !== null,
        state: true,
        business: { connect: { id: business.id } },
      };

      // Update: no pisa name; sí alinea scopes / pack / flags del catálogo.
      const updateData: Prisma.DocumentTypeUpdateInput = {
        subtype: item.subtype,
        appliesTo: item.appliesTo,
        requiresExpiry: item.requiresExpiry,
        uploadBy: item.uploadBy,
        viewBy: item.viewBy,
        crewCanView: item.crewCanView,
        visibility: item.visibility,
        accreditationPack: item.accreditationPack,
        accreditationPackRequired: item.accreditationPack !== null,
        state: true,
        deletedAt: null,
      };

      if (!current) {
        wouldCreate += 1;
        console.log(`  + ${item.code}  ${item.name}  (${item.subtype})`);
        if (apply) {
          await prisma.documentType.create({ data: createData });
          written += 1;
        }
        continue;
      }

      const needsUpdate =
        current.subtype !== item.subtype ||
        current.appliesTo !== item.appliesTo ||
        current.requiresExpiry !== item.requiresExpiry ||
        current.uploadBy !== item.uploadBy ||
        current.viewBy !== item.viewBy ||
        current.crewCanView !== item.crewCanView ||
        current.visibility !== item.visibility ||
        current.accreditationPack !== item.accreditationPack;

      if (!needsUpdate) {
        unchanged += 1;
        continue;
      }

      wouldUpdate += 1;
      console.log(
        `  ~ ${item.code}  scopes/pack (name actual: ${current.name})`,
      );
      if (apply) {
        await prisma.documentType.update({
          where: { id: current.id },
          data: updateData,
        });
        written += 1;
      }
    }

    console.log(
      `[etl:document-type-catalog] create=${wouldCreate} update=${wouldUpdate} ok=${unchanged} written=${written}`,
    );
    if (!apply) {
      console.log(
        "[etl:document-type-catalog] dry-run: nada escrito. Reejecutá con --apply.",
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error("[etl:document-type-catalog] error:", err);
  process.exit(1);
});
