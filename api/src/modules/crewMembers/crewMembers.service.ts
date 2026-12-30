import { randomBytes } from "node:crypto";
import { Prisma, type CrewMember, type RoleDataScope } from "@prisma/client";
import {
  applyDataScopeToWhere,
  assertDataScopeAccess,
} from "../../lib/dataScope.js";
import { AppError } from "../../lib/errors.js";
import { hashPassword } from "../../lib/password.js";
import {
  PERMISSION_ACTION,
  PERMISSION_RESOURCE,
  SYSTEM_ROLE_KEY,
} from "../../lib/permissions.js";
import { prisma } from "../../lib/prisma.js";
import { requestPasswordReset } from "../auth/auth.service.js";
import type { AuthUser } from "../auth/auth.schemas.js";
import {
  assignCertificateCoursesToCrewMember,
  computeCourseCompliancePercents,
  reconcileCrewMemberCertificateCourses,
} from "../crewMemberCourses/crewMemberCourses.service.js";
import { createCrewMemberDocument } from "../crewMemberDocuments/crewMemberDocuments.service.js";
import { actorHasPermission } from "../roles/roles.service.js";
import { CREW_HISTORY_DOC_PREFIX } from "./crewMembers.schemas.js";
import type {
  ChangeCrewMemberAccessRoleBody,
  CreateCrewMemberBody,
  CreateCrewMemberLogEntryBody,
  CrewAccessResponse,
  CrewHistoryItem,
  CrewMemberLogEntryResponse,
  CrewMemberResponse,
  DeletedCrewHistoryEvent,
  GrantCrewMemberAccessBody,
  ListCrewMemberHistoryQuery,
  ListCrewMembersQuery,
  UpdateCrewMemberBody,
  UpdateCrewMemberLogEntryBody,
} from "./crewMembers.schemas.js";

/**
 * Actor para tenant + dataScope (nave/área) e id/roleId para docs.
 */
type Actor = Pick<
  AuthUser,
  | "id"
  | "internalRol"
  | "businessId"
  | "locationId"
  | "areaId"
  | "organizationId"
  | "dataScope"
  | "roleId"
>;

/** Claves de rol permitidas en Acceso (capitán / tripulante de nave). */
const ACCESS_ROLE_KEYS = ["user", "colaborador"] as const;
type AccessRoleKey = (typeof ACCESS_ROLE_KEYS)[number];

/**
 * Serializa fila Prisma → contrato Zod.
 * courseCompliancePercent viene de un cálculo aparte (listado/detalle).
 */
function toCrewMemberResponse(
  row: CrewMember,
  courseCompliancePercent: number | null = null,
): CrewMemberResponse {
  return {
    id: row.id,
    legacyMongoId: row.legacyMongoId,
    run: row.run,
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    birthDate: row.birthDate ? row.birthDate.toISOString() : null,
    nationality: row.nationality,
    phone: row.phone,
    direction: row.direction,
    observation: row.observation,
    boardingBookValidUntil: row.boardingBookValidUntil.toISOString(),
    businessId: row.businessId,
    locationId: row.locationId,
    areaId: row.areaId,
    rankId: row.rankId,
    academicDegreeId: row.academicDegreeId,
    competencyCertificateId: row.competencyCertificateId,
    userId: row.userId,
    state: row.state,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    courseCompliancePercent,
  };
}

/** Adjunta el % de cumplimiento de cursos al serializar un tripulante. */
async function toCrewMemberResponseWithCompliance(
  row: CrewMember,
): Promise<CrewMemberResponse> {
  const compliance = await computeCourseCompliancePercents([
    {
      id: row.id,
      competencyCertificateId: row.competencyCertificateId,
    },
  ]);
  return toCrewMemberResponse(row, compliance.get(row.id) ?? null);
}

/**
 * Filtro de listado según dataScope.
 * location → solo su nave (ignora query.locationId de otra nave).
 * Superadmin: opcional businessId / locationId de query.
 */
function listWhere(
  actor: Actor,
  query: ListCrewMembersQuery,
): Prisma.CrewMemberWhereInput {
  const base: Prisma.CrewMemberWhereInput = {
    deletedAt: null,
    ...(query.includeInactive ? {} : { state: true }),
  };

  const search = query.search?.trim();
  if (search) {
    base.OR = [
      { run: { contains: search, mode: "insensitive" } },
      { email: { contains: search, mode: "insensitive" } },
      { firstName: { contains: search, mode: "insensitive" } },
      { lastName: { contains: search, mode: "insensitive" } },
    ];
  }

  if (actor.internalRol === "superadmin" || actor.dataScope === "all") {
    if (query.businessId) base.businessId = query.businessId;
    if (query.locationId) base.locationId = query.locationId;
    return base;
  }

  /** Alcance location/area: no dejar filtrar otra nave por query. */
  const scoped = applyDataScopeToWhere(actor, base, {
    locationField: "locationId",
    areaField: "areaId",
  });

  if (
    (actor.dataScope === "business" || actor.dataScope == null) &&
    query.locationId
  ) {
    scoped.locationId = query.locationId;
  }

  return scoped;
}

/** 404/403 si el actor no puede ver ese tripulante (empresa + nave/área). */
function assertCrewTenantAccess(
  actor: Actor,
  row: { businessId: string; locationId: string; areaId: string | null },
): void {
  assertDataScopeAccess(actor, row, {
    code: "crew_member_not_found",
    message: "Tripulante no encontrado",
  });
}

/**
 * Tenant manager (admin, prevencionista, etc.) → su empresa.
 * Superadmin → body.businessId obligatorio.
 */
function resolveCreateBusinessId(
  actor: Actor,
  body: CreateCrewMemberBody,
): string {
  if (actor.internalRol !== "superadmin") {
    if (!actor.businessId) {
      throw new AppError(
        403,
        "forbidden",
        "Tu usuario no tiene una empresa asignada",
      );
    }
    return actor.businessId;
  }

  if (!body.businessId) {
    throw new AppError(
      400,
      "validation_error",
      "businessId es requerido para crear un tripulante",
    );
  }
  return body.businessId;
}

/**
 * Valida que location/area/rank/degree/cert existan y pertenezcan a businessId.
 * userId opcional: debe existir, no borrado, y no estar ya vinculado.
 */
