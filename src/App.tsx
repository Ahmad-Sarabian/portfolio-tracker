import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { ensureInitialized, recomputeHistory } from '@/db/repositories';
import { useHashRoute, type RouteKey } from '@/state/useHashRoute';
import { usePortfolioModel } from '@/state/usePortfolioModel';
import { useToast } from '@/state/toast';
import { AppShell } from '@/ui/layout/AppShell';
import { Button, Notice, PageLoader } from '@/ui/components/primitives';
import { DashboardPage } from '@/ui/pages/DashboardPage';
import { PortfolioPage } from '@/ui/pages/PortfolioPage';
import { TransactionsPage } from '@/ui/pages/TransactionsPage';
import { CashPage } from '@/ui/pages/CashPage';
import { PerformancePage } from '@/ui/pages/PerformancePage';
import { SettingsPage } from '@/ui/pages/SettingsPage';

/* ------------------------------------------------------------------ */
/*                    مرز خطا برای جلوگیری از صفحهٔ سفید               */
/* ------------------------------------------------------------------ */

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // فقط در کنسول خود مرورگر؛ هیچ داده‌ای به بیرون ارسال نمی‌شود.
    console.error('Unexpected UI error:', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div dir="rtl" className="flex min-h-screen items-center justify-center px-4">
          <div className="card w-full max-w-md p-6 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-loss/25 bg-loss-soft text-loss">
              <AlertTriangle size={22} />
            </div>
            <h1 className="text-[16px] font-bold text-ink-900">خطای غیرمنتظره در نمایش صفحه</h1>
            <p className="mt-2 text-[12.5px] leading-6 text-ink-500">
              داده‌های ذخیره‌شدهٔ شما در این مرورگر سالم هستند؛ این خطا فقط در نمایش رخ داده است. با بارگذاری دوباره، برنامه از نو باز می‌شود.
            </p>
            <p dir="ltr" className="mt-3 rounded-xl bg-paper-soft px-3 py-2 text-left font-mono text-[11px] text-ink-500">
              {this.state.error.message}
            </p>
            <Button className="mt-4" icon={<RotateCcw size={15} />} onClick={() => window.location.reload()}>
              بارگذاری دوبارهٔ برنامه
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ */
/*                            مسیریابی صفحات                          */
/* ------------------------------------------------------------------ */

function RouteView({ route, model }: { route: RouteKey; model: NonNullable<ReturnType<typeof usePortfolioModel>['model']> }) {
  switch (route) {
    case 'dashboard':
      return <DashboardPage model={model} />;
    case 'portfolio':
      return <PortfolioPage model={model} />;
    case 'transactions':
      return <TransactionsPage model={model} />;
    case 'cash':
      return <CashPage model={model} />;
    case 'performance':
      return <PerformancePage model={model} />;
    case 'settings':
      return <SettingsPage model={model} />;
    default:
      return <DashboardPage model={model} />;
  }
}

export default function App() {
  const { route } = useHashRoute();
  const { loading, model } = usePortfolioModel();
  const toast = useToast();
  const [initError, setInitError] = useState<string | null>(null);
  const autoRecomputeTried = useRef(false);

  // ایجاد پرتفوی پیش‌فرض و مقادیر اولیه در اولین اجرا
  useEffect(() => {
    let cancelled = false;
    ensureInitialized().catch((e: unknown) => {
      if (!cancelled) setInitError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // اگر به هر دلیلی Snapshotها «نیازمند بازمحاسبه» مانده باشند (مثلاً پس از بازیابی فایل)، یک‌بار خودکار بازمحاسبه می‌شوند.
  useEffect(() => {
    if (!model || model.dirtySnapshotCount === 0 || autoRecomputeTried.current) return;
    autoRecomputeTried.current = true;
    void recomputeHistory().then((res) => {
      if (res.ok) {
        if ((res.value?.changed ?? 0) > 0) toast.info('تاریخچهٔ روزانه بر اساس آخرین رویدادها بازمحاسبه شد.');
      } else {
        toast.warning(res.errors[0] ?? 'بازمحاسبهٔ خودکار تاریخچه انجام نشد؛ از صفحهٔ عملکرد دوباره تلاش کنید.');
      }
    });
  }, [model, toast]);

  if (initError) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center px-4">
        <div className="w-full max-w-md space-y-3">
          <Notice tone="danger">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            <span>
              دسترسی به حافظهٔ محلی مرورگر (IndexedDB) ممکن نشد. اگر در حالت ناشناس یا مرورگر خصوصی هستید، ممکن است ذخیره‌سازی محلی مسدود باشد. جزئیات: {initError}
            </span>
          </Notice>
          <Button icon={<RotateCcw size={15} />} onClick={() => window.location.reload()}>
            تلاش دوباره
          </Button>
        </div>
      </div>
    );
  }

  if (loading || !model) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center">
        <PageLoader label="در حال بارگذاری پرتفوی از حافظهٔ محلی…" />
      </div>
    );
  }

  return (
    <AppShell model={model}>
      <RouteView route={route} model={model} />
    </AppShell>
  );
}
