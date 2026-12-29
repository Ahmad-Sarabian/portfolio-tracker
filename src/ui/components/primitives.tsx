import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, ChevronDown, HelpCircle, Loader2, X } from 'lucide-react';
import { cn } from '../cn';

/* ------------------------------------------------------------------ */
/*                               Button                               */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'brass' | 'dark';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  fullWidth?: boolean;
}

const BTN_VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-ink-900 text-paper hover:bg-ink-800 active:bg-ink-950 border border-ink-900 shadow-sm',
  dark: 'bg-ink-800 text-paper hover:bg-ink-700 border border-ink-700 shadow-sm',
  secondary: 'bg-white text-ink-800 border border-paper-line hover:border-ink-300 hover:bg-paper-soft',
  ghost: 'bg-transparent text-ink-600 hover:bg-ink-900/5 hover:text-ink-900 border border-transparent',
  danger: 'bg-loss text-white hover:bg-loss-strong border border-loss shadow-sm',
  brass: 'bg-brass-400 text-ink-950 hover:bg-brass-300 border border-brass-400 shadow-sm font-semibold',
};
const BTN_SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-[12.5px] rounded-lg gap-1.5',
  md: 'h-10 px-4 text-[13.5px] rounded-xl gap-2',
  lg: 'h-12 px-5 text-[15px] rounded-2xl gap-2.5',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, icon, fullWidth, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap font-medium transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50 select-none',
        BTN_VARIANT[variant],
        BTN_SIZE[size],
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="animate-spin" size={size === 'sm' ? 14 : 17} /> : icon}
      {children}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  tone?: 'default' | 'danger' | 'brass';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tone = 'default', className, children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-10 w-10 sm:h-9 sm:w-9 items-center justify-center rounded-xl border border-transparent transition-colors',
        tone === 'default' && 'text-ink-500 hover:bg-ink-900/5 hover:text-ink-900',
        tone === 'danger' && 'text-loss hover:bg-loss-soft',
        tone === 'brass' && 'text-brass-600 hover:bg-brass-100',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

/* ------------------------------------------------------------------ */
/*                             Surfaces                               */
/* ------------------------------------------------------------------ */

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('card', className)} {...rest}>
      {children}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
  icon,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-3 flex flex-wrap items-end justify-between gap-x-3 gap-y-2', className)}>
      <div className="min-w-0 flex-1 basis-52">
        <h2 className="flex items-center gap-2 text-[15.5px] font-bold text-ink-900">
          {icon ? <span className="text-brass-600">{icon}</span> : null}
          <span>{title}</span>
        </h2>
        {subtitle ? <p className="mt-0.5 text-[12.5px] leading-5 text-ink-500">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

type BadgeTone = 'neutral' | 'gain' | 'loss' | 'brass' | 'ink' | 'warn' | 'outline';

const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: 'bg-ink-900/6 text-ink-600 border-ink-900/10',
  gain: 'bg-gain-soft text-gain-strong border-gain/25',
  loss: 'bg-loss-soft text-loss-strong border-loss/25',
  brass: 'bg-brass-100 text-brass-800 border-brass-300/70',
  ink: 'bg-ink-900 text-paper border-ink-900',
  warn: 'bg-amber-50 text-amber-800 border-amber-300/70',
  outline: 'bg-transparent text-ink-500 border-paper-line',
};

export function Badge({ tone = 'neutral', children, className }: { tone?: BadgeTone; children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium leading-5 whitespace-nowrap', BADGE_TONE[tone], className)}>
      {children}
    </span>
  );
}

export function Spinner({ size = 18, className }: { size?: number; className?: string }) {
  return <Loader2 className={cn('animate-spin text-brass-500', className)} size={size} />;
}

