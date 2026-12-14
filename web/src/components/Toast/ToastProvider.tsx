import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Toast, type ToastTone } from "./Toast";

/** Entrada en la cola de toasts. */
type ToastItem = {
  id: string;
  message: string;
  tone: ToastTone;
};

/** API pública para disparar toasts desde cualquier pantalla. */
type ToastApi = {
  /** Muestra un toast arriba a la derecha (auto-cierre ~4s). */
  showToast: (message: string, tone?: ToastTone) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

/** Duración visible del toast (ms). */
const TOAST_MS = 4000;

/** Máximo de toasts apilados a la vez. */
const MAX_TOASTS = 3;

/**
 * ID de toast sin depender de crypto.randomUUID.
 * En HTTP + IP (p. ej. http://192.168.x.x) randomUUID no existe (solo HTTPS/localhost);
 * si falla acá, el login MFA no llega a navegar al panel.
 */
function newToastId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback: getRandomValues sí está en contextos no seguros.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Proveedor + viewport fijo (Figma: flotante arriba a la derecha).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "success") => {
      const id = newToastId();
      setItems((prev) => [{ id, message, tone }, ...prev].slice(0, MAX_TOASTS));
      window.setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const api = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed right-4 top-4 z-[200] flex flex-col gap-2"
        aria-live="polite"
      >
        {items.map((item) => (
          <div key={item.id} className="pointer-events-auto">
            <Toast
              message={item.message}
              tone={item.tone}
              onClose={() => dismiss(item.id)}
            />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Hook para disparar toasts (exige ToastProvider). */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast debe usarse dentro de ToastProvider");
  }
  return ctx;
}