async function assertCrewFks(input: {
  businessId: string;
  locationId: string;
  areaId: string | null;
  rankId: string | null;
  academicDegreeId: string | null;
  competencyCertificateId: string | null;
  userId: string | null;
  excludeCrewId?: string;
}): Promise<void> {
  const business = await prisma.business.findFirst({
    where: { id: input.businessId, deletedAt: null },
  });
  if (!business) {
    throw new AppError(400, "validation_error", "Empresa no encontrada");
  }

  const location = await prisma.location.findFirst({
    where: { id: input.locationId, deletedAt: null },
  });
  if (!location) {
    throw new AppError(
      400,
      "validation_error",
      "Lugar de trabajo no encontrado",
    );
  }
  if (location.businessId !== input.businessId) {
    throw new AppError(
      400,
      "validation_error",
      "El lugar de trabajo no pertenece a la empresa",
    );
  }

  if (input.areaId) {
    const area = await prisma.area.findFirst({
      where: { id: input.areaId, deletedAt: null },
    });
    if (!area) {
      throw new AppError(400, "validation_error", "Área no encontrada");
    }
    if (area.businessId !== input.businessId) {
      throw new AppError(
        400,
        "validation_error",
        "El área no pertenece a la empresa",
      );
    }
    if (area.locationId !== input.locationId) {
      throw new AppError(
        400,
        "validation_error",
        "El área no pertenece al lugar de trabajo",
      );
    }
  }

  if (input.rankId) {
    const rank = await prisma.rank.findFirst({
      where: { id: input.rankId, deletedAt: null },
    });
    if (!rank || rank.businessId !== input.businessId) {
      throw new AppError(
        400,
        "validation_error",
        "Rango no encontrado en la empresa",
      );
    }
  }

  if (input.academicDegreeId) {
    const degree = await prisma.academicDegree.findFirst({
      where: { id: input.academicDegreeId, deletedAt: null },
    });
    if (!degree || degree.businessId !== input.businessId) {
      throw new AppError(
        400,
        "validation_error",
        "Título académico no encontrado en la empresa",
      );
    }
  }

  if (input.competencyCertificateId) {
    const cert = await prisma.competencyCertificate.findFirst({
      where: { id: input.competencyCertificateId, deletedAt: null },
    });
    if (!cert || cert.businessId !== input.businessId) {
      throw new AppError(
        400,
        "validation_error",
        "Certificado de competencia no encontrado en la empresa",
      );
    }
  }

  if (input.userId) {
    const user = await prisma.user.findFirst({
      where: { id: input.userId, deletedAt: null },
    });
    if (!user) {
      throw new AppError(400, "validation_error", "Usuario no encontrado");
    }
    if (
      user.businessId &&
      user.businessId !== input.businessId &&
      user.internalRol !== "superadmin"
    ) {
      throw new AppError(
        400,
        "validation_error",
        "El usuario no pertenece a la empresa del tripulante",
      );
    }

    const linked = await prisma.crewMember.findFirst({
      where: {
        userId: input.userId,
        deletedAt: null,
        ...(input.excludeCrewId ? { NOT: { id: input.excludeCrewId } } : {}),
      },
    });
    if (linked) {
      throw new AppError(
        409,
        "user_already_linked",
        "Ese usuario ya está vinculado a otro tripulante",
      );
    }
  }
}

/** Mapea error P2002 de índices únicos a AppError legible. */
function mapUniqueViolation(err: unknown): never {
  if (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === "P2002"
  ) {
    const target = err.meta?.target;
    const fields = Array.isArray(target)
      ? target.join(",")
      : String(target ?? "");
    if (fields.includes("run") || fields.includes("business_run")) {
      throw new AppError(
        409,
        "duplicate_run",
        "El RUN ya existe en esta empresa",
      );
    }
    if (fields.includes("email") || fields.includes("business_email")) {
      throw new AppError(
        409,
        "duplicate_email",
        "El correo ya existe en esta empresa",
      );
    }
    if (fields.includes("user_id")) {
      throw new AppError(
        409,
        "user_already_linked",
        "Ese usuario ya está vinculado a otro tripulante",
      );
    }
    throw new AppError(409, "duplicate", "Registro duplicado");
  }
  throw err;
}

/** Lista tripulantes paginados. */
export async function listCrewMembers(
  actor: Actor,
  query: ListCrewMembersQuery,
): Promise<{
  items: CrewMemberResponse[];
  total: number;
  page: number;
  limit: number;
}> {
  const where = listWhere(actor, query);
  const skip = (query.page - 1) * query.limit;

  const [total, rows] = await Promise.all([
    prisma.crewMember.count({ where }),
    prisma.crewMember.findMany({
      where,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      skip,
      take: query.limit,
    }),
  ]);

  const compliance = await computeCourseCompliancePercents(
    rows.map((row) => ({
      id: row.id,
      competencyCertificateId: row.competencyCertificateId,
    })),
  );

  return {
    items: rows.map((row) =>
      toCrewMemberResponse(row, compliance.get(row.id) ?? null),
    ),
    total,
    page: query.page,
    limit: query.limit,
  };
}

/** Detalle por id (scoped). */
export async function getCrewMemberById(
  actor: Actor,
  id: string,
): Promise<CrewMemberResponse> {
  const row = await prisma.crewMember.findFirst({
    where: { id, deletedAt: null },
  });
  if (!row) {
    throw new AppError(
      404,
      "crew_member_not_found",
      "Tripulante no encontrado",
    );
  }
  assertCrewTenantAccess(actor, row);
  return toCrewMemberResponseWithCompliance(row);
}

/**
 * dataScope location: fuerza la nave del actor (no crear/mover a otra).
 */
function resolveScopedLocationId(
  actor: Actor,
  requestedLocationId: string,
): string {
  if (actor.dataScope === "location") {
    if (!actor.locationId) {
      throw new AppError(
        403,
        "forbidden",
        "Tu usuario no tiene una nave asignada",
      );
    }
    if (requestedLocationId !== actor.locationId) {
      throw new AppError(
        403,
        "forbidden",
        "No puedes asignar tripulantes a otra nave",
      );
    }
    return actor.locationId;
  }
  return requestedLocationId;
}

/** Alta de tripulante con validación de FKs. */
export async function createCrewMember(
  actor: Actor,
  body: CreateCrewMemberBody,
): Promise<CrewMemberResponse> {
  const businessId = resolveCreateBusinessId(actor, body);
  const locationId = resolveScopedLocationId(actor, body.locationId);
  const areaId = body.areaId ?? null;
  const rankId = body.rankId ?? null;
  const academicDegreeId = body.academicDegreeId ?? null;
  const competencyCertificateId = body.competencyCertificateId ?? null;
  const userId = body.userId ?? null;

  await assertCrewFks({
    businessId,
    locationId,
    areaId,
    rankId,
    academicDegreeId,
    competencyCertificateId,
    userId,
  });

  try {
    const row = await prisma.crewMember.create({
      data: {
        run: body.run.trim(),
        firstName: body.firstName,
        lastName: body.lastName,
        email: body.email,
        birthDate: body.birthDate ? new Date(body.birthDate) : null,
        nationality: body.nationality ?? null,
        phone: body.phone ?? null,
        direction: body.direction ?? null,
        observation: body.observation ?? null,
        boardingBookValidUntil: new Date(body.boardingBookValidUntil),
        businessId,
        locationId,
        areaId,
        rankId,
        academicDegreeId,
        competencyCertificateId,
        userId,
        state: body.state ?? true,
      },
    });
    // Auto A: si nace con título, carga cursos del título como pending.
    if (competencyCertificateId) {
      await assignCertificateCoursesToCrewMember(
        row.id,
        competencyCertificateId,
      );
    }
    return toCrewMemberResponseWithCompliance(row);
  } catch (err) {
    mapUniqueViolation(err);
  }
}

/**
 * Compara dos fechas opcionales por instante (ISO / Date / null).
 * Evita marcar boardingBookValidUntil como cambiado por reenvío del form.
 */
function sameOptionalInstant(
  a: Date | null,
  bIso: string | null | undefined,
): boolean {
  if (bIso === undefined) return true;
  if (a === null && (bIso === null || bIso === "")) return true;
  if (a === null || bIso === null || bIso === "") return false;
  return a.getTime() === new Date(bIso).getTime();
}

/** Nave anterior y nueva, solo si el PATCH cambió locationId. */
export type CrewLocationChange = {
  fromLocationId: string;
  fromLocationName: string;
  toLocationId: string;
  toLocationName: string;
};

/** Título marítimo anterior y nuevo, solo si el PATCH cambió competencyCertificateId. */
export type CrewCertificateChange = {
  fromCertificateId: string | null;
  fromCertificateName: string;
  toCertificateId: string | null;
  toCertificateName: string;
};

/** Cargo anterior y nuevo, solo si el PATCH cambió rankId. */
export type CrewRankChange = {
  fromRankId: string | null;
  fromRankName: string;
  toRankId: string | null;
  toRankName: string;
};

