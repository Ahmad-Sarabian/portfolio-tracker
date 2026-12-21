import type { ReactNode } from 'react';
import {
  ArrowLeftRight,
  Briefcase,
  LayoutDashboard,
  RefreshCw,
  Settings,
  TrendingUp,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { type RouteKey, useHashRoute } from '@/state/useHashRoute';
import { useMarketRefresh, progressLabel } from '@/state/refresh';
import { useOnlineStatus, type PortfolioModel } from '@/state/usePortfolioModel';
import { formatDateTimeTehran, formatJalaliLong, toPersianDigits } from '@/core/formatting';
import { APP_NAME, APP_VERSION } from '@/core/constants';
import { cn } from '../cn';

export const ROUTE_META: Record<RouteKey, { label: string; icon: LucideIcon; hint: string }> = {
  dashboard: { label: 'داشبورد', icon: LayoutDashboard, hint: 'نمای کلی پرتفوی' },
  portfolio: { label: 'پرتفوی', icon: Briefcase, hint: 'دارایی‌ها و ارزش روز' },
  transactions: { label: 'معاملات', icon: ArrowLeftRight, hint: 'خرید، فروش و رویدادهای شرکتی' },
  cash: { label: 'نقدینگی', icon: Wallet, hint: 'موجودی و دفتر گردش نقدی' },
  performance: { label: 'عملکرد', icon: TrendingUp, hint: 'بازده، نمودارها و مقایسه' },
  settings: { label: 'تنظیمات', icon: Settings, hint: 'نمایش، پشتیبان و داده‌ها' },
};

const PRIMARY_NAV: RouteKey[] = ['dashboard', 'portfolio', 'transactions', 'cash', 'performance'];

function BrandMark({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="brand-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#143945" />
          <stop offset="1" stopColor="#0a2029" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#brand-bg)" stroke="rgba(210,159,67,0.45)" strokeWidth="1.5" />
      <rect x="15" y="38" width="7" height="12" rx="1.5" fill="#f5f2ea" />
      <rect x="25" y="32" width="7" height="18" rx="1.5" fill="#f5f2ea" />
      <rect x="35" y="25" width="7" height="25" rx="1.5" fill="#d29f43" />
      <polyline points="14,36 26,28 35,24 49,14" fill="none" stroke="#1fa27e" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="49" cy="14" r="3.6" fill="#d29f43" />
    </svg>
  );
}

function RefreshControl({ compact = false }: { compact?: boolean }) {
  const { busy, progress, refreshAll } = useMarketRefresh();
  return (
    <button
      type="button"
      onClick={() => void refreshAll(false)}
      disabled={busy}
      title={busy ? progressLabel(progress) : 'به‌روزرسانی قیمت‌ها و شاخص‌ها از TSETMC'}
      aria-label={busy ? progressLabel(progress) : 'به‌روزرسانی قیمت‌ها از TSETMC'}
      className={cn(
        'inline-flex items-center gap-2 rounded-xl border transition-colors disabled:cursor-wait',
        compact
          ? 'h-9 w-9 justify-center border-paper-line bg-white text-ink-600 hover:border-ink-300 hover:text-ink-900'
          : 'border-white/15 bg-white/5 px-3 py-2 text-[12px] text-paper hover:bg-white/10',
      )}
    >
      <RefreshCw size={compact ? 16 : 14} className={busy ? 'animate-spin text-brass-400' : ''} />
      {!compact ? <span className="max-w-[11rem] truncate">{busy ? progressLabel(progress) : 'به‌روزرسانی قیمت‌ها'}</span> : null}
    </button>
  );
}

function ConnectionPill({ online, dark = false }: { online: boolean; dark?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium',
        dark
          ? online
            ? 'border-gain-bright/30 bg-gain/20 text-[#9be6cf]'
            : 'border-brass-400/40 bg-brass-500/20 text-brass-200'
          : online
            ? 'border-gain/25 bg-gain-soft text-gain-strong'
            : 'border-brass-300 bg-brass-50 text-brass-800',
      )}
    >
      {online ? <Wifi size={12} /> : <WifiOff size={12} />}
      {online ? 'آنلاین' : 'آفلاین — داده‌های ذخیره‌شده'}
    </span>
  );
}

