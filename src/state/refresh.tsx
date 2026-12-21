import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  refreshAllMarketData,
  refreshAsset,
  type MarketProgress,
  type RefreshOutcome,
} from '@/services/marketData/marketService';
import { useToast } from './toast';

interface RefreshApi {
  busy: boolean;
  progress: MarketProgress | null;
  lastOutcome: RefreshOutcome | null;
  refreshAll: (force?: boolean) => Promise<RefreshOutcome | null>;
  refreshOne: (assetId: string, force?: boolean) => Promise<RefreshOutcome | null>;
}

const RefreshContext = createContext<RefreshApi | null>(null);

function isOfflineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function MarketRefreshProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<MarketProgress | null>(null);
  const [lastOutcome, setLastOutcome] = useState<RefreshOutcome | null>(null);
  const busyRef = useRef(false);

  const refreshAll = useCallback(
    async (force = false): Promise<RefreshOutcome | null> => {
      if (busyRef.current) return null;
      if (isOfflineNow()) {
        toast.warning('اتصال اینترنت برقرار نیست؛ قیمت‌های ذخیره‌شدهٔ قبلی قابل مشاهده و استفاده هستند.');
        return null;
      }
      busyRef.current = true;
      setBusy(true);
      setProgress({ step: 'overview', current: 0, total: 1 });
      try {
        const outcome = await refreshAllMarketData({ force, onProgress: setProgress });
        setLastOutcome(outcome);
        if (outcome.ok) {
          if (outcome.errors.length > 0) {
            toast.warning(`به‌روزرسانی انجام شد، اما ${outcome.errors.length} مورد دریافت نشد: ${outcome.errors[0]}`);
          } else if (outcome.warnings.length > 0) {
            toast.warning(`قیمت‌ها به‌روزرسانی شد — ${outcome.warnings[0]}`);
          } else {
            toast.success('قیمت‌ها و شاخص‌ها از TSETMC به‌روزرسانی و تاریخچه بازمحاسبه شد.');
          }
        } else {
          toast.error(outcome.errors[0] ?? 'به‌روزرسانی دادهٔ بازار ناموفق بود؛ داده‌های قبلی دست‌نخورده ماند.');
        }
        return outcome;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        toast.error(`خطای غیرمنتظره در به‌روزرسانی: ${msg}`);
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
        setProgress(null);
      }
    },
    [toast],
  );

  const refreshOne = useCallback(
    async (assetId: string, force = true): Promise<RefreshOutcome | null> => {
      if (isOfflineNow()) {
        toast.warning('اتصال اینترنت برقرار نیست؛ قیمت‌های ذخیره‌شدهٔ قبلی قابل مشاهده هستند.');
        return null;
      }
      try {
        const outcome = await refreshAsset(assetId, { force });
        setLastOutcome(outcome);
        if (outcome.ok && outcome.errors.length === 0) {
          toast.success('قیمت و تاریخچهٔ نماد از TSETMC به‌روزرسانی شد.');
        } else if (outcome.ok) {
          toast.warning(`به‌روزرسانی ناقص بود: ${outcome.errors[0]}`);
        } else {
          toast.error(outcome.errors[0] ?? 'دریافت قیمت نماد ناموفق بود؛ قیمت قبلی دست‌نخورده ماند.');
        }
        return outcome;
      } catch (e) {
        toast.error(`خطای غیرمنتظره در دریافت قیمت: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    },
    [toast],
  );

  const api = useMemo<RefreshApi>(() => ({ busy, progress, lastOutcome, refreshAll, refreshOne }), [busy, progress, lastOutcome, refreshAll, refreshOne]);
  return <RefreshContext.Provider value={api}>{children}</RefreshContext.Provider>;
}

export function useMarketRefresh(): RefreshApi {
  const ctx = useContext(RefreshContext);
  if (!ctx) throw new Error('useMarketRefresh must be used within MarketRefreshProvider');
  return ctx;
}

/** متن پیشرفت برای نمایش در دکمه/نوار وضعیت */
export function progressLabel(p: MarketProgress | null): string {
  if (!p) return '';
  switch (p.step) {
    case 'overview':
      return 'دریافت وضعیت بازار…';
    case 'indices':
      return `دریافت تاریخچهٔ ${p.detail ?? 'شاخص'}…`;
    case 'quote':
      return `دریافت قیمت ${p.detail ?? ''} (${p.current} از ${p.total})`;
    case 'history':
      return `دریافت تاریخچهٔ ${p.detail ?? ''} (${p.current} از ${p.total})`;
    case 'saving':
      return 'ذخیره و بازمحاسبهٔ تاریخچه…';
    default:
      return 'به‌روزرسانی کامل شد';
  }
}