/** Resultado de PATCH ficha: crew + cambios que la bitácora debe registrar. */
export type UpdateCrewMemberResult = {
  crew: CrewMemberResponse;
  changedFields: string[];
  /** null si la nave no cambió. */
  locationChange: CrewLocationChange | null;
  /** null si el título marítimo no cambió. */
  certificateChange: CrewCertificateChange | null;
  /** null si el cargo no cambió. */
  rankChange: CrewRankChange | null;
};

/** Texto de bitácora cuando el tripulante no tenía título. */
const EMPTY_CERTIFICATE_LABEL = "Sin título";
/** Texto de bitácora cuando el tripulante no tenía cargo. */
const EMPTY_RANK_LABEL = "Sin cargo";

/**
 * Nombre actual de un título marítimo.
 * Si el id es null, devuelve "Sin título" para que la bitácora se lea bien.
 */
async function certificateNameOrEmpty(
  certificateId: string | null,
): Promise<string> {
  if (!certificateId) {
    return EMPTY_CERTIFICATE_LABEL;
  }
  const row = await prisma.competencyCertificate.findFirst({
    where: { id: certificateId },
    select: { name: true },
  });
  return row?.name ?? certificateId;
}

/**
 * Nombre actual de un cargo.
 * Si el id es null, devuelve "Sin cargo" para que la bitácora se lea bien.
 */
async function rankNameOrEmpty(rankId: string | null): Promise<string> {
  if (!rankId) {
    return EMPTY_RANK_LABEL;
  }
  const row = await prisma.rank.findFirst({
    where: { id: rankId },
    select: { name: true },
  });
  return row?.name ?? rankId;
}

/** Actualiza ficha; admin no mueve a otra empresa. */
export async function updateCrewMember(
  actor: Actor,
  id: string,
  body: UpdateCrewMemberBody,
): Promise<UpdateCrewMemberResult> {
  const existing = await prisma.crewMember.findFirst({
    where: { id, deletedAt: null },
  });
  if (!existing) {
    throw new AppError(
      404,
      "crew_member_not_found",
      "Tripulante no encontrado",
    );
  }
  assertCrewTenantAccess(actor, existing);

  if (body.businessId !== undefined && actor.internalRol !== "superadmin") {
    if (body.businessId !== actor.businessId) {
      throw new AppError(
        403,
        "forbidden",
        "No puedes mover el tripulante a otra empresa",
      );
    }
  }

  const nextBusinessId = body.businessId ?? existing.businessId;
  const nextLocationId = resolveScopedLocationId(
    actor,
    body.locationId ?? existing.locationId,
  );
  const nextAreaId = body.areaId !== undefined ? body.areaId : existing.areaId;
  const nextRankId = body.rankId !== undefined ? body.rankId : existing.rankId;
  const nextDegreeId =
    body.academicDegreeId !== undefined
      ? body.academicDegreeId
      : existing.academicDegreeId;
  const nextCertId =
    body.competencyCertificateId !== undefined
      ? body.competencyCertificateId
      : existing.competencyCertificateId;
  const nextUserId = body.userId !== undefined ? body.userId : existing.userId;

  await assertCrewFks({
    businessId: nextBusinessId,
    locationId: nextLocationId,
    areaId: nextAreaId,
    rankId: nextRankId,
    academicDegreeId: nextDegreeId,
    competencyCertificateId: nextCertId,
    userId: nextUserId,
    excludeCrewId: existing.id,
  });

  const data: Prisma.CrewMemberUpdateInput = {};
  /** Solo claves cuyo valor efectivo difiere (no el body completo). */
  const changedFields: string[] = [];

  if (body.run !== undefined) {
    const next = body.run.trim();
    if (next !== existing.run) {
      data.run = next;
      changedFields.push("run");
    }
  }
  if (body.firstName !== undefined && body.firstName !== existing.firstName) {
    data.firstName = body.firstName;
    changedFields.push("firstName");
  }
  if (body.lastName !== undefined && body.lastName !== existing.lastName) {
    data.lastName = body.lastName;
    changedFields.push("lastName");
  }
  if (body.email !== undefined && body.email !== existing.email) {
    data.email = body.email;
    changedFields.push("email");
  }
  if (body.birthDate !== undefined) {
    const next = body.birthDate ? new Date(body.birthDate) : null;
    if (!sameOptionalInstant(existing.birthDate, body.birthDate)) {
      data.birthDate = next;
      changedFields.push("birthDate");
    }
  }
  if (
    body.nationality !== undefined &&
    (body.nationality ?? null) !== (existing.nationality ?? null)
  ) {
    data.nationality = body.nationality;
    changedFields.push("nationality");
  }
  if (
    body.phone !== undefined &&
    (body.phone ?? null) !== (existing.phone ?? null)
  ) {
    data.phone = body.phone;
    changedFields.push("phone");
  }
  if (
    body.direction !== undefined &&
    (body.direction ?? null) !== (existing.direction ?? null)
  ) {
    data.direction = body.direction;
    changedFields.push("direction");
  }
  if (
    body.observation !== undefined &&
    (body.observation ?? null) !== (existing.observation ?? null)
  ) {
    data.observation = body.observation;
    changedFields.push("observation");
  }
  if (body.boardingBookValidUntil !== undefined) {
    if (
      !sameOptionalInstant(
        existing.boardingBookValidUntil,
        body.boardingBookValidUntil,
      )
    ) {
      data.boardingBookValidUntil = new Date(body.boardingBookValidUntil);
      changedFields.push("boardingBookValidUntil");
    }
  }
  if (body.state !== undefined && body.state !== existing.state) {
    data.state = body.state;
    changedFields.push("state");
  }

  if (nextBusinessId !== existing.businessId) {
    data.business = { connect: { id: nextBusinessId } };
    changedFields.push("businessId");
  }
  if (nextLocationId !== existing.locationId) {
    data.location = { connect: { id: nextLocationId } };
    changedFields.push("locationId");
  }
  if (
    body.areaId !== undefined &&
    (body.areaId ?? null) !== (existing.areaId ?? null)
  ) {
    data.area =
      body.areaId === null
        ? { disconnect: true }
        : { connect: { id: body.areaId } };
    changedFields.push("areaId");
  }
  if (
    body.rankId !== undefined &&
    (body.rankId ?? null) !== (existing.rankId ?? null)
  ) {
    data.rank =
      body.rankId === null
        ? { disconnect: true }
        : { connect: { id: body.rankId } };
    changedFields.push("rankId");
  }
  if (
    body.academicDegreeId !== undefined &&
    (body.academicDegreeId ?? null) !== (existing.academicDegreeId ?? null)
  ) {
    data.academicDegree =
      body.academicDegreeId === null
        ? { disconnect: true }
        : { connect: { id: body.academicDegreeId } };
    changedFields.push("academicDegreeId");
  }
  if (
    body.competencyCertificateId !== undefined &&
    (body.competencyCertificateId ?? null) !==
      (existing.competencyCertificateId ?? null)
  ) {
    data.competencyCertificate =
      body.competencyCertificateId === null
        ? { disconnect: true }
        : { connect: { id: body.competencyCertificateId } };
    changedFields.push("competencyCertificateId");
  }
  if (
    body.userId !== undefined &&
    (body.userId ?? null) !== (existing.userId ?? null)
  ) {
    data.user =
      body.userId === null
        ? { disconnect: true }
        : { connect: { id: body.userId } };
    changedFields.push("userId");
  }

  const certificateChanged = changedFields.includes("competencyCertificateId");

  try {
    // Sin cambios efectivos: no escribe ni dispara reconcile.
    if (changedFields.length === 0) {
      return {
        crew: await toCrewMemberResponseWithCompliance(existing),
        changedFields: [],
        locationChange: null,
        certificateChange: null,
        rankChange: null,
      };
    }
    const updated = await prisma.crewMember.update({
      where: { id },
      data,
    });
    // Auto A: al cambiar título, quita gestionados del anterior y crea del nuevo.
    if (certificateChanged) {
      await reconcileCrewMemberCertificateCourses(updated.id, nextCertId);
    }

    // Si cambió la nave, guardamos nombres de ahora: la bitácora no debe depender
    // de cómo se llame la nave meses después.
    let locationChange: CrewLocationChange | null = null;
    if (changedFields.includes("locationId")) {
      const [fromLocation, toLocation] = await Promise.all([
        prisma.location.findFirst({
          where: { id: existing.locationId },
          select: { id: true, name: true },
        }),
        prisma.location.findFirst({
          where: { id: nextLocationId },
          select: { id: true, name: true },
        }),
      ]);
      locationChange = {
        fromLocationId: existing.locationId,
        fromLocationName: fromLocation?.name ?? existing.locationId,
        toLocationId: nextLocationId,
        toLocationName: toLocation?.name ?? nextLocationId,
      };
    }

    // Título marítimo: nombres de ahora, para no depender de un rename futuro.
    let certificateChange: CrewCertificateChange | null = null;
    if (changedFields.includes("competencyCertificateId")) {
      const [fromCertificateName, toCertificateName] = await Promise.all([
        certificateNameOrEmpty(existing.competencyCertificateId),
        certificateNameOrEmpty(nextCertId),
      ]);
      certificateChange = {
        fromCertificateId: existing.competencyCertificateId,
        fromCertificateName,
        toCertificateId: nextCertId,
        toCertificateName,
      };
    }

    // Cargo: mismo criterio que el título, evento propio en la bitácora.
    let rankChange: CrewRankChange | null = null;
    if (changedFields.includes("rankId")) {
      const [fromRankName, toRankName] = await Promise.all([
        rankNameOrEmpty(existing.rankId),
        rankNameOrEmpty(nextRankId),
      ]);
      rankChange = {
        fromRankId: existing.rankId,
        fromRankName,
        toRankId: nextRankId,
        toRankName,
      };
    }

    return {
      crew: await toCrewMemberResponseWithCompliance(updated),
      changedFields,
      locationChange,
      certificateChange,
      rankChange,
    };
  } catch (err) {
    mapUniqueViolation(err);
  }
}