export function PageLoader({ label = 'در حال بارگذاری اطلاعات…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-20 text-ink-500">
      <Spinner size={26} />
      <span className="text-[13px]">{label}</span>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  tone = 'default',
}: {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: 'default' | 'warning';
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-9 text-center">
      {icon ? (
        <div className={cn('mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border', tone === 'warning' ? 'border-brass-300 bg-brass-50 text-brass-700' : 'border-paper-line bg-paper-soft text-ink-400')}>
          {icon}
        </div>
      ) : null}
      <h3 className="text-[14.5px] font-bold text-ink-800">{title}</h3>
      {description ? <p className="mt-1.5 max-w-sm text-[12.5px] leading-6 text-ink-500">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Notice({
  tone = 'info',
  children,
  className,
  role,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  children: ReactNode;
  className?: string;
  role?: 'status' | 'alert';
}) {
  const styles = {
    info: 'border-ink-200 bg-ink-50 text-ink-700',
    warning: 'border-brass-300 bg-brass-50 text-brass-900',
    danger: 'border-loss/30 bg-loss-soft text-loss-strong',
    success: 'border-gain/25 bg-gain-soft text-gain-strong',
  }[tone];
  return (
    <div role={role ?? (tone === 'danger' ? 'alert' : undefined)} className={cn('flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12.5px] leading-6', styles, className)}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                                Form                                */
/* ------------------------------------------------------------------ */

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
  className,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  const errorId = useId();
  return (
    <div className={cn('min-w-0', className)}>
      {label ? (
        <label htmlFor={htmlFor} className="field-label">
          {label}
        </label>
      ) : null}
      {children}
      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 flex items-start gap-1 text-[12px] leading-5 text-loss-strong">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-[12px] leading-5 text-ink-500">{hint}</p>
      ) : null}
    </div>
  );
}

export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  numeric?: boolean;
  invalid?: boolean;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput({ numeric, invalid, className, ...rest }, ref) {
  return (
    <input
      ref={ref}
      className={cn('input-base', numeric && 'num text-right', invalid && 'border-loss/60 focus:border-loss focus:ring-loss-soft', className)}
      dir={numeric ? 'ltr' : undefined}
      inputMode={numeric ? 'decimal' : undefined}
      autoComplete={numeric ? 'off' : rest.autoComplete}
      {...rest}
    />
  );
});

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean;
  wrapperClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ invalid, className, wrapperClassName, children, ...rest }, ref) {
  return (
    <div className={cn('relative', wrapperClassName)}>
      <select
        ref={ref}
        className={cn('input-base appearance-none pl-9 pr-3.5 cursor-pointer', invalid && 'border-loss/60', className)}
        {...rest}
      >
        {children}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
    </div>
  );
});

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className,
  ariaLabel,
}: {
  options: Array<{ value: T; label: ReactNode }>;
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div role="tablist" aria-label={ariaLabel} className={cn('inline-flex rounded-xl border border-paper-line bg-paper-soft p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex-1 rounded-lg font-medium transition-all duration-150 whitespace-nowrap',
              size === 'sm' ? 'px-2 py-1 text-[11.5px] min-[380px]:text-[12px]' : 'px-2 py-1.5 text-[12px] min-[380px]:text-[13px] sm:px-3.5',
              active ? 'bg-ink-900 text-paper shadow-sm' : 'text-ink-500 hover:text-ink-900',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function InfoHint({ text, className }: { text: string; className?: string }) {
  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const closeTimer = useRef<number | null>(null);

  const clearClose = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    clearClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), 140);
  };
  const openTip = () => {
    clearClose();
    setOpen(true);
  };

  // موقعیت‌دهی Portal: بالای دکمه و هم‌تراز با لبه‌های امن صفحه تا هرگز از ویوپورت بیرون نزند
  useEffect(() => {
    if (!open || !btnRef.current || !tipRef.current) return;
    const compute = () => {
      const btn = btnRef.current;
      const tip = tipRef.current;
      if (!btn || !tip) return;
      const b = btn.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const margin = 8;
      const tw = Math.min(256, vw - margin * 2);
      const th = tip.offsetHeight || 80;
      const center = b.left + b.width / 2;
      const left = Math.min(Math.max(center - tw / 2, margin), Math.max(margin, vw - tw - margin));
      let top = b.top - th - margin;
      if (top < margin) {
        top = b.bottom + margin;
        if (top + th > vh - margin) top = Math.max(margin, vh - th - margin);
      }
      setCoords({ left, top });
    };
    compute();
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', compute, true);
    return () => {
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', compute, true);
    };
  }, [open, text]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (btnRef.current?.contains(target) || tipRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => () => clearClose(), []);

  return (
    <span className={cn('inline-flex align-middle', className)}>
      <button
        ref={btnRef}
        type="button"
        aria-label={text}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={openTip}
        onMouseLeave={scheduleClose}
        className="text-ink-500 transition-colors hover:text-ink-800"
      >
        <HelpCircle size={14} />
      </button>
      {open
        ? createPortal(
            <div
              ref={tipRef}
              id={id}
              role="tooltip"
              dir="rtl"
              onMouseEnter={openTip}
              onMouseLeave={scheduleClose}
              style={{ left: coords?.left ?? 0, top: coords?.top ?? 0, width: 'min(16rem, calc(100vw - 1rem))', visibility: coords ? 'visible' : 'hidden' }}
              className="pointer-events-auto fixed z-[95] rounded-xl bg-ink-900 px-3 py-2 text-right text-[11.5px] font-normal leading-5 text-paper shadow-pop"
            >
              {text}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*                            Modal / Sheet                           */
/* ------------------------------------------------------------------ */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  const maxW = size === 'sm' ? 'sm:max-w-sm' : size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-lg';

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined}>
      <div className="absolute inset-0 bg-ink-950/55 backdrop-blur-[3px] animate-fade-in" onClick={onClose} />
      <div
        ref={panelRef}
        className={cn(
          'relative flex max-h-[92vh] w-full flex-col overflow-hidden border border-paper-line bg-paper-soft shadow-pop animate-sheet rounded-t-3xl sm:animate-pop-in sm:rounded-3xl',
          maxW,
        )}
      >
        {title ? (
          <div className="flex items-start justify-between gap-3 border-b border-paper-line/80 bg-white/70 px-5 pb-3.5 pt-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-[16px] font-bold text-ink-900">
                {title}
              </h2>
              {subtitle ? <p className="mt-1 text-[12px] leading-5 text-ink-500">{subtitle}</p> : null}
            </div>
            <IconButton label="بستن" onClick={onClose} className="-ml-1.5 -mt-1">
              <X size={18} />
            </IconButton>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="border-t border-paper-line/80 bg-white/70 px-5 py-3.5 safe-bottom sm:pb-3.5">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'تأیید',
  cancelLabel = 'انصراف',
  tone = 'default',
  onConfirm,
  onCancel,
  busy = false,
  children,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger' | 'brass';
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onCancel}
      title={title}
      size="sm"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : tone === 'brass' ? 'brass' : 'primary'} onClick={onConfirm} loading={busy}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {message ? <div className="text-[13.5px] leading-7 text-ink-700">{message}</div> : null}
      {children}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/*                         Segmented list rows                        */
/* ------------------------------------------------------------------ */

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-paper-line/80', className)} />;
}
