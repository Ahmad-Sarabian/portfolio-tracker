import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

type ToastKind = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
  /** نمایش نتیجهٔ یک عملیات با پیام‌های خطا/هشدار */
  result: (res: { ok: boolean; errors?: string[]; warnings?: string[] }, successMessage: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = idRef.current++;
      setItems((prev) => [...prev.slice(-4), { id, kind, message }]);
      const ttl = kind === 'error' || kind === 'warning' ? 7000 : 3800;
      window.setTimeout(() => dismiss(id), ttl);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => push('success', m),
      error: (m) => push('error', m),
      info: (m) => push('info', m),
      warning: (m) => push('warning', m),
      result: (res, successMessage) => {
        if (res.ok) {
          if (res.warnings && res.warnings.length > 0) {
            push('warning', `${successMessage} — ${res.warnings[0]}`);
          } else {
            push('success', successMessage);
          }
        } else {
          const first = res.errors?.[0] ?? 'عملیات ناموفق بود.';
          const extra = res.errors && res.errors.length > 1 ? ` (${res.errors.length - 1} خطای دیگر)` : '';
          push('error', `${first}${extra}`);
        }
      },
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[90] flex flex-col items-center gap-2 px-4 pb-24 sm:pb-6 lg:pr-72" aria-live="polite">
        {items.map((t) => (
          <ToastCard key={t.id} item={t} onClose={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ item, onClose }: { item: ToastItem; onClose: () => void }) {
  const styles: Record<ToastKind, string> = {
    success: 'bg-ink-900 text-paper border-gain-bright/50',
    error: 'bg-loss-strong text-white border-white/20',
    warning: 'bg-brass-100 text-brass-900 border-brass-300',
    info: 'bg-ink-800 text-paper border-white/10',
  };
  const Icon = item.kind === 'success' ? CheckCircle2 : item.kind === 'error' ? XCircle : item.kind === 'warning' ? AlertTriangle : Info;
  const iconColor =
    item.kind === 'success' ? 'text-gain-bright' : item.kind === 'error' ? 'text-white' : item.kind === 'warning' ? 'text-brass-700' : 'text-brass-300';
  return (
    <div
      role={item.kind === 'error' ? 'alert' : 'status'}
      className={`pointer-events-auto flex w-full max-w-md items-start gap-2.5 rounded-2xl border px-4 py-3 text-[13.5px] shadow-pop animate-slide-up ${styles[item.kind]}`}
    >
      <Icon className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${iconColor}`} size={18} />
      <div className="min-w-0 flex-1 leading-6">{item.message}</div>
      <button type="button" onClick={onClose} className="shrink-0 rounded-lg p-1 opacity-70 transition hover:opacity-100" aria-label="بستن پیام">
        <X size={16} />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