/**
 * Soft delete de tripulante.
 * Desvincula userId; si el usuario vinculado es User/Colaborador,
 * lo desactiva (state=false + tokenVersion++) para que no siga entrando.
 * No toca admin/rrhh/otros roles ni borra la fila de users.
 */
export async function deleteCrewMemberById(
  actor: Actor,
  id: string,
): Promise<CrewMemberResponse> {
  const existing = await prisma.crewMember.findFirst({
    where: { id, deletedAt: null },
  });
  if (!existing) {
    throw new AppError(
      404,
      "crew_member_not_found",
      "Tripulante no encontrado",
    );
  }
  assertCrewTenantAccess(actor, existing);

  const linkedUserId = existing.userId;

  const deleted = await prisma.$transaction(async (tx) => {
    const row = await tx.crewMember.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        state: false,
        user: { disconnect: true },
      },
    });

    if (linkedUserId) {
      const linked = await tx.user.findFirst({
        where: { id: linkedUserId, deletedAt: null },
        select: { id: true, internalRol: true },
      });
      // Solo cuentas de nave (Acceso); no desactivar admin u otros roles.
      if (
        linked &&
        ACCESS_ROLE_KEYS.includes(linked.internalRol as AccessRoleKey)
      ) {
        await tx.user.update({
          where: { id: linked.id },
          data: {
            state: false,
            tokenVersion: { increment: 1 },
          },
        });
      }
    }

    return row;
  });

  return toCrewMemberResponse(deleted);
}

/** Etiqueta corta del dataScope para UI Acceso. */
function dataScopeLabel(scope: RoleDataScope | null | undefined): string {
  switch (scope) {
    case "all":
      return "Sistema";
    case "business":
      return "Empresa";
    case "location":
      return "Nave / lugar";
    case "area":
      return "Área";
    case "self":
      return "Propio";
    default:
      return "—";
  }
}

/**
 * Serializa el estado Acceso a partir del tripulante + usuario vinculado.
 * Si no hay userId, linked=false (empty state D44b).
 */
async function toCrewAccessResponse(
  crew: CrewMember,
): Promise<CrewAccessResponse> {
  if (!crew.userId) {
    return {
      linked: false,
      invitePending: false,
      scopeSummary: null,
      user: null,
    };
  }

  const user = await prisma.user.findFirst({
    where: { id: crew.userId, deletedAt: null },
    include: {
      role: true,
      location: { select: { id: true, name: true } },
    },
  });

  // FK huérfana: tratar como no vinculado para no romper la ficha.
  if (!user) {
    return {
      linked: false,
      invitePending: false,
      scopeSummary: null,
      user: null,
    };
  }

  const roleKey = user.role?.key ?? null;
  const roleName = user.role?.name ?? null;
  const dataScope = user.role?.dataScope ?? null;
  const locationName = user.location?.name ?? null;
  const scopeParts = [
    roleName ?? user.internalRol,
    locationName ?? dataScopeLabel(dataScope),
  ].filter(Boolean);
  const scopeSummary = scopeParts.join(" · ") || null;

  return {
    linked: true,
    invitePending: !user.confirmed,
    scopeSummary,
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      run: user.run,
      internalRol: user.internalRol,
      roleKey,
      roleName,
      dataScope,
      locationId: user.locationId,
      locationName,
      lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
      confirmed: user.confirmed,
      state: user.state,
    },
  };
}

/** Carga tripulante activo con chequeo de tenant; 404 si no existe o sin acceso. */
async function loadCrewForAccess(
  actor: Actor,
  crewMemberId: string,
): Promise<CrewMember> {
  const crew = await prisma.crewMember.findFirst({
    where: { id: crewMemberId, deletedAt: null },
  });
  if (!crew) {
    throw new AppError(
      404,
      "crew_member_not_found",
      "Tripulante no encontrado",
    );
  }
  assertCrewTenantAccess(actor, crew);
  return crew;
}

/** Resuelve el Role de sistema user|colaborador por key. */
async function resolveAccessRole(roleKey: AccessRoleKey) {
  const role = await prisma.role.findFirst({
    where: { key: roleKey, deletedAt: null, state: true },
  });
  if (!role) {
    throw new AppError(
      500,
      "role_missing",
      `Rol de sistema "${roleKey}" no encontrado`,
    );
  }
  return role;
}

/**
 * Username a partir del local-part del email; asegura unicidad con sufijo.
 * Solo [a-z0-9._-] para no chocar con validaciones de alta admin.
 */
async function uniqueUsernameFromEmail(email: string): Promise<string> {
  const local = email.split("@")[0] ?? "user";
  const base =
    local
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "")
      .slice(0, 24) || "user";

  for (let i = 0; i < 8; i += 1) {
    const candidate = i === 0 ? base : `${base}${i}`;
    const taken = await prisma.user.findFirst({
      where: { username: candidate, deletedAt: null },
      select: { id: true },
    });
    if (!taken) return candidate;
  }

  // Último recurso: base + hex corto.
  return `${base}${randomBytes(3).toString("hex")}`;
}

/** Contraseña temporal fuerte; el usuario la cambia con el enlace de invitación. */
function generateInvitePassword(): string {
  // Prefijo fijo cumple mayúscula/minúscula/número; el hex aporta entropía.
  return `Wave${randomBytes(9).toString("hex")}9a`;
}

