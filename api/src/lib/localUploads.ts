import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Raíz de archivos locales.
 * UPLOAD_ROOT absoluto, o api/uploads por defecto.
 */
export function getUploadRoot(): string {
  const fromEnv = process.env.UPLOAD_ROOT?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.resolve(process.cwd(), "uploads");
}

/** Prefijo relativo que guardamos en BD (estilo portal viejo). */
const RELATIVE_PREFIX = "/uploads";

/** Máximo 10 MB por documento (cartas / PDF). */
export const MAX_CREW_DOC_BYTES = 10 * 1024 * 1024;

/** MIME permitidos para documentos de tripulante. */
export const ALLOWED_CREW_DOC_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

/** Extensión a partir del mime (fallback .bin). */
function extensionForMime(mimeType: string): string {
  switch (mimeType) {
    case "application/pdf":
      return ".pdf";
    case "image/jpeg":
      return ".jpg";
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    case "application/msword":
      return ".doc";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return ".docx";
    default:
      return ".bin";
  }
}

/**
 * Carpeta bajo crew-members/ a partir del código de tipo (o legacy warning_letter).
 * Solo [a-z0-9_-] para no inventar path traversal con el code.
 */
function folderForDocType(type: string): string {
  if (type === "warning_letter") return "warning-letters";
  const safe = type.toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return safe || "doc";
}

/**
 * Ruta relativa de documento de tripulante.
 * /uploads/{businessId}/crew-members/{crewId}/{code}/{rand}.ext
 */
export function buildCrewDocumentRelativePath(input: {
  businessId: string;
  crewMemberId: string;
  type: string;
  mimeType: string;
}): string {
  const sub = folderForDocType(input.type);
  const rand = crypto.randomBytes(8).toString("hex");
  const ext = extensionForMime(input.mimeType);
  return `${RELATIVE_PREFIX}/${input.businessId}/crew-members/${input.crewMemberId}/${sub}/${rand}${ext}`;
}

/** True si la ruta relativa es de documentos de crew bajo /uploads/. */
export function isCrewDocumentRelativePath(relativePath: string): boolean {
  return (
    relativePath.startsWith(`${RELATIVE_PREFIX}/`) &&
    relativePath.includes("/crew-members/")
  );
}

/**
 * Resuelve path absoluto dentro de UPLOAD_ROOT.
 * Rechaza path traversal (..).
 */
export function resolveUploadFullPath(relativePath: string): string | null {
  if (!relativePath.startsWith(RELATIVE_PREFIX + "/")) return null;
  const withoutPrefix = relativePath.slice(RELATIVE_PREFIX.length);
  const full = path.resolve(getUploadRoot(), "." + withoutPrefix);
  const root = getUploadRoot();
  if (!full.startsWith(root + path.sep) && full !== root) return null;
  return full;
}

/** Escribe buffer en disco creando directorios. Devuelve relativePath. */
export async function writeCrewDocumentFile(input: {
  businessId: string;
  crewMemberId: string;
  type: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; fullPath: string; size: number }> {
  const relativePath = buildCrewDocumentRelativePath(input);
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) {
    throw new Error("Ruta de upload inválida");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, input.buffer);
  return { relativePath, fullPath, size: input.buffer.length };
}

/** Borra archivo de disco si la ruta es válida (ignora si ya no existe). */
export async function unlinkCrewDocumentFile(
  relativePath: string,
): Promise<void> {
  if (!isCrewDocumentRelativePath(relativePath)) return;
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) return;
  try {
    await fs.unlink(fullPath);
  } catch {
    // ya borrado
  }
}

/** Máximo 2 MB por foto de perfil. */
export const MAX_USER_PHOTO_BYTES = 2 * 1024 * 1024;

/** MIME permitidos para foto de perfil (sin PDF). */
export const ALLOWED_USER_PHOTO_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/**
 * Ruta relativa de foto de usuario.
 * Con empresa: /uploads/{businessId}/users/{userId}/{rand}.ext
 * Sin empresa (superadmin): /uploads/users/{userId}/{rand}.ext
 */
