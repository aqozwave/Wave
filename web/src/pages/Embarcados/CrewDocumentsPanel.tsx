import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Download, Eye, FileText, Plus, Trash2, Upload } from "lucide-react";

import { Button } from "../../components/Button/Button";
import { ConfirmModal } from "../../components/ConfirmModal/ConfirmModal";
import { Modal } from "../../components/Modal/Modal";
import { TextField } from "../../components/TextField/TextField";
import { TableHeaderCell } from "../../components/TableHeaderCell/TableHeaderCell";
import {
  TablePagination,
  useClientTablePagination,
} from "../../components/TablePagination/TablePagination";
import { useToast } from "../../components/Toast/ToastProvider";
import {
  createCrewMemberDocumentRequest,
  deleteCrewMemberDocumentRequest,
  downloadCrewMemberDocumentRequest,
  fileToBase64,
  listCrewMemberDocumentsRequest,
  previewCrewMemberDocumentRequest,
  type CrewMemberDocument,
} from "../../lib/api/crewMemberDocuments";
import {
  listDocumentTypesRequest,
  type DocumentType,
} from "../../lib/api/documentTypes";
import { userHasPermission } from "../../lib/api/auth";
import { ApiError, useAuth } from "../../lib/auth/AuthContext";

type Props = {
  /** Id del tripulante cuya ficha se muestra. */
  crewMemberId: string;
  /** Empresa del tripulante: el select de tipos solo muestra los de esta empresa. */
  businessId: string;
};

/** MIME aceptados (alineados al API + magic bytes). */
const ACCEPT_MIME =
  "application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png,image/webp,.pdf,.doc,.docx,.jpg,.jpeg,.png,.webp";

/**
 * MIME declarado al API: el navegador a veces manda file.type vacío.
 * Fallback por extensión para Word/PDF/JPG.
 */
function resolveUploadMime(file: File): string {
  if (file.type) return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".doc")) return "application/msword";
  if (name.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  return "application/octet-stream";
}

/** Máximo 10 MB (mismo tope del API). */
const MAX_BYTES = 10 * 1024 * 1024;

/** Formatea bytes para UI. */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** YYYY-MM-DD del input date → ISO que espera el API. */
function dateInputToIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}