/** GET Acceso: estado de vinculación tripulante ↔ usuario. */
export async function getCrewMemberAccess(
  actor: Actor,
  crewMemberId: string,
): Promise<CrewAccessResponse> {
  const crew = await loadCrewForAccess(actor, crewMemberId);
  return toCrewAccessResponse(crew);
}

/**
 * POST Acceso: otorga acceso al portal (Figma D45).
 * - Si el email ya tiene usuario en la empresa → vincula (1:1).
 * - Si no → crea usuario confirmed=false, rol User/Colaborador, envía reset.
 */
export async function grantCrewMemberAccess(
  actor: Actor,
  crewMemberId: string,
  body: GrantCrewMemberAccessBody,
): Promise<CrewAccessResponse> {
  const crew = await loadCrewForAccess(actor, crewMemberId);

  if (crew.userId) {
    throw new AppError(
      409,
      "already_linked",
      "Este tripulante ya tiene una cuenta vinculada",
    );
  }

  const email = (body.email ?? crew.email).trim().toLowerCase();
  const roleKey = (body.roleKey ?? "user") as AccessRoleKey;
  const role = await resolveAccessRole(roleKey);

  const existing = await prisma.user.findFirst({
    where: { email, deletedAt: null },
  });

  if (existing) {
    // No vincular cuentas de otra empresa ni superadmin.
    if (
      existing.internalRol === "superadmin" ||
      (existing.businessId && existing.businessId !== crew.businessId)
    ) {
      throw new AppError(
        409,
        "email_other_tenant",
        "Ese correo ya pertenece a un usuario de otra empresa",
      );
    }

    const linkedElsewhere = await prisma.crewMember.findFirst({
      where: { userId: existing.id, deletedAt: null },
      select: { id: true },
    });
    if (linkedElsewhere) {
      throw new AppError(
        409,
        "user_already_linked",
        "Ese usuario ya está vinculado a otro tripulante",
      );
    }

    // Alinea tenant/rol de nave si faltaba; no pisa un rol admin existente.
    const canDowngradeToAccessRole = ACCESS_ROLE_KEYS.includes(
      existing.internalRol as AccessRoleKey,
    );

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: existing.id },
        data: {
          businessId: existing.businessId ?? crew.businessId,
          locationId: existing.locationId ?? crew.locationId,
          ...(canDowngradeToAccessRole
            ? { roleId: role.id, internalRol: role.key }
            : {}),
        },
      });
      await tx.crewMember.update({
        where: { id: crew.id },
        data: { userId: existing.id },
      });
    });

    // Si aún no confirmó, reenvía el enlace de clave.
    if (!existing.confirmed) {
      await requestPasswordReset(existing.email);
    }

    const updated = await prisma.crewMember.findFirstOrThrow({
      where: { id: crew.id },
    });
    return toCrewAccessResponse(updated);
  }

  // Alta nueva: RUN del tripulante no puede estar ya en users.
  const runTaken = await prisma.user.findFirst({
    where: { run: crew.run, deletedAt: null },
    select: { id: true },
  });
  if (runTaken) {
    throw new AppError(
      409,
      "duplicate_run",
      "Ya existe un usuario con el RUN de este tripulante",
    );
  }

  const username = await uniqueUsernameFromEmail(email);
  const passwordHash = await hashPassword(generateInvitePassword());

  await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email,
        username,
        passwordHash,
        firstName: crew.firstName,
        lastName: crew.lastName,
        run: crew.run,
        confirmed: false,
        state: true,
        internalRol: role.key,
        roleId: role.id,
        businessId: crew.businessId,
        locationId: crew.locationId,
        areaId: crew.areaId,
      },
    });
    await tx.crewMember.update({
      where: { id: crew.id },
      data: { userId: created.id },
    });
  });

  await requestPasswordReset(email);

  const updated = await prisma.crewMember.findFirstOrThrow({
    where: { id: crew.id },
  });
  return toCrewAccessResponse(updated);
}

/**
 * PATCH Acceso: cambia rol User ↔ Colaborador (Figma D46).
 * Solo aplica si ya hay cuenta vinculada.
 */
export async function changeCrewMemberAccessRole(
  actor: Actor,
  crewMemberId: string,
  body: ChangeCrewMemberAccessRoleBody,
): Promise<CrewAccessResponse> {
  const crew = await loadCrewForAccess(actor, crewMemberId);

  if (!crew.userId) {
    throw new AppError(
      400,
      "not_linked",
      "Este tripulante no tiene cuenta vinculada",
    );
  }

  const user = await prisma.user.findFirst({
    where: { id: crew.userId, deletedAt: null },
  });
  if (!user) {
    throw new AppError(
      404,
      "user_not_found",
      "Usuario vinculado no encontrado",
    );
  }

  // Solo se puede rotar entre user y colaborador (no admin/rrhh/…).
  if (!ACCESS_ROLE_KEYS.includes(user.internalRol as AccessRoleKey)) {
    throw new AppError(
      400,
      "role_not_swappable",
      "Solo se puede cambiar el rol entre User y Colaborador",
    );
  }

  const role = await resolveAccessRole(body.roleKey);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      roleId: role.id,
      internalRol: role.key,
      // Colaborador/User operan a nivel nave: alinea location al tripulante.
      locationId: user.locationId ?? crew.locationId,
    },
  });

  return toCrewAccessResponse(crew);
}

/**
 * DELETE Acceso: desvincula la cuenta (Figma D44m).
 * No borra ni desactiva el usuario; solo quita crew.userId.
 */
export async function revokeCrewMemberAccess(
  actor: Actor,
  crewMemberId: string,
): Promise<CrewAccessResponse> {
  const crew = await loadCrewForAccess(actor, crewMemberId);

  if (!crew.userId) {
    throw new AppError(
      400,
      "not_linked",
      "Este tripulante no tiene cuenta vinculada",
    );
  }

  const updated = await prisma.crewMember.update({
    where: { id: crew.id },
    data: { user: { disconnect: true } },
  });

  return toCrewAccessResponse(updated);
}

/** Categoría de timeline (sin "all"). */
type CrewHistoryCategory = Exclude<
  ListCrewMemberHistoryQuery["category"],
  "all" | undefined
>;