export function AppShell({ model, children }: { model: PortfolioModel | null; children: ReactNode }) {
  const { route, navigate } = useHashRoute();
  const online = useOnlineStatus();
  const status = model?.marketStatus;
  const dirty = model?.dirtySnapshotCount ?? 0;

  return (
    <div className="min-h-screen">
      {/* نوار کناری دسکتاپ */}
      <aside className="ink-pattern fixed inset-y-0 right-0 z-40 hidden w-64 flex-col border-l border-white/10 text-paper lg:flex">
        <div className="flex items-center gap-3 px-5 pb-6 pt-6">
          <BrandMark size={40} />
          <div className="min-w-0">
            <div className="text-[16px] font-extrabold tracking-tight">{APP_NAME}</div>
            <div className="mt-0.5 text-[11px] text-brass-200/80">دفتر سرمایه‌گذاری شخصی شما</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3" aria-label="ناوبری اصلی">
          {(Object.keys(ROUTE_META) as RouteKey[]).map((key) => {
            const meta = ROUTE_META[key];
            const Icon = meta.icon;
            const active = route === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right text-[13.5px] transition-all',
                  active ? 'bg-white/[0.09] text-paper font-semibold shadow-[inset_-2px_0_0_0_#d29f43]' : 'text-paper/65 hover:bg-white/[0.05] hover:text-paper',
                )}
              >
                <Icon size={18} className={active ? 'text-brass-300' : 'text-paper/50 group-hover:text-paper/85'} />
                <span className="flex-1">{meta.label}</span>
                {key === 'settings' && dirty > 0 ? <span className="h-2 w-2 rounded-full bg-brass-400" /> : null}
              </button>
            );
          })}
        </nav>

        <div className="mx-3 mb-4 rounded-2xl border border-white/10 bg-white/[0.045] p-3.5">
          <div className="flex items-center justify-between">
            <ConnectionPill online={online} dark />
            <RefreshControl compact />
          </div>
          <div className="mt-3 space-y-1 text-[11px] leading-5 text-paper/65">
            <div>
              آخرین روز معاملاتی:{' '}
              <span className="font-semibold text-paper/90">{status?.lastMarketDate ? formatJalaliLong(status.lastMarketDate, { withWeekday: false }) : 'نامشخص'}</span>
            </div>
            <div>
              آخرین دریافت: <span className="font-semibold text-paper/90">{status?.fetchedAt ? formatDateTimeTehran(status.fetchedAt) : 'هنوز انجام نشده'}</span>
            </div>
          </div>
          <div className="mt-3 border-t border-white/10 pt-2.5 text-[10.5px] text-paper/40">
            داده‌ها فقط روی همین مرورگر ذخیره می‌شوند · نسخهٔ {toPersianDigits(APP_VERSION)}
          </div>
        </div>
      </aside>

      {/* محتوای اصلی */}
      <div className="lg:pr-64">
        <header className="sticky top-0 z-30 border-b border-paper-line/70 bg-paper/85 backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <span className="lg:hidden">
                <BrandMark size={30} />
              </span>
              <div className="leading-tight">
                <div className="text-[15px] font-bold text-ink-900">{ROUTE_META[route].label}</div>
                <div className="hidden text-[11px] text-ink-400 sm:block">{ROUTE_META[route].hint}</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="hidden md:inline-flex">
                <ConnectionPill online={online} />
              </span>
              <span className="md:hidden">
                <span
                  className={cn(
                    'inline-flex h-9 w-9 items-center justify-center rounded-xl border',
                    online ? 'border-gain/25 bg-gain-soft text-gain-strong' : 'border-brass-300 bg-brass-50 text-brass-800',
                  )}
                  title={online ? 'آنلاین' : 'آفلاین — داده‌های ذخیره‌شده'}
                >
                  {online ? <Wifi size={15} /> : <WifiOff size={15} />}
                </span>
              </span>
              <RefreshControl compact />
              {route !== 'settings' ? (
                <button
                  type="button"
                  onClick={() => navigate('settings')}
                  aria-label="تنظیمات"
                  title="تنظیمات"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-paper-line bg-white text-ink-600 transition-colors hover:border-ink-300 hover:text-ink-900"
                >
                  <Settings size={16} />
                </button>
              ) : null}
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-4 pb-28 pt-4 sm:px-6 sm:pt-5 lg:pb-12">{children}</main>
      </div>

      {/* ناوبری پایین موبایل */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-paper-line/70 bg-paper-soft/95 backdrop-blur-md safe-bottom lg:hidden"
        aria-label="ناوبری موبایل"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5 px-2 pt-1.5">
          {PRIMARY_NAV.map((key) => {
            const meta = ROUTE_META[key];
            const Icon = meta.icon;
            const active = route === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => navigate(key)}
                aria-current={active ? 'page' : undefined}
                className={cn('flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-medium transition-colors', active ? 'text-ink-900' : 'text-ink-400 hover:text-ink-700')}
              >
                <span className={cn('flex h-8 w-12 items-center justify-center rounded-xl transition-colors', active ? 'bg-ink-900 text-brass-300' : '')}>
                  <Icon size={18} />
                </span>
                {meta.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export { BrandMark, ConnectionPill };
