import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { Plus, Shield } from "lucide-react";
import { Link } from "react-router";

import { Button } from "../../components/Button/Button";
import { PageHeader } from "../../components/PageHeader/PageHeader";
import { TableHeaderCell } from "../../components/TableHeaderCell/TableHeaderCell";
import { TextField } from "../../components/TextField/TextField";
import { Toggle } from "../../components/Toggle/Toggle";
import { Topbar } from "../../components/Topbar/Topbar";
import { useToast } from "../../components/Toast/ToastProvider";
import { UserMenu } from "../../components/UserMenu/UserMenu";
import {
  listBusinessesRequest,
  type Business,
} from "../../lib/api/businesses";
import { userHasPermission } from "../../lib/api/auth";
import {
  createRoleRequest,
  getPermissionCatalogRequest,
  listRolesRequest,
  updateRoleRequest,
  type PermissionCatalog,
  type Role,
} from "../../lib/api/roles";
import { ApiError, useAuth } from "../../lib/auth/AuthContext";

/** Recurso RBAC de esta pantalla (catálogo Sistema · Roles). */
const ROLES_RESOURCE = "roles";

/** Capitaliza nombre de empresa guardado en minúsculas. */
function displayBusinessName(value: string): string {
  if (!value) return "—";
  return value
    .split(" ")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Etiquetas de alcance (Figma / portal viejo). self = Externo. */
const SCOPE_LABELS: Record<string, string> = {
  all: "Todo el sistema",
  business: "Empresa",
  location: "Nave / lugar",
  area: "Área",
  self: "Externo",
};

/** Scopes visibles en el segmented control (Figma: 4). */
const SCOPE_OPTIONS = ["all", "business", "location", "self"] as const;

/** Columnas de acciones en la matriz (receive = PT a bordo). */
const ACTION_COLUMNS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "read", label: "Ver" },
  { key: "create", label: "Crear" },
  { key: "update", label: "Editar" },
  { key: "deactivate", label: "Desactivar" },
  { key: "receive", label: "Recibir" },
];

/** permissions[] → Map resource → Set actions. */
function permissionsToMap(
  permissions: Role["permissions"],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const row of permissions) {
    map.set(row.resource, new Set(row.actions));
  }
  return map;
}

/** Map → permissions[] para la API. */
function mapToPermissions(
  map: Map<string, Set<string>>,
): Role["permissions"] {
  return [...map.entries()]
    .filter(([, actions]) => actions.size > 0)
    .map(([resource, actions]) => ({
      resource,
      actions: [...actions],
    }));
}

/**
 * Filas de la tabla permiso → módulo (solo lectura).
 * Base no tiene interruptor; Prevención se prende en Empresas.
 */
const MODULE_ACCESS_ROWS: ReadonlyArray<{
  permissions: string;
  module: string;
  key: "base" | "contractors" | "work_permits" | "trainings";
}> = [
  {
    permissions: "embarcados, embarcados.docs, cursos, maestros",
    module: "Base (siempre on)",
    key: "base",
  },
  {
    permissions: "contractors, accreditations, accreditation_packs",
    module: "Contratistas",
    key: "contractors",
  },
  {
    permissions: "work_notices, work_permits, permit_types, approval_flows",
    module: "Permisos de trabajo",
    key: "work_permits",
  },
  {
    permissions: "trainings, training_sessions",
    module: "Capacitaciones",
    key: "trainings",
  },
];

/** Resources visibles en el catálogo actual (oculta módulos apagados). */
function catalogVisibleResources(
  catalog: PermissionCatalog | null,
): Set<string> {
  const visible = new Set<string>();
  if (!catalog) return visible;
  for (const mod of catalog.catalog) {
    for (const item of mod.items) visible.add(item.resource);
  }
  return visible;
}

/** Permisos a persistir: solo filas visibles; el API conserva las ocultas. */
function permissionsForSave(
  map: Map<string, Set<string>>,
  catalog: PermissionCatalog | null,
): Role["permissions"] {
  const visible = catalogVisibleResources(catalog);
  return mapToPermissions(map).filter((row) => visible.has(row.resource));
}