/** Lee un texto de metadata; null si no vino o está vacío. */
function metadataString(
  meta: Record<string, unknown>,
  key: string,
): string | null {
  const value = meta[key];
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Arma "De A a B" cuando hay valor anterior y nuevo; si no, deja el detalle viejo. */
function fromToDetail(
  fromName: string | null,
  toName: string | null,
  fallback: string | null,
): string | null {
  if (fromName && toName) {
    return `De ${fromName} a ${toName}`;
  }
  return fallback;
}

/**
 * Mapea action/resource/metadata → categoría e ítem legible.
 * canDelete indica si quien consulta puede quitar el evento.
 */
function mapCrewAuditEvent(row: {
  id: string;
  action: string;
  resource: string;
  targetLabel: string | null;
  actorUsername: string | null;
  actorEmail: string | null;
  success: boolean;
  metadata: unknown;
  createdAt: Date;
}, canDelete: boolean): CrewHistoryItem | null {
  const meta =
    row.metadata &&
    typeof row.metadata === "object" &&
    !Array.isArray(row.metadata)
      ? (row.metadata as Record<string, unknown>)
      : {};
  const fields = Array.isArray(meta.fields) ? meta.fields.map(String) : [];
  const actor = row.actorUsername || row.actorEmail || null;

  let category: CrewHistoryCategory = "contract";
  let categoryLabel = "Contrato";
  let title = row.targetLabel?.trim() || "Evento de ficha";
  let statusLabel: string | null = row.success ? "OK" : "Error";
  let statusTone: CrewHistoryItem["statusTone"] = row.success
    ? "success"
    : "danger";

  const metaKind = typeof meta.kind === "string" ? meta.kind : null;

  // Alta/baja de log entries ya viven en crew_member_log_entries (evitar duplicar).
  if (metaKind === "crew_member_log_entry") {
    return null;
  }

  // Capacitaciones Prevención asignadas a la ficha (audit con kind en metadata).
  if (
    metaKind === "crew_member_training" ||
    metaKind === "crew_member_training_evidence"
  ) {
    category = "course";
    categoryLabel = "Capacitación";
    const label = row.targetLabel ? `: ${row.targetLabel}` : "";
    if (metaKind === "crew_member_training_evidence") {
      title = `Evidencia de capacitación${label}`;
    } else if (row.action === "CREATE") {
      title = `Capacitación asignada${label}`;
    } else if (row.action === "UPDATE") {
      title = `Capacitación actualizada${label}`;
    } else if (row.action === "DELETE") {
      title = `Capacitación quitada${label}`;
    } else {
      title = `Capacitación${label}`;
    }
    statusTone = "info";
    statusLabel = "Capacitación";
  } else if (row.resource === "crewMemberCourse") {
    category = "course";
    categoryLabel = "Curso";
    if (row.action === "CREATE")
      title = `Curso asignado${row.targetLabel ? `: ${row.targetLabel}` : ""}`;
    else if (row.action === "UPDATE")
      title = `Curso actualizado${row.targetLabel ? `: ${row.targetLabel}` : ""}`;
    else if (row.action === "DELETE")
      title = `Curso eliminado${row.targetLabel ? `: ${row.targetLabel}` : ""}`;
    statusTone = "info";
    statusLabel = "Curso";
  } else if (row.action === "CREATE" && row.resource === "crewMember") {
    category = "contract";
    categoryLabel = "Ingreso";
    title = "Ingreso al sistema";
    statusLabel = "Ingreso";
    statusTone = "success";
  } else if (
    metaKind === "crew_location_change" ||
    fields.includes("locationId")
  ) {
    category = "boarding";
    categoryLabel = "Embarque";
    title = "Cambio de nave / ubicación";
    statusLabel = "Embarque";
    statusTone = "info";
  } else if (metaKind === "crew_certificate_change") {
    category = "contract";
    categoryLabel = "Contrato";
    title = "Cambio de título marítimo";
    statusLabel = "Título";
    statusTone = "info";
  } else if (metaKind === "crew_rank_change") {
    category = "contract";
    categoryLabel = "Contrato";
    title = "Cambio de cargo";
    statusLabel = "Cargo";
    statusTone = "info";
  } else if (fields.includes("observation")) {
    category = "observation";
    categoryLabel = "Observación";
    title = "Observación de ficha actualizada";
    statusLabel = "Observación";
    statusTone = "warning";
  } else if (row.action === "UPDATE") {
    category = "contract";
    categoryLabel = "Contrato";
    title = "Datos de ficha actualizados";
    if (fields.length > 0) {
      title = `Actualización: ${fields.slice(0, 4).join(", ")}`;
    }
    statusLabel = "Actualización";
    statusTone = "neutral";
  } else if (row.action === "DELETE") {
    category = "contract";
    categoryLabel = "Contrato";
    title = "Tripulante desactivado";
    statusLabel = "Baja";
    statusTone = "danger";
  }

  // Eventos viejos no tienen nombres: se deja el nombre del tripulante como hasta ahora.
  let detail = row.targetLabel;
  if (metaKind === "crew_location_change") {
    detail = fromToDetail(
      metadataString(meta, "fromLocationName"),
      metadataString(meta, "toLocationName"),
      row.targetLabel,
    );
  } else if (metaKind === "crew_certificate_change") {
    detail = fromToDetail(
      metadataString(meta, "fromCertificateName"),
      metadataString(meta, "toCertificateName"),
      row.targetLabel,
    );
  } else if (metaKind === "crew_rank_change") {
    detail = fromToDetail(
      metadataString(meta, "fromRankName"),
      metadataString(meta, "toRankName"),
      row.targetLabel,
    );
  }

  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    title,
    detail,
    category,
    categoryLabel,
    statusLabel,
    statusTone,
    actor,
    attachmentName: null,
    source: "audit",
    canDelete,
    canEdit: false,
  };
}

/** Etiquetas UI por kind de entrada manual. */
const LOG_ENTRY_LABELS: Record<
  "observation" | "sanction" | "boarding" | "training",
  {
    categoryLabel: string;
    title: string;
    statusLabel: string;
    statusTone: CrewHistoryItem["statusTone"];
  }
> = {
  observation: {
    categoryLabel: "Observación",
    title: "Observación",
    statusLabel: "Observación",
    statusTone: "warning",
  },
  sanction: {
    categoryLabel: "Amonestación",
    title: "Amonestación",
    statusLabel: "Amonestación",
    statusTone: "warning",
  },
  boarding: {
    categoryLabel: "Embarque",
    title: "Embarque",
    statusLabel: "Embarque",
    statusTone: "info",
  },
  training: {
    categoryLabel: "Capacitación",
    title: "Capacitación",
    statusLabel: "Completada",
    statusTone: "success",
  },
};