/** Fecha corta local. */
function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-CL", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Capitaliza nombre del tipo para la tabla. */
function displayTypeName(name: string): string {
  if (!name) return "—";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Listado, alta, vista previa y descarga de documentos del expediente.
 * Tipo maestro de la misma empresa + PDF / Word / imagen.
 */
export function CrewDocumentsPanel({ crewMemberId, businessId }: Props) {
  const { accessToken, user } = useAuth();
  const { showToast } = useToast();
  /** Figma: Documentos del expediente → Ver / Crear / Desactivar. */
  const canViewDocs = userHasPermission(user, "embarcados.docs", "read");
  const canUpload = userHasPermission(user, "embarcados.docs", "create");
  const canDelete = userHasPermission(user, "embarcados.docs", "deactivate");
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<CrewMemberDocument[]>([]);
  const [docTypes, setDocTypes] = useState<DocumentType[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<{
    id: string;
    mode: "preview" | "download" | "delete";
  } | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [documentTypeId, setDocumentTypeId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  /** Fecha de vencimiento del modal; solo se pide si el tipo la exige. */
  const [expiresAt, setExpiresAt] = useState("");
  const [uploading, setUploading] = useState(false);
  /** Documento pendiente de confirmar borrado (modal del sistema). */
  const [pendingDelete, setPendingDelete] =
    useState<CrewMemberDocument | null>(null);

  const load = useCallback(async () => {
    if (!accessToken || !businessId) return;
    if (!canViewDocs) {
      setItems([]);
      setDocTypes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      // Documentos del expediente primero (no depender del catálogo de tipos).
      const docs = await listCrewMemberDocumentsRequest(
        accessToken,
        crewMemberId,
      );
      setItems(docs.items);

      try {
        const types = await listDocumentTypesRequest(accessToken, 1, 200, {
          businessId,
          forUpload: true,
        });
        setDocTypes(
          types.items.filter((t) => t.state && t.businessId === businessId),
        );
      } catch {
        // Sin tipos subibles: el listado de docs igual se muestra.
        setDocTypes([]);
      }
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : "No se pudieron cargar los documentos.",
        "danger",
      );
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [accessToken, businessId, canViewDocs, crewMemberId, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  /* Paginación cliente: la lista de documentos puede crecer con el tiempo. */
  const { page, setPage, pageSize, setPageSize, pageCount, pageItems } =
    useClientTablePagination(items);

  /** Tipo elegido en el modal; sirve para saber si pide vencimiento. */
  const selectedType = docTypes.find((t) => t.id === documentTypeId) ?? null;
  /** true si el tipo maestro exige fecha de vencimiento. */
  const typeRequiresExpiry = Boolean(selectedType?.requiresExpiry);

  /** Abre el modal de alta. */
  function openUpload() {
    setDocumentTypeId("");
    setFile(null);
    setExpiresAt("");
    if (fileInputRef.current) fileInputRef.current.value = "";
    setUploadOpen(true);
  }

  /** Cierra el modal de alta. */
  function closeUpload() {
    if (uploading) return;
    setUploadOpen(false);
    setDocumentTypeId("");
    setFile(null);
    setExpiresAt("");
  }

  /** Sube el archivo elegido con el tipo maestro. */
  async function onUpload(event: FormEvent) {
    event.preventDefault();
    if (!accessToken || !canUpload) return;
    if (!documentTypeId) {
      showToast("Elegí el tipo de documento.", "danger");
      return;
    }
    if (!file) {
      showToast("Elegí un archivo PDF, Word o imagen.", "danger");
      return;
    }
    if (file.size > MAX_BYTES) {
      showToast("El archivo supera el máximo de 10 MB.", "danger");
      return;
    }
    // El API rechaza el alta si el tipo pide vencimiento y no llega la fecha.
    if (typeRequiresExpiry && !expiresAt) {
      showToast("Indicá la fecha de vencimiento.", "danger");
      return;
    }

    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await createCrewMemberDocumentRequest(accessToken, crewMemberId, {
        documentTypeId,
        fileName: file.name,
        mimeType: resolveUploadMime(file),
        contentBase64,
        sourceModule: "crew",
        expiresAt: typeRequiresExpiry ? dateInputToIso(expiresAt) : null,
      });
      showToast("Documento cargado.", "success");
      setUploadOpen(false);
      setDocumentTypeId("");
      setFile(null);
      setExpiresAt("");
      await load();
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "No se pudo subir el archivo.",
        "danger",
      );
    } finally {
      setUploading(false);
    }
  }

  /** Abre el archivo en pestaña nueva. */
  async function handlePreview(doc: CrewMemberDocument) {
    if (!accessToken) return;
    setBusy({ id: doc.id, mode: "preview" });
    try {
      await previewCrewMemberDocumentRequest(
        accessToken,
        crewMemberId,
        doc.id,
      );
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "No se pudo abrir el documento.",
        "danger",
      );
    } finally {
      setBusy(null);
    }
  }

  /** Descarga el archivo al disco. */
  async function handleDownload(doc: CrewMemberDocument) {
    if (!accessToken) return;
    setBusy({ id: doc.id, mode: "download" });
    try {
      await downloadCrewMemberDocumentRequest(
        accessToken,
        crewMemberId,
        doc.id,
        doc.originalName,
      );
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "No se pudo descargar.",
        "danger",
      );
    } finally {
      setBusy(null);
    }
  }

  /** Abre modal de confirmación de soft-delete. */
  function requestDelete(doc: CrewMemberDocument) {
    if (!canDelete) return;
    setPendingDelete(doc);
  }

  /** Soft-delete del documento (permiso embarcados.docs:deactivate). */
  async function confirmDelete() {
    if (!accessToken || !canDelete || !pendingDelete) return;
    setBusy({ id: pendingDelete.id, mode: "delete" });
    try {
      await deleteCrewMemberDocumentRequest(
        accessToken,
        crewMemberId,
        pendingDelete.id,
      );
      showToast("Documento eliminado.", "success");
      setPendingDelete(null);
      await load();
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "No se pudo eliminar.",
        "danger",
      );
    } finally {
      setBusy(null);
    }
  }

  const selectClass =
    "h-10 w-full rounded-[var(--radius-md)] border border-[var(--color-tremor-border)] bg-white px-3 text-[13px] text-[var(--color-nachipa-body)] outline-none focus:border-[var(--color-nachipa-primary)]";

  return (
    <>
      <div className="rounded-2xl border border-[var(--color-tremor-border)] bg-white">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-tremor-border)] px-4 py-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[var(--color-nachipa-title)]">
              Documentos del expediente
            </p>
            <p className="mt-0.5 text-[12px] text-[var(--color-nachipa-secondary)]">
              Carga, vista previa, descarga y eliminación. PDF, Word o imagen,
              máx. 10 MB.
            </p>
          </div>
          {canUpload ? (
            <Button
              type="button"
              size="small"
              className="!w-auto shrink-0"
              onClick={openUpload}
            >
              <Plus className="size-3.5" strokeWidth={1.5} aria-hidden />
              Subir documento
            </Button>
          ) : null}
        </div>

        {loading ? (
          <div className="px-4 py-10 text-center text-[13px] text-[var(--color-nachipa-secondary)]">
            Cargando documentos…
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <FileText
              className="size-8 text-[var(--color-nachipa-secondary)]"
              strokeWidth={1.5}
              aria-hidden
            />
            <p className="text-[13px] text-[var(--color-nachipa-secondary)]">
              Todavía no hay documentos en este expediente.
            </p>
            {canUpload ? (
              <button
                type="button"
                className="mt-2 text-[13px] font-medium text-[var(--color-nachipa-primary)] hover:underline"
                onClick={openUpload}
              >
                Subir el primero
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left">
                <thead>
                  <tr>
                    {/* Encabezados Figma TableHeaderCell: redondeado izq/der en extremos. */}
                    <TableHeaderCell rounded="left">Tipo</TableHeaderCell>
                    <TableHeaderCell>Archivo</TableHeaderCell>
                    <TableHeaderCell>Origen</TableHeaderCell>
                    <TableHeaderCell>Fecha</TableHeaderCell>
                    <TableHeaderCell rounded="right" align="right">
                      Acciones
                    </TableHeaderCell>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((doc) => {
                  const isPreview =
                    busy?.id === doc.id && busy.mode === "preview";
                  const isDownload =
                    busy?.id === doc.id && busy.mode === "download";
                  const isDelete =
                    busy?.id === doc.id && busy.mode === "delete";
                  return (
                    <tr
                      key={doc.id}
                      className="border-t border-[var(--color-tremor-border)] text-[13px] text-[var(--color-nachipa-body)]"
                    >
                      <td className="px-4 py-3">
                        <span className="font-medium text-[var(--color-nachipa-title)]">
                          {doc.documentType.code}
                        </span>
                        <span className="mt-0.5 block text-[12px] text-[var(--color-nachipa-secondary)]">
                          {displayTypeName(doc.documentType.name)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="block max-w-[220px] truncate">
                          {doc.originalName}
                        </span>
                        <span className="text-[12px] text-[var(--color-nachipa-secondary)]">
                          {formatSize(doc.size)}
                        </span>
                      </td>
                      <td className="px-4 py-3 capitalize">
                        {doc.sourceModule}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {formatDate(doc.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Ver documento"
                            aria-label={
                              isPreview ? "Abriendo…" : "Ver documento"
                            }
                            className="inline-flex size-8 items-center justify-center rounded-[var(--radius-md)] text-[var(--color-nachipa-primary)] hover:bg-[var(--color-nachipa-bg-page)] disabled:opacity-60"
                            disabled={busy?.id === doc.id}
                            onClick={() => {
                              void handlePreview(doc);
                            }}
                          >
                            <Eye
                              className="size-4"
                              strokeWidth={1.5}
                              aria-hidden
                            />
                          </button>
                          <button
                            type="button"
                            title="Descargar"
                            aria-label={
                              isDownload ? "Descargando…" : "Descargar"
                            }
                            className="inline-flex size-8 items-center justify-center rounded-[var(--radius-md)] text-[var(--color-nachipa-primary)] hover:bg-[var(--color-nachipa-bg-page)] disabled:opacity-60"
                            disabled={busy?.id === doc.id}
                            onClick={() => {
                              void handleDownload(doc);
                            }}
                          >
                            <Download
                              className="size-4"
                              strokeWidth={1.5}
                              aria-hidden
                            />
                          </button>
                          {canDelete ? (
                            <button
                              type="button"
                              title="Eliminar"
                              aria-label={
                                isDelete ? "Eliminando…" : "Eliminar documento"
                              }
                              className="inline-flex size-8 items-center justify-center rounded-[var(--radius-md)] text-[var(--color-status-danger-fg)] hover:bg-[var(--color-status-danger-bg)] disabled:opacity-60"
                              disabled={busy?.id === doc.id}
                              onClick={() => {
                                requestDelete(doc);
                              }}
                            >
                              <Trash2
                                className="size-4"
                                strokeWidth={1.5}
                                aria-hidden
                              />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                </tbody>
              </table>
            </div>
            {/* Pie de paginación compacto (hidePageSize: panel secundario). */}
            <TablePagination
              totalLabel={`${items.length} ${items.length === 1 ? "documento" : "documentos"}`}
              page={page}
              pageCount={pageCount}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              hidePageSize
            />
          </>
        )}
      </div>

      <Modal
        open={uploadOpen}
        icon={Upload}
        title="Subir documento"
        subtitle="Elegí el tipo del catálogo y un PDF, Word o imagen (máx. 10 MB)."
        onClose={closeUpload}
        maxWidthClass="w-full max-w-[480px] sm:w-[480px]"
        footer={
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={closeUpload}
              disabled={uploading}
              className="inline-flex h-9 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-nachipa-tab,#f4f4f5)] px-3.5 text-[13px] font-medium text-[var(--color-nachipa-body)] hover:brightness-95 disabled:opacity-60"
            >
              Cancelar
            </button>
            <Button
              type="submit"
              form="crew-doc-upload-form"
              className="!h-9 !w-auto"
              disabled={uploading}
            >
              {uploading ? "Subiendo…" : "Subir"}
            </Button>
          </div>
        }
      >
        <form
          id="crew-doc-upload-form"
          onSubmit={onUpload}
          className="flex flex-col gap-4"
          noValidate
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--color-nachipa-title)]">
              Tipo de documento *
            </span>
            <select
              className={selectClass}
              value={documentTypeId}
              onChange={(e) => {
                const nextId = e.target.value;
                setDocumentTypeId(nextId);
                // Si el tipo nuevo no pide vencimiento, no dejamos una fecha vieja.
                const nextType = docTypes.find((t) => t.id === nextId);
                if (!nextType?.requiresExpiry) setExpiresAt("");
              }}
              required
              disabled={uploading}
            >
              <option value="">Seleccionar…</option>
              {docTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.code} — {displayTypeName(t.name)}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-[var(--color-nachipa-title)]">
              Archivo *
            </span>
            <label
              htmlFor={fileInputId}
              className="flex cursor-pointer flex-col items-center gap-2 rounded-[var(--radius-md)] border border-dashed border-[var(--color-tremor-border)] bg-[var(--color-nachipa-bg-page,#f9fafc)] px-4 py-6 text-center hover:border-[var(--color-nachipa-primary)]"
            >
              <Upload
                className="size-5 text-[var(--color-nachipa-secondary)]"
                strokeWidth={1.5}
                aria-hidden
              />
              <span className="text-[13px] text-[var(--color-nachipa-body)]">
                {file ? file.name : "Elegir PDF, JPEG, PNG o WebP"}
              </span>
              {file ? (
                <span className="text-[12px] text-[var(--color-nachipa-secondary)]">
                  {formatSize(file.size)}
                </span>
              ) : null}
            </label>
            <input
              id={fileInputId}
              ref={fileInputRef}
              type="file"
              accept={ACCEPT_MIME}
              className="sr-only"
              disabled={uploading}
              onChange={(e) => {
                const next = e.target.files?.[0] ?? null;
                setFile(next);
              }}
            />
          </div>

          {typeRequiresExpiry ? (
            <TextField
              label="Vence el *"
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              required
              disabled={uploading}
            />
          ) : null}
        </form>
      </Modal>

      <ConfirmModal
        open={pendingDelete !== null}
        title="Eliminar documento"
        message={
          pendingDelete
            ? `¿Eliminar «${pendingDelete.originalName}»?`
            : "¿Eliminar este documento?"
        }
        detail="Se quitará del expediente."
        confirmLabel="Eliminar"
        busyLabel="Eliminando…"
        busy={busy?.mode === "delete"}
        onClose={() => {
          if (busy?.mode !== "delete") setPendingDelete(null);
        }}
        onConfirm={() => {
          void confirmDelete();
        }}
      />
    </>
  );
}