/** Estado del módulo en la empresa de contexto, o texto si no hay filtro. */
function moduleStatusLabel(
  key: (typeof MODULE_ACCESS_ROWS)[number]["key"],
  modules: PermissionCatalog["modules"],
): string {
  if (key === "base") return "Siempre activo";
  if (!modules) return "Según cada empresa";
  const row = modules.find((item) => item.key === key);
  return row?.enabled ? "Activo" : "Apagado";
}

/** Cuenta módulos con al menos un permiso. */
function modulesWithAccess(
  catalog: PermissionCatalog | null,
  map: Map<string, Set<string>>,
): { withAccess: number; total: number } {
  if (!catalog) return { withAccess: 0, total: 0 };
  let total = 0;
  let withAccess = 0;
  for (const mod of catalog.catalog) {
    for (const item of mod.items) {
      total += 1;
      if ((map.get(item.resource)?.size ?? 0) > 0) withAccess += 1;
    }
  }
  return { withAccess, total };
}

/**
 * Pantalla Roles y permisos (Figma 105:1229).
 * Lista a la izquierda + editor a la derecha. Acciones según roles.*.
 */
export function Roles() {
  const { accessToken, user } = useAuth();
  const { showToast } = useToast();
  const isSuperadmin = user?.internalRol === "superadmin";
  /** Ver listado / matriz (ruta ya exige read). */
  const canRead = userHasPermission(user, ROLES_RESOURCE, "read");
  /** Alta de rol custom. */
  const canCreate = userHasPermission(user, ROLES_RESOURCE, "create");
  /** Editar nombre, alcance, permisos y estado. */
  const canUpdate = userHasPermission(user, ROLES_RESOURCE, "update");

  const [roles, setRoles] = useState<Role[]>([]);
  const [catalog, setCatalog] = useState<PermissionCatalog | null>(null);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  /** Empresa de contexto S3b; vacío = catálogo completo. */
  const [catalogBusinessId, setCatalogBusinessId] = useState("");
  /**
   * Superadmin: empresa del filtro (vacío = Todas).
   * Tenant: siempre su empresa, para ocultar Prevención apagada.
   */
  const catalogScopeBusinessId = isSuperadmin
    ? catalogBusinessId
    : (user?.businessId ?? "");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** Editable solo al crear (con create) o al editar (con update). */
  const canEditForm = (creating && canCreate) || (!creating && canUpdate);

  /** Form del editor (rol seleccionado o borrador de alta). */
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [description, setDescription] = useState("");
  const [dataScope, setDataScope] = useState<string>("business");
  const [state, setState] = useState(true);
  const [permMap, setPermMap] = useState<Map<string, Set<string>>>(new Map());
  const [isSystem, setIsSystem] = useState(false);

  const selected = useMemo(
    () => roles.find((r) => r.id === selectedId) ?? null,
    [roles, selectedId],
  );

  const load = useCallback(async () => {
    if (!accessToken || !canRead) return;
    setLoading(true);
    try {
      const [rolesResult, catalogResult, businessesResult] = await Promise.all([
        listRolesRequest(accessToken, true),
        getPermissionCatalogRequest(
          accessToken,
          catalogScopeBusinessId || undefined,
        ),
        // Filtro empresa de matriz: solo superadmin ve todas las empresas.
        isSuperadmin
          ? listBusinessesRequest(accessToken, 1, 100)
          : Promise.resolve({ items: [] as Business[] }),
      ]);
      setRoles(rolesResult.items);
      setCatalog(catalogResult);
      setBusinesses(businessesResult.items);
      setSelectedId((prev) => {
        if (prev && rolesResult.items.some((r) => r.id === prev)) return prev;
        return rolesResult.items[0]?.id ?? null;
      });
    } catch (err) {
      showToast(
        err instanceof ApiError
          ? err.message
          : "No se pudieron cargar los roles.",
        "danger",
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, canRead, catalogScopeBusinessId, isSuperadmin, showToast]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Al elegir rol (o salir de crear), sincroniza el form. */
  useEffect(() => {
    if (creating) return;
    if (!selected) {
      setName("");
      setKey("");
      setDescription("");
      setDataScope("business");
      setState(true);
      setPermMap(new Map());
      setIsSystem(false);
      return;
    }
    setName(selected.name);
    setKey(selected.key);
    setDescription(selected.description);
    setDataScope(selected.dataScope);
    setState(selected.state);
    setPermMap(permissionsToMap(selected.permissions));
    setIsSystem(selected.isSystem);
  }, [selected, creating]);

  function startCreate() {
    if (!canCreate) return;
    setCreating(true);
    setSelectedId(null);
    setName("");
    setKey("");
    setDescription("");
    setDataScope("business");
    setState(true);
    setPermMap(new Map());
    setIsSystem(false);
  }

  function cancelCreate() {
    setCreating(false);
    setSelectedId(roles[0]?.id ?? null);
  }

  function toggleAction(resource: string, action: string) {
    if (!canEditForm) return;
    setPermMap((prev) => {
      const next = new Map(prev);
      const set = new Set(next.get(resource) ?? []);
      if (set.has(action)) set.delete(action);
      else set.add(action);
      if (set.size === 0) next.delete(resource);
      else next.set(resource, set);
      return next;
    });
  }

  async function onSave(event: FormEvent) {
    event.preventDefault();
    if (!accessToken || !canEditForm) return;
    if (!name.trim()) {
      showToast("El nombre es requerido.", "danger");
      return;
    }

    setSubmitting(true);
    try {
      const permissions = permissionsForSave(permMap, catalog);
      /** Contexto de módulos: no borrar permisos de submódulos apagados. */
      const scopeBusinessId = catalogScopeBusinessId || undefined;
      if (creating) {
        if (!canCreate) return;
        const created = await createRoleRequest(accessToken, {
          name: name.trim(),
          key: key.trim() || undefined,
          description: description.trim(),
          dataScope,
          permissions,
          state,
          businessId: scopeBusinessId,
        });
        showToast("Rol creado.", "success");
        setCreating(false);
        await load();
        setSelectedId(created.id);
      } else if (selected) {
        if (!canUpdate) return;
        await updateRoleRequest(accessToken, selected.id, {
          name: name.trim(),
          description: description.trim(),
          ...(isSystem ? {} : { dataScope }),
          permissions,
          state,
          businessId: scopeBusinessId,
        });
        showToast("Rol actualizado.", "success");
        await load();
      }
    } catch (err) {
      showToast(
        err instanceof ApiError ? err.message : "No se pudo guardar.",
        "danger",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const { withAccess, total } = modulesWithAccess(catalog, permMap);
  const selectClass =
    "h-[42px] w-full rounded-[var(--radius-md)] border border-[var(--color-tremor-border)] bg-white px-3.5 text-[13px] text-[var(--color-nachipa-body)] outline-none focus:border-[var(--color-brand-sky)] focus:ring-2 focus:ring-[color-mix(in_srgb,var(--color-brand-sky)_25%,transparent)]";

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <Topbar
        breadcrumb="Roles y permisos"
        breadcrumbIcon={Shield}
        actions={<UserMenu />}
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-6 pb-6 pt-4">
        <PageHeader
          crumbs={[
            { label: "Sistema" },
            { label: "Roles y permisos" },
          ]}
          title="Roles y permisos"
          description="Definí qué puede ver y hacer cada perfil. El alcance limita los datos; los checks, las acciones."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {/* S3b: filtrar matriz por módulos activos de la empresa. */}
              {isSuperadmin ? (
                <label className="flex items-center gap-2 text-[12px] text-[var(--color-nachipa-secondary)]">
                  <span className="shrink-0">Empresa (matriz)</span>
                  <select
                    className="h-9 max-w-[220px] rounded-[var(--radius-md)] border border-[var(--color-tremor-border)] bg-white px-2.5 text-[13px] text-[var(--color-nachipa-body)] outline-none focus:border-[var(--color-brand-sky)]"
                    value={catalogBusinessId}
                    onChange={(e) => setCatalogBusinessId(e.target.value)}
                    aria-label="Empresa para filtrar la matriz de permisos"
                  >
                    <option value="">Todas (catálogo completo)</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {displayBusinessName(b.name)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {canCreate ? (
                <Button
                  type="button"
                  className="!w-auto shrink-0"
                  onClick={startCreate}
                >
                  <Plus className="size-4" strokeWidth={1.5} aria-hidden />
                  Nuevo rol
                </Button>
              ) : null}
            </div>
          }
        />

        <div className="flex min-h-0 min-w-0 flex-1 gap-4 overflow-hidden">
          {/* Lista de roles (Figma columna izquierda). */}
          <aside className="flex w-[300px] shrink-0 flex-col overflow-hidden rounded-2xl border border-[var(--color-tremor-border)] bg-white">
            <div className="border-b border-[var(--color-tremor-border)] px-4 py-3">
              <h2 className="text-[13px] font-semibold text-[var(--color-nachipa-title)]">
                Roles
              </h2>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {loading ? (
                <p className="px-2 py-4 text-[13px] text-[var(--color-nachipa-secondary)]">
                  Cargando…
                </p>
              ) : null}
              {roles.map((role) => {
                const map = permissionsToMap(role.permissions);
                const stats = modulesWithAccess(catalog, map);
                const active = !creating && role.id === selectedId;
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => {
                      setCreating(false);
                      setSelectedId(role.id);
                    }}
                    className={[
                      "mb-1 flex w-full flex-col gap-1.5 rounded-[var(--radius-md)] px-3 py-2.5 text-left",
                      active
                        ? "bg-[var(--color-nachipa-tab,#f4f4f5)]"
                        : "hover:bg-[var(--color-nachipa-bg-page)]",
                    ].join(" ")}
                  >
                    <span className="text-[13px] font-semibold text-[var(--color-nachipa-title)]">
                      {role.name}
                    </span>
                    <span className="text-[12px] text-[var(--color-nachipa-secondary)]">
                      {role.key} ·{" "}
                      {SCOPE_LABELS[role.dataScope] ?? role.dataScope}
                    </span>
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--color-nachipa-bg-page)]">
                        <div
                          className="h-full rounded-full bg-[var(--color-nachipa-primary,#004c8c)]"
                          style={{
                            width: `${stats.total ? (stats.withAccess / stats.total) * 100 : 0}%`,
                          }}
                        />
                      </div>
                      <span className="shrink-0 text-[11px] tabular-nums text-[var(--color-nachipa-muted)]">
                        {stats.withAccess}/{stats.total}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="border-t border-[var(--color-tremor-border)] px-4 py-3 text-[11px] leading-4 text-[var(--color-nachipa-secondary)]">
              <p className="mb-1 font-semibold text-[var(--color-nachipa-title)]">
                Alcance de datos
              </p>
              <p>Todo el sistema · Empresa · Nave/lugar · Externo</p>
            </div>
          </aside>

          {/* Editor (Figma panel derecho). */}
          <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--color-tremor-border)] bg-white">
            {!creating && !selected ? (
              <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--color-nachipa-secondary)]">
                Seleccioná un rol o creá uno nuevo.
              </div>
            ) : (
              <form
                onSubmit={onSave}
                className="flex min-h-0 flex-1 flex-col"
                noValidate
              >
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--color-tremor-border)] px-5 py-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <Shield
                      className="size-5 shrink-0 text-[var(--color-icon-default)]"
                      strokeWidth={1.5}
                      aria-hidden
                    />
                    <h2 className="truncate text-[15px] font-semibold text-[var(--color-nachipa-title)]">
                      {creating
                        ? "Nuevo rol"
                        : canEditForm
                          ? `Editar rol · ${selected?.name ?? ""}`
                          : `Ver rol · ${selected?.name ?? ""}`}
                    </h2>
                    {isSystem ? (
                      <span className="rounded-full bg-[var(--color-nachipa-tab,#f4f4f5)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-nachipa-secondary)]">
                        Rol de sistema
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[12px] text-[var(--color-nachipa-secondary)]">
                      Rol activo
                    </span>
                    <Toggle
                      checked={state}
                      onChange={setState}
                      disabled={!canEditForm}
                      aria-label="Rol activo"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                  <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <TextField
                      label="Nombre *"
                      name="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                      disabled={!canEditForm}
                    />
                    <TextField
                      label="Clave"
                      name="key"
                      value={key}
                      onChange={(e) => setKey(e.target.value)}
                      disabled={!canEditForm || !creating || isSystem}
                      placeholder="se-deriva-del-nombre"
                    />
                    <label className="flex flex-col gap-1.5 sm:col-span-2">
                      <span className="text-[13px] font-medium text-[var(--color-nachipa-title)]">
                        Descripción
                      </span>
                      <textarea
                        className={`${selectClass} h-20 resize-none py-2`}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        maxLength={300}
                        disabled={!canEditForm}
                      />
                    </label>
                  </div>

                  <div className="mb-5">
                    <p className="mb-2 text-[13px] font-medium text-[var(--color-nachipa-title)]">
                      Alcance de datos
                    </p>
                    <div
                      className="inline-flex flex-wrap gap-1 rounded-[var(--radius-md)] bg-[var(--color-nachipa-bg-page)] p-1"
                      role="group"
                      aria-label="Alcance de datos"
                    >
                      {SCOPE_OPTIONS.map((scope) => {
                        const active = dataScope === scope;
                        const scopeDisabled = isSystem || !canEditForm;
                        return (
                          <button
                            key={scope}
                            type="button"
                            disabled={scopeDisabled}
                            onClick={() => setDataScope(scope)}
                            className={[
                              "rounded-[var(--radius-sm)] px-3 py-1.5 text-[12px] font-medium",
                              active
                                ? "bg-white text-[var(--color-nachipa-title)] shadow-sm"
                                : "text-[var(--color-nachipa-secondary)]",
                              scopeDisabled ? "opacity-60" : "",
                            ].join(" ")}
                          >
                            {SCOPE_LABELS[scope]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tabla permiso → módulo: lectura; interruptores viven en Empresas. */}
                  <div className="mb-5 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-tremor-border)]">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--color-tremor-border)] px-3 py-2">
                      <p className="text-[13px] font-medium text-[var(--color-nachipa-title)]">
                        Acceso por módulo
                      </p>
                      <p className="text-[12px] text-[var(--color-nachipa-secondary)]">
                        {isSuperadmin ? (
                          <>
                            Los interruptores se cambian en{" "}
                            <Link
                              to="/empresas"
                              className="font-medium text-[var(--color-nachipa-primary,#004c8c)] hover:underline"
                            >
                              Empresas
                            </Link>
                            .
                          </>
                        ) : (
                          "Prevención apagada no oculta tripulación ni documentos."
                        )}
                      </p>
                    </div>
                    <table className="w-full min-w-[480px] border-collapse text-left text-[12px]">
                      <thead>
                        <tr>
                          <TableHeaderCell rounded="left">Permiso</TableHeaderCell>
                          <TableHeaderCell>Módulo</TableHeaderCell>
                          <th className="h-9 rounded-r-lg border-b border-[var(--color-tremor-border)] bg-[var(--color-table-head-bg,#f8f9fb)] px-3 text-[12px] font-semibold text-[var(--color-table-head-text,#6b6b73)]">
                            Estado
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {MODULE_ACCESS_ROWS.map((row) => (
                          <tr
                            key={row.key}
                            className="border-t border-[var(--color-nachipa-border-subtle)]"
                          >
                            <td className="h-10 px-3 text-[12px] text-[var(--color-nachipa-body)]">
                              {row.permissions}
                            </td>
                            <td className="h-10 px-3 text-[13px] font-medium text-[var(--color-nachipa-title)]">
                              {row.module}
                            </td>
                            <td className="h-10 px-3 text-[12px] text-[var(--color-nachipa-secondary)]">
                              {moduleStatusLabel(row.key, catalog?.modules ?? null)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-tremor-border)]">
                    <table className="w-full min-w-[640px] border-collapse text-left text-[12px]">
                      <thead>
                        <tr>
                          {/* Módulo: redondeado izquierdo (Figma TableHeaderCell). */}
                          <TableHeaderCell rounded="left">Módulo</TableHeaderCell>
                          {ACTION_COLUMNS.map((col, i) => {
                            /* La última columna de acción lleva radio derecho (Figma). */
                            const isLast = i === ACTION_COLUMNS.length - 1;
                            return (
                              <th
                                key={col.key}
                                className={[
                                  "h-9 w-20 border-b border-[var(--color-tremor-border)] bg-[var(--color-table-head-bg,#f8f9fb)] px-2 text-center text-[12px] font-semibold text-[var(--color-table-head-text,#6b6b73)]",
                                  isLast ? "rounded-r-lg" : "",
                                ]
                                  .filter(Boolean)
                                  .join(" ")}
                              >
                                {col.label}
                              </th>
                            );
                          })}
                        </tr>
                      </thead>
                      <tbody>
                        {catalog?.catalog.map((mod) => (
                          <Fragment key={mod.module}>
                            <tr>
                              <td
                                colSpan={ACTION_COLUMNS.length + 1}
                                className="bg-[var(--color-nachipa-bg-page)] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--color-nachipa-muted)]"
                              >
                                {mod.module}
                              </td>
                            </tr>
                            {mod.items.map((item) => (
                              <tr
                                key={item.resource}
                                className="border-t border-[var(--color-nachipa-border-subtle)]"
                              >
                                <td className="h-10 px-3 text-[var(--color-nachipa-title)]">
                                  <span className="inline-flex flex-wrap items-baseline gap-2">
                                    <span className="text-[13px] font-medium">
                                      {item.label}
                                    </span>
                                    {item.hint ? (
                                      <span className="text-[12px] font-normal text-[var(--color-nachipa-secondary)]">
                                        {item.hint}
                                      </span>
                                    ) : null}
                                  </span>
                                </td>
                                {ACTION_COLUMNS.map((col) => {
                                  const allowed = item.actions.includes(
                                    col.key,
                                  );
                                  const checked =
                                    permMap.get(item.resource)?.has(col.key) ??
                                    false;
                                  return (
                                    <td
                                      key={col.key}
                                      className="h-10 px-2 text-center"
                                    >
                                      {allowed ? (
                                        <input
                                          type="checkbox"
                                          className="size-4 accent-[var(--color-nachipa-primary,#004c8c)]"
                                          checked={checked}
                                          disabled={!canEditForm}
                                          onChange={() =>
                                            toggleAction(
                                              item.resource,
                                              col.key,
                                            )
                                          }
                                          aria-label={`${item.label} ${col.label}`}
                                        />
                                      ) : (
                                        <span className="text-[var(--color-nachipa-muted)]">
                                          —
                                        </span>
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--color-tremor-border)] px-5 py-3">
                  <p className="text-[12px] text-[var(--color-nachipa-secondary)]">
                    {withAccess} de {total} módulos con acceso
                    {!canEditForm
                      ? " · Solo lectura"
                      : ""}
                  </p>
                  <div className="flex gap-3">
                    {creating ? (
                      <button
                        type="button"
                        onClick={cancelCreate}
                        disabled={submitting}
                        className="inline-flex h-9 items-center rounded-[var(--radius-md)] bg-[var(--color-nachipa-tab,#f4f4f5)] px-3.5 text-[13px] font-medium text-[var(--color-nachipa-body)] hover:brightness-95 disabled:opacity-60"
                      >
                        Cancelar
                      </button>
                    ) : null}
                    {canEditForm ? (
                      <Button
                        type="submit"
                        className="!h-9 !w-auto"
                        disabled={submitting}
                      >
                        {submitting
                          ? "Guardando…"
                          : creating
                            ? "Crear rol"
                            : "Guardar cambios"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