export function buildUserPhotoRelativePath(input: {
  businessId: string | null;
  userId: string;
  mimeType: string;
}): string {
  const rand = crypto.randomBytes(8).toString("hex");
  const ext = extensionForMime(input.mimeType);
  if (input.businessId) {
    return `${RELATIVE_PREFIX}/${input.businessId}/users/${input.userId}/${rand}${ext}`;
  }
  return `${RELATIVE_PREFIX}/users/${input.userId}/${rand}${ext}`;
}

/** True si la ruta es de foto de usuario bajo /uploads/. */
export function isUserPhotoRelativePath(relativePath: string): boolean {
  if (!relativePath.startsWith(`${RELATIVE_PREFIX}/`)) return false;
  return (
    relativePath.includes("/users/") &&
    !relativePath.includes("/crew-members/")
  );
}

/**
 * Whitelist estricta para GET público /uploads (path ya sin el prefijo mount).
 * Acepta fotos de perfil Wave y legacy del portal viejo:
 *   /{businessUuid}/users/{userUuid}/{file}
 *   /users/{userUuid}/{file}
 *   /users/{rand}-{username}.ext   ← ETL / portal Mongo (plano, sin carpeta UUID)
 * Rechaza traversal, crew-members y cualquier otra forma.
 */
export function isAllowedPublicUploadPhotoPath(requestPath: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return false;
  }
  if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) {
    return false;
  }
  // UUID v4-ish + nombre de archivo alfanumérico (rand hex + ext).
  const uuid =
    "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
  const file = "[A-Za-z0-9._-]+";
  // Formato Wave actual (carpeta por userId).
  const waveRe = new RegExp(`^/(?:${uuid}/)?users/${uuid}/${file}$`);
  // Formato legacy ETL: /users/{hex}-{username}.png (sin UUID de carpeta).
  const legacyRe = new RegExp(`^/users/${file}$`);
  return waveRe.test(decoded) || legacyRe.test(decoded);
}

/** Escribe foto de perfil en disco. */
export async function writeUserPhotoFile(input: {
  businessId: string | null;
  userId: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; fullPath: string; size: number }> {
  const relativePath = buildUserPhotoRelativePath(input);
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) {
    throw new Error("Ruta de upload inválida");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, input.buffer);
  return { relativePath, fullPath, size: input.buffer.length };
}

/** Borra foto de perfil del disco si la ruta es válida. */
export async function unlinkUserPhotoFile(
  relativePath: string,
): Promise<void> {
  if (!isUserPhotoRelativePath(relativePath)) return;
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) return;
  try {
    await fs.unlink(fullPath);
  } catch {
    // ya borrado
  }
}

/** Reusa límites MIME/tamaño de docs de crew para docs de org contratista. */
export const MAX_CONTRACTOR_ORG_DOC_BYTES = MAX_CREW_DOC_BYTES;
export const ALLOWED_CONTRACTOR_ORG_DOC_MIMES = ALLOWED_CREW_DOC_MIMES;

/**
 * Ruta relativa de documento de org en una HAB.
 * /uploads/{businessId}/contractors/{orgId}/accreditations/{habId}/{code}/{rand}.ext
 */
export function buildContractorOrgDocumentRelativePath(input: {
  businessId: string;
  organizationId: string;
  accreditationId: string;
  type: string;
  mimeType: string;
}): string {
  const sub = folderForDocType(input.type);
  const rand = crypto.randomBytes(8).toString("hex");
  const ext = extensionForMime(input.mimeType);
  return `${RELATIVE_PREFIX}/${input.businessId}/contractors/${input.organizationId}/accreditations/${input.accreditationId}/${sub}/${rand}${ext}`;
}

/** True si la ruta es de docs de org contratista bajo /uploads/. */
export function isContractorOrgDocumentRelativePath(
  relativePath: string,
): boolean {
  return (
    relativePath.startsWith(`${RELATIVE_PREFIX}/`) &&
    relativePath.includes("/contractors/") &&
    relativePath.includes("/accreditations/")
  );
}

/** Escribe buffer de doc de org contratista. */
export async function writeContractorOrgDocumentFile(input: {
  businessId: string;
  organizationId: string;
  accreditationId: string;
  type: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; fullPath: string; size: number }> {
  const relativePath = buildContractorOrgDocumentRelativePath(input);
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) {
    throw new Error("Ruta de upload inválida");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, input.buffer);
  return { relativePath, fullPath, size: input.buffer.length };
}