/** Serializa fila de log entry → contrato API. */
function toLogEntryResponse(row: {
  id: string;
  crewMemberId: string;
  kind: "observation" | "sanction" | "boarding" | "training";
  note: string;
  occurredAt: Date;
  documentId: string | null;
  createdById: string | null;
  createdAt: Date;
  updatedAt: Date;
}): CrewMemberLogEntryResponse {
  return {
    id: row.id,
    crewMemberId: row.crewMemberId,
    kind: row.kind,
    note: row.note,
    occurredAt: row.occurredAt.toISOString(),
    documentId: row.documentId,
    createdById: row.createdById,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** POST entrada manual de bitácora (observación / amonestación / embarque). */
export async function createCrewMemberLogEntry(
  actor: Actor,
  crewMemberId: string,
  body: CreateCrewMemberLogEntryBody,
): Promise<CrewMemberLogEntryResponse> {
  const crew = await getCrewMemberById(actor, crewMemberId);
  await assertCrewLogPermission(actor, crew.businessId, PERMISSION_ACTION.CREATE);

  const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();

  /** Adjunto: crea doc del expediente y lo vincula (solo sanction, validado en Zod). */
  let documentId: string | null = null;
  if (body.attachment && body.kind === "sanction") {
    const doc = await createCrewMemberDocument(actor, crewMemberId, {
      documentTypeId: body.attachment.documentTypeId,
      fileName: body.attachment.fileName,
      mimeType: body.attachment.mimeType,
      contentBase64: body.attachment.contentBase64,
      expiresAt: body.attachment.expiresAt,
      sourceModule: "crew",
    });
    documentId = doc.id;
  }

  const row = await prisma.crewMemberLogEntry.create({
    data: {
      crewMemberId,
      kind: body.kind,
      note: body.note.trim(),
      occurredAt,
      createdById: actor.id,
      documentId,
    },
  });

  return toLogEntryResponse(row);
}

/** metadata.kind de la marca que oculta un evento automático de la bitácora. */
const HIDDEN_HISTORY_EVENT_KIND = "crew_history_event_hidden";


/** Superadmin y Administrador (en su empresa) tienen acceso total a la bitácora. */
function hasFullCrewLogAccess(actor: Actor, crewBusinessId: string): boolean {
  return (
    actor.internalRol === SYSTEM_ROLE_KEY.SUPERADMIN ||
    (actor.internalRol === SYSTEM_ROLE_KEY.ADMIN &&
      actor.businessId === crewBusinessId)
  );
}

/** Exige una acción de la bitácora; los administradores pasan siempre. */
async function assertCrewLogPermission(
  actor: Actor,
  crewBusinessId: string,
  action: string,
): Promise<void> {
  if (hasFullCrewLogAccess(actor, crewBusinessId)) return;
  const allowed = await actorHasPermission(
    actor,
    PERMISSION_RESOURCE.EMBARCADOS_LOG,
    action,
  );
  if (!allowed) {
    throw new AppError(403, "forbidden", "No tienes permiso para esta acción");
  }
}

/** Alcance del usuario para editar o eliminar en la bitácora de un tripulante. */
type CrewLogAccess = {
  /** Superadmin o Administrador: cualquier evento. */
  any: boolean;
  /** Resto con el check de Roles: solo sus entradas manuales. */
  own: boolean;
};

/** Resuelve el alcance del usuario para una acción (editar o eliminar). */
async function resolveCrewLogAccess(
  actor: Actor,
  crewBusinessId: string,
  action: string,
): Promise<CrewLogAccess> {
  if (hasFullCrewLogAccess(actor, crewBusinessId)) {
    return { any: true, own: true };
  }
  const own = await actorHasPermission(
    actor,
    PERMISSION_RESOURCE.EMBARCADOS_LOG,
    action,
  );
  return { any: false, own };
}

/** Indica si el alcance cubre una entrada de bitácora. */
function canManageLogEntry(
  access: CrewLogAccess,
  actorId: string,
  entry: { kind: string; createdById: string | null },
): boolean {
  if (access.any) return true;
  // training lo genera una sesión de capacitación: no es una entrada manual.
  return (
    access.own && entry.kind !== "training" && entry.createdById === actorId
  );
}

/** Solo se editan entradas manuales, también para administradores. */
function canEditLogEntry(
  access: CrewLogAccess,
  actorId: string,
  entry: { kind: string; createdById: string | null },
): boolean {
  return entry.kind !== "training" && canManageLogEntry(access, actorId, entry);
}

/**
 * Corrige tipo, nota o fecha de una entrada manual.
 * Devuelve también los valores anteriores para dejarlos en auditoría.
 */
export async function updateCrewMemberLogEntry(
  actor: Actor,
  crewMemberId: string,
  entryId: string,
  body: UpdateCrewMemberLogEntryBody,
): Promise<{
  entry: CrewMemberLogEntryResponse;
  previous: CrewMemberLogEntryResponse;
}> {
  const crew = await getCrewMemberById(actor, crewMemberId);
  const access = await resolveCrewLogAccess(
    actor,
    crew.businessId,
    PERMISSION_ACTION.UPDATE,
  );
  if (!access.any && !access.own) {
    throw new AppError(403, "forbidden", "No tienes permiso para esta acción");
  }

  const existing = await prisma.crewMemberLogEntry.findFirst({
    where: { id: entryId, crewMemberId, deletedAt: null },
    include: { document: { select: { deletedAt: true } } },
  });
  if (!existing) {
    throw new AppError(
      404,
      "log_entry_not_found",
      "Entrada de bitácora no encontrada",
    );
  }
  if (!canEditLogEntry(access, actor.id, existing)) {
    throw new AppError(
      403,
      "forbidden",
      existing.kind === "training"
        ? "Las entradas generadas por capacitaciones no se pueden editar"
        : "Solo puedes editar las entradas que creaste",
    );
  }
  // Misma regla que al crear: el adjunto solo existe en amonestaciones.
  const hasAttachment = existing.document && !existing.document.deletedAt;
  if (hasAttachment && body.kind && body.kind !== "sanction") {
    throw new AppError(
      400,
      "validation_error",
      "Una amonestación con adjunto no puede cambiar de tipo",
    );
  }

  const row = await prisma.crewMemberLogEntry.update({
    where: { id: existing.id },
    data: {
      kind: body.kind,
      note: body.note,
      occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
    },
  });

  return {
    entry: toLogEntryResponse(row),
    previous: toLogEntryResponse(existing),
  };
}

/** Soft delete de una entrada manual de bitácora. */
export async function deleteCrewMemberLogEntry(
  actor: Actor,
  crewMemberId: string,
  entryId: string,
): Promise<CrewMemberLogEntryResponse> {
  const crew = await getCrewMemberById(actor, crewMemberId);
  const access = await resolveCrewLogAccess(
    actor,
    crew.businessId,
    PERMISSION_ACTION.DEACTIVATE,
  );
  if (!access.any && !access.own) {
    throw new AppError(403, "forbidden", "No tienes permiso para esta acción");
  }

  const existing = await prisma.crewMemberLogEntry.findFirst({
    where: { id: entryId, crewMemberId, deletedAt: null },
  });
  if (!existing) {
    throw new AppError(
      404,
      "log_entry_not_found",
      "Entrada de bitácora no encontrada",
    );
  }
  if (!canManageLogEntry(access, actor.id, existing)) {
    throw new AppError(
      403,
      "forbidden",
      "Solo puedes eliminar las entradas que creaste",
    );
  }

  const row = await prisma.crewMemberLogEntry.update({
    where: { id: existing.id },
    data: { deletedAt: new Date() },
  });

  return toLogEntryResponse(row);
}

/** Filtros de activity_logs que alimentan la bitácora de un tripulante. */
async function crewAuditFilters(
  crewMemberId: string,
): Promise<Prisma.ActivityLogWhereInput[]> {
  const courseRows = await prisma.crewMemberCourse.findMany({
    where: { crewMemberId },
    select: { id: true },
  });
  const courseIds = courseRows.map((c) => c.id);

  const orFilters: Prisma.ActivityLogWhereInput[] = [
    { resource: "crewMember", resourceId: crewMemberId },
    // Asignaciones auditadas antes del fix (resource=training + metadata.crewMemberId).
    {
      resource: "training",
      metadata: { path: ["crewMemberId"], equals: crewMemberId },
    },
  ];
  if (courseIds.length > 0) {
    orFilters.push({
      resource: "crewMemberCourse",
      resourceId: { in: courseIds },
    });
  }
  return orFilters;
}

/**
 * Ids que no deben verse en la bitácora: eventos ocultados y sus marcas.
 * La marca vive en activity_logs, así se conserva el registro original.
 */
async function loadHiddenHistoryIds(crewMemberId: string): Promise<{
  auditIds: string[];
  documentIds: string[];
}> {
  const marks = await prisma.activityLog.findMany({
    where: {
      resource: "crewMember",
      resourceId: crewMemberId,
      action: "DELETE",
      metadata: { path: ["kind"], equals: HIDDEN_HISTORY_EVENT_KIND },
    },
    select: { id: true, metadata: true },
  });

  const auditIds: string[] = [];
  const documentIds: string[] = [];
  for (const mark of marks) {
    auditIds.push(mark.id);
    const meta = (mark.metadata ?? {}) as Record<string, unknown>;
    const eventId = metadataString(meta, "eventId");
    if (!eventId) continue;
    if (eventId.startsWith(CREW_HISTORY_DOC_PREFIX)) {
      documentIds.push(eventId.slice(CREW_HISTORY_DOC_PREFIX.length));
    } else {
      auditIds.push(eventId);
    }
  }
  return { auditIds, documentIds };
}

/** Título del evento automático o de documento; null si no está visible en esta bitácora. */
async function findHideableEventTitle(
  crewMemberId: string,
  eventId: string,
): Promise<string | null> {
  const hidden = await loadHiddenHistoryIds(crewMemberId);

  if (eventId.startsWith(CREW_HISTORY_DOC_PREFIX)) {
    const documentId = eventId.slice(CREW_HISTORY_DOC_PREFIX.length);
    if (hidden.documentIds.includes(documentId)) return null;
    const doc = await prisma.crewMemberDocument.findFirst({
      where: { id: documentId, crewMemberId, deletedAt: null },
      include: { documentType: { select: { name: true } } },
    });
    return doc ? `${doc.documentType.name} subido` : null;
  }

  if (hidden.auditIds.includes(eventId)) return null;
  const row = await prisma.activityLog.findFirst({
    where: { id: eventId, OR: await crewAuditFilters(crewMemberId) },
  });
  return row ? (mapCrewAuditEvent(row, true)?.title ?? null) : null;
}

/**
 * Quita un evento de la bitácora sin tocar los datos del tripulante.
 * Entradas manuales: soft delete. Automáticos y documentos: se ocultan.
 * Devuelve logEntry solo en el primer caso, para auditarlo en el controller.
 */
export async function deleteCrewHistoryEvent(
  actor: Actor & Pick<AuthUser, "username" | "email">,
  crewMemberId: string,
  rawEventId: string,
): Promise<{
  deleted: DeletedCrewHistoryEvent;
  logEntry: CrewMemberLogEntryResponse | null;
}> {
  const crew = await getCrewMemberById(actor, crewMemberId);
  // Los ids se comparan como texto en metadata: se normalizan a minúsculas.
  const eventId = rawEventId.toLowerCase();
  const access = await resolveCrewLogAccess(
    actor,
    crew.businessId,
    PERMISSION_ACTION.DEACTIVATE,
  );
  if (!access.any && !access.own) {
    throw new AppError(403, "forbidden", "No tienes permiso para esta acción");
  }

  const isDocument = eventId.startsWith(CREW_HISTORY_DOC_PREFIX);
  const entry = isDocument
    ? null
    : await prisma.crewMemberLogEntry.findFirst({
        where: { id: eventId, crewMemberId: crew.id, deletedAt: null },
        select: { id: true },
      });
  if (entry) {
    const logEntry = await deleteCrewMemberLogEntry(
      actor,
      crew.id,
      eventId,
    );
    return { deleted: { id: eventId, source: "log_entry" }, logEntry };
  }

  if (!access.any) {
    throw new AppError(
      403,
      "forbidden",
      "Solo un administrador puede eliminar este evento",
    );
  }

  const title = await findHideableEventTitle(crew.id, eventId);
  if (title === null) {
    throw new AppError(
      404,
      "history_event_not_found",
      "Evento de bitácora no encontrado",
    );
  }

  const source = isDocument ? "document" : "audit";
  // Se escribe con await: si la marca falla, el evento sigue visible y la API responde error.
  await prisma.activityLog.create({
    data: {
      action: "DELETE",
      resource: "crewMember",
      resourceId: crew.id,
      actorId: actor.id,
      actorUsername: actor.username,
      actorEmail: actor.email,
      actorRole: actor.internalRol,
      targetLabel: `Evento quitado de la bitácora de ${crew.firstName} ${crew.lastName}: ${title}`,
      metadata: { kind: HIDDEN_HISTORY_EVENT_KIND, eventId, source },
    },
  });

  return { deleted: { id: eventId, source }, logEntry: null };
}

/**
 * Bitácora del tripulante (Figma D31 / AQO-68).
 * Une activity_logs, documentos y entradas manuales (log entries).
 */
export async function listCrewMemberHistory(
  actor: Actor,
  crewMemberId: string,
  query: ListCrewMemberHistoryQuery,
): Promise<{
  items: CrewHistoryItem[];
  summary: {
    documents: number;
    courses: number;
    boardings: number;
    observations: number;
    sanctions: number;
    total: number;
  };
  total: number;
  page: number;
  limit: number;
}> {
  const crew = await getCrewMemberById(actor, crewMemberId);

  await assertCrewLogPermission(actor, crew.businessId, PERMISSION_ACTION.READ);

  const [orFilters, hidden, access, editAccess] = await Promise.all([
    crewAuditFilters(crewMemberId),
    loadHiddenHistoryIds(crew.id),
    resolveCrewLogAccess(actor, crew.businessId, PERMISSION_ACTION.DEACTIVATE),
    resolveCrewLogAccess(actor, crew.businessId, PERMISSION_ACTION.UPDATE),
  ]);

  // Se excluyen en la consulta para que los ocultos no ocupen lugar del tope.
  const [documents, auditRows, logEntries] = await Promise.all([
    prisma.crewMemberDocument.findMany({
      where: {
        crewMemberId,
        deletedAt: null,
        id: { notIn: hidden.documentIds },
      },
      include: {
        documentType: { select: { name: true, code: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    prisma.activityLog.findMany({
      where: { OR: orFilters, id: { notIn: hidden.auditIds } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.crewMemberLogEntry.findMany({
      where: { crewMemberId, deletedAt: null },
      include: {
        createdBy: { select: { username: true, email: true } },
        document: {
          select: { originalName: true, deletedAt: true },
        },
      },
      orderBy: { occurredAt: "desc" },
      take: 200,
    }),
  ]);

  const docEvents: CrewHistoryItem[] = documents.map((doc) => ({
    id: `${CREW_HISTORY_DOC_PREFIX}${doc.id}`,
    createdAt: doc.createdAt.toISOString(),
    title: `${doc.documentType.name} subido`,
    detail: doc.documentType.code,
    category: "document" as const,
    categoryLabel: "Documento",
    statusLabel: "Documento",
    statusTone: "info" as const,
    actor: null,
    attachmentName: doc.originalName,
    source: "document" as const,
    canDelete: access.any,
    canEdit: false,
  }));

  const auditEvents = auditRows
    .map((row) => mapCrewAuditEvent(row, access.any))
    .filter((e): e is CrewHistoryItem => e !== null);

  const logEvents: CrewHistoryItem[] = logEntries.map((entry) => {
    const labels = LOG_ENTRY_LABELS[entry.kind];
    const attachmentName =
      entry.document && !entry.document.deletedAt
        ? entry.document.originalName
        : null;
    // training (sesión grupal) se agrupa con course en filtros de bitácora.
    const category =
      entry.kind === "training" ? ("course" as const) : entry.kind;
    return {
      id: entry.id,
      createdAt: entry.occurredAt.toISOString(),
      title: labels.title,
      detail: entry.note,
      category,
      categoryLabel: labels.categoryLabel,
      statusLabel: labels.statusLabel,
      statusTone: labels.statusTone,
      actor: entry.createdBy?.username || entry.createdBy?.email || null,
      attachmentName,
      source: "log_entry" as const,
      canDelete: canManageLogEntry(access, actor.id, entry),
      canEdit: canEditLogEntry(editAccess, actor.id, entry),
    };
  });

  /** Merge + orden cronológico desc. */
  let merged = [...docEvents, ...auditEvents, ...logEvents].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  const summary = {
    documents: merged.filter((e) => e.category === "document").length,
    courses: merged.filter((e) => e.category === "course").length,
    boardings: merged.filter((e) => e.category === "boarding").length,
    observations: merged.filter((e) => e.category === "observation").length,
    sanctions: merged.filter((e) => e.category === "sanction").length,
    total: merged.length,
  };

  const category = query.category ?? "all";
  if (category !== "all") {
    merged = merged.filter((e) => e.category === category);
  }

  const total = merged.length;
  const page = query.page;
  const limit = query.limit;
  const skip = (page - 1) * limit;
  const items = merged.slice(skip, skip + limit);

  return { items, summary, total, page, limit };
}