/** Borra archivo de doc de org si la ruta es válida. */
export async function unlinkContractorOrgDocumentFile(
  relativePath: string,
): Promise<void> {
  if (!isContractorOrgDocumentRelativePath(relativePath)) return;
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) return;
  try {
    await fs.unlink(fullPath);
  } catch {
    // ya borrado
  }
}

/**
 * Ruta relativa de documento de persona en una HAB.
 * /uploads/{businessId}/contractors/{orgId}/people/{personId}/accreditations/{habId}/{code}/{rand}.ext
 */
export function buildContractorPersonDocumentRelativePath(input: {
  businessId: string;
  organizationId: string;
  personId: string;
  accreditationId: string;
  type: string;
  mimeType: string;
}): string {
  const sub = folderForDocType(input.type);
  const rand = crypto.randomBytes(8).toString("hex");
  const ext = extensionForMime(input.mimeType);
  return `${RELATIVE_PREFIX}/${input.businessId}/contractors/${input.organizationId}/people/${input.personId}/accreditations/${input.accreditationId}/${sub}/${rand}${ext}`;
}

/** True si la ruta es de docs de persona bajo /uploads/. */
export function isContractorPersonDocumentRelativePath(
  relativePath: string,
): boolean {
  return (
    relativePath.startsWith(`${RELATIVE_PREFIX}/`) &&
    relativePath.includes("/contractors/") &&
    relativePath.includes("/people/") &&
    relativePath.includes("/accreditations/")
  );
}

/** Escribe buffer de doc de persona. */
export async function writeContractorPersonDocumentFile(input: {
  businessId: string;
  organizationId: string;
  personId: string;
  accreditationId: string;
  type: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; fullPath: string; size: number }> {
  const relativePath = buildContractorPersonDocumentRelativePath(input);
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) {
    throw new Error("Ruta de upload inválida");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, input.buffer);
  return { relativePath, fullPath, size: input.buffer.length };
}

/** Borra archivo de doc de persona si la ruta es válida. */
export async function unlinkContractorPersonDocumentFile(
  relativePath: string,
): Promise<void> {
  if (!isContractorPersonDocumentRelativePath(relativePath)) return;
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) return;
  try {
    await fs.unlink(fullPath);
  } catch {
    // ya borrado
  }
}

/**
 * Ruta relativa del acta de una sesión de capacitación.
 * /uploads/{businessId}/training-sessions/{sessionId}/{rand}.ext
 */
export function buildTrainingSessionFileRelativePath(input: {
  businessId: string;
  sessionId: string;
  mimeType: string;
}): string {
  const rand = crypto.randomBytes(8).toString("hex");
  const ext = extensionForMime(input.mimeType);
  return `${RELATIVE_PREFIX}/${input.businessId}/training-sessions/${input.sessionId}/${rand}${ext}`;
}

/** True si la ruta es de acta de sesión bajo /uploads/. */
export function isTrainingSessionFileRelativePath(
  relativePath: string,
): boolean {
  return (
    relativePath.startsWith(`${RELATIVE_PREFIX}/`) &&
    relativePath.includes("/training-sessions/")
  );
}

/** Escribe el PDF/acta de la sesión en disco. */
export async function writeTrainingSessionFile(input: {
  businessId: string;
  sessionId: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ relativePath: string; fullPath: string; size: number }> {
  const relativePath = buildTrainingSessionFileRelativePath(input);
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) {
    throw new Error("Ruta de upload inválida");
  }
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, input.buffer);
  return { relativePath, fullPath, size: input.buffer.length };
}

/** Borra el acta de sesión si la ruta es válida. */
export async function unlinkTrainingSessionFile(
  relativePath: string,
): Promise<void> {
  if (!isTrainingSessionFileRelativePath(relativePath)) return;
  const fullPath = resolveUploadFullPath(relativePath);
  if (!fullPath) return;
  try {
    await fs.unlink(fullPath);
  } catch {
    // ya borrado
  }
}
