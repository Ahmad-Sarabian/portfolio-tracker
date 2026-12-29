import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeftRight, BarChart3, CalendarRange, Gauge, Info, LineChart, PieChart as PieIcon, Plus, RefreshCw, RotateCcw, Shield, Table2, Trash2, TrendingUp } from 'lucide-react';
import { db } from '@/db/db';
import { recomputeHistory, deleteAssetIfUnused, removeAssetFromComparison } from '@/db/repositories';
import { useToast } from '@/state/toast';
import { useMarketRefresh } from '@/state/refresh';
import { useHashRoute } from '@/state/useHashRoute';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { MARKET_INDICES } from '@/core/constants';
import { Dec, decToString } from '@/core/decimal';
import { addDaysISO } from '@/core/calendar';
import {
  RANGE_KEYS,
  RANGE_LABELS,
  adjustedCloseSeries,
  computePerformanceMetrics,
  indexValueSeries,
  normalizeSeriesInRange,
  portfolioIndexSeries,
  rangeStartDate,
  type RangeKey,
} from '@/core/financial/performance';
import { buildAdjustedPriceSeriesMap, computeConcentration, computeDrawdown, computePortfolioRisk } from '@/core/financial/risk';
import { computeTradeQuality } from '@/core/financial/trades';
import { buildPriceLookup } from '@/core/financial/valuation';
import { displayUnitLabel, formatJalaliLong, formatJalaliNumeric, formatMoney, formatPercent, formatQuantity } from '@/core/formatting';
import type { IndexData, MarketData, PriceAdjustment } from '@/core/types';
import { isComparableAsset } from '@/core/types';
import { AllocationDonut, ComparisonChart, PnlChart, PortfolioValueChart, type AllocationItem, type ComparisonSeries } from '../charts/charts';
import { ALLOCATION_PALETTE, CHART_COLORS, COMPARISON_SYMBOL_COLORS } from '../charts/palette';
import { Badge, Button, Card, ConfirmDialog, EmptyState, InfoHint, Notice, SectionHeader, SegmentedControl } from '../components/primitives';
import { signToneClass } from '../components/displayHelpers';
import { cn } from '../cn';
import { AddSymbolDialog } from '../dialogs/AddSymbolDialog';
import { RiskSection } from './performance/RiskSection';
import { TradesSection } from './performance/TradesSection';

type PerformanceTab = 'overview' | 'risk' | 'trades';

/** کد رسمی شاخص کل در TSETMC (مرجع بتا، همبستگی و مقایسهٔ هر خرید) */
const TEDPIX_CODE = MARKET_INDICES.find((i) => i.key === 'tedpix')?.code ?? '32097828799138957';

export function PerformancePage({ model }: { model: PortfolioModel }) {
  const toast = useToast();
  const { refreshAll, busy: refreshBusy } = useMarketRefresh();
  const { navigate } = useHashRoute();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const [tab, setTab] = useState<PerformanceTab>('overview');
  const [range, setRange] = useState<RangeKey>('3M');
  const [selectedIndices, setSelectedIndices] = useState<string[]>(['32097828799138957', '67130298613737946']);
  const [selectedBenchmarks, setSelectedBenchmarks] = useState<string[] | null>(null);
  const [benchmarkDialog, setBenchmarkDialog] = useState(false);
  const [removingBenchmark, setRemovingBenchmark] = useState<string | null>(null);
  const [showTable, setShowTable] = useState(false);
  const [recomputing, setRecomputing] = useState(false);

  const snapshots = model.snapshots;
  const firstSnap = snapshots[0] ?? null;
  const lastSnap = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const endDate = lastSnap?.date ?? model.today;
  const rangeStart = rangeStartDate(range, endDate);
  const anchorDate = rangeStart ?? firstSnap?.date ?? null;
  const fromLoad = anchorDate ? addDaysISO(anchorDate, -40) : null;

  // نمادهای فقط-مقایسه و نمادهای داخل پرتفوی که کاربر آن‌ها را به فهرست مقایسه هم افزوده است
  const benchmarks = useMemo(() => model.assets.filter((a) => isComparableAsset(a)), [model.assets]);
  const benchmarkIds = useMemo(() => {
    if (selectedBenchmarks === null) return benchmarks.map((b) => b.id);
    return selectedBenchmarks.filter((id) => benchmarks.some((b) => b.id === id));
  }, [selectedBenchmarks, benchmarks]);
  const benchmarkKey = benchmarkIds.join(',');

  const indexRowsRaw = useLiveQuery(async (): Promise<IndexData[]> => {
    if (!anchorDate || !fromLoad) return [];
    const out: IndexData[] = [];
    for (const idx of MARKET_INDICES) {
      const rows = await db.indexData.where('[code+date]').between([idx.code, fromLoad], [idx.code, '9999-12-31']).toArray();
      out.push(...rows);
    }
    return out;
  }, [anchorDate, fromLoad, endDate]);

  const indexRows = useMemo(() => indexRowsRaw ?? [], [indexRowsRaw]);

  const benchmarkDataRaw = useLiveQuery(async (): Promise<Record<string, { rows: MarketData[]; adjs: PriceAdjustment[] }>> => {
    if (!anchorDate || !fromLoad || benchmarkIds.length === 0) return {};
    const res: Record<string, { rows: MarketData[]; adjs: PriceAdjustment[] }> = {};
    for (const id of benchmarkIds) {
      const rows = await db.marketData.where('[assetId+date]').between([id, fromLoad], [id, '9999-12-31']).toArray();
      const adjs = await db.priceAdjustments.where('assetId').equals(id).toArray();
      res[id] = { rows, adjs };
    }
    return res;
  }, [anchorDate, fromLoad, endDate, benchmarkKey]);
  const benchmarkData = useMemo(() => benchmarkDataRaw ?? {}, [benchmarkDataRaw]);

  const v = model.valuation;

  const metrics = useMemo(
    () => computePerformanceMetrics(snapshots, model.dataset, { date: model.today, value: v.totalPortfolioValue }, { startDate: rangeStart, endDate }),
    [snapshots, model.dataset, model.today, v.totalPortfolioValue, rangeStart, endDate],
  );

  const rangeSnapshots = useMemo(() => snapshots.filter((s) => s.date <= endDate && (rangeStart === null || s.date >= rangeStart)), [snapshots, rangeStart, endDate]);

  // دارایی‌هایی که در بازهٔ انتخابی در پرتفوی بوده‌اند (برای قیمت روزانه و تحلیل ریسک هر دارایی)
  const positionAssetIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of rangeSnapshots) for (const p of s.positions) if (p.assetId) ids.add(p.assetId);
    for (const p of v.positions) if (p.quantity.greaterThan(0)) ids.add(p.assetId);
    return Array.from(ids).sort();
  }, [rangeSnapshots, v.positions]);
  const positionAssetKey = positionAssetIds.join(',');

  const positionMarketDataRaw = useLiveQuery(async (): Promise<Record<string, { rows: MarketData[]; adjs: PriceAdjustment[] }>> => {
    if (!fromLoad || positionAssetIds.length === 0) return {};
    const res: Record<string, { rows: MarketData[]; adjs: PriceAdjustment[] }> = {};
    for (const id of positionAssetIds) {
      const rows = await db.marketData.where('[assetId+date]').between([id, fromLoad], [id, '9999-12-31']).toArray();
      const adjs = await db.priceAdjustments.where('assetId').equals(id).toArray();
      res[id] = { rows, adjs };
    }
    return res;
  }, [fromLoad, endDate, positionAssetKey]);
  const positionMarketData = useMemo(() => positionMarketDataRaw ?? {}, [positionMarketDataRaw]);

  // تاریخچهٔ کامل شاخص کل از ابتدای اولین معامله/رویداد برای مقایسهٔ بازده هر خرید با شاخص
  const earliestActivity = useMemo(() => {
    const dates: string[] = [];
    for (const t of model.transactions) dates.push(t.transactionDate);
    for (const s of snapshots) dates.push(s.date);
    dates.sort();
    return dates[0] ?? null;
  }, [model.transactions, snapshots]);
  const tedpixAllRowsRaw = useLiveQuery(async (): Promise<IndexData[]> => {
    if (!earliestActivity) return [];
    return db.indexData.where('[code+date]').between([TEDPIX_CODE, addDaysISO(earliestActivity, -10)], [TEDPIX_CODE, '9999-12-31']).toArray();
  }, [earliestActivity]);
  const tedpixAllRows = useMemo(() => tedpixAllRowsRaw ?? [], [tedpixAllRowsRaw]);
  const tedpixMarketRows = useMemo(() => indexRows.filter((r) => r.code === TEDPIX_CODE && (anchorDate === null || r.date >= anchorDate) && r.date <= endDate), [indexRows, anchorDate, endDate]);

  // ریسک پرتفو: تمرکز، افت سرمایه، نوسان/بتا و ریسک هر دارایی
  const concentration = useMemo(() => computeConcentration(v, model.assetsById), [v, model.assetsById]);
  const drawdown = useMemo(() => computeDrawdown(rangeSnapshots), [rangeSnapshots]);
  const risk = useMemo(() => {
    const marketRowsByAsset: Record<string, MarketData[]> = {};
    const adjByAsset: Record<string, PriceAdjustment[]> = {};
    for (const id of positionAssetIds) {
      const d = positionMarketData[id];
      if (!d) continue;
      marketRowsByAsset[id] = d.rows;
      adjByAsset[id] = d.adjs;
    }
    const adjustedPricesByAsset = buildAdjustedPriceSeriesMap(
      positionAssetIds.map((id) => ({ id })),
      marketRowsByAsset,
      adjByAsset,
      anchorDate,
      endDate,
    );
    const weights = v.positions
      .filter((p) => p.quantity.greaterThan(0))
      .map((p) => ({ assetId: p.assetId, symbol: p.symbol, weight: p.weight }));
    return computePortfolioRisk({ snapshots: rangeSnapshots, marketRows: tedpixMarketRows, adjustedPricesByAsset, weights }, { marketName: 'شاخص کل' });
  }, [rangeSnapshots, tedpixMarketRows, positionAssetIds, positionMarketData, anchorDate, endDate, v.positions]);

  // کیفیت معاملات: هر خرید در مقابل شاخص کل، نرخ برد، نسبت برد/باخت و دورهٔ نگهداری (FIFO)
  const tradeQuality = useMemo(() => {
    const lookup = buildPriceLookup(Object.values(model.latestMarketData).filter((x): x is MarketData => !!x));
    return computeTradeQuality({
      dataset: model.dataset,
      assetsById: model.assetsById,
      priceLookup: lookup,
      benchmarkSeries: indexValueSeries(tedpixAllRows),
      asOfDate: model.today,
      benchmarkName: 'شاخص کل',
    });
  }, [model.dataset, model.assetsById, model.latestMarketData, tedpixAllRows, model.today]);

  const riskRangeLabel = `${RANGE_LABELS[range]}`;
  const valueSeries = useMemo(() => (rangeSnapshots.length >= 2 ? rangeSnapshots : snapshots.length >= 2 ? snapshots : []).map((s) => ({ date: s.date, value: s.totalPortfolioValue })), [rangeSnapshots, snapshots]);
  const pnlSeries = useMemo(() => (rangeSnapshots.length >= 2 ? rangeSnapshots : snapshots.length >= 2 ? snapshots : []).map((s) => ({ date: s.date, totalPnL: s.totalPnL, realizedPnL: s.realizedPnL })), [rangeSnapshots, snapshots]);

  const composition = useMemo<AllocationItem[]>(() => {
    const total = v.totalPortfolioValue;
    const items: AllocationItem[] = v.positions.map((p, i) => ({
      key: p.assetId,
      label: p.symbol,
      valueRial: decToString(p.marketValue),
      share: p.weight.toNumber(),
      color: ALLOCATION_PALETTE[i % ALLOCATION_PALETTE.length],
    }));
    if (v.cashBalance.greaterThan(0) && total.greaterThan(0)) {
      items.push({
        key: 'cash',
        label: 'موجودی نقد',
        valueRial: decToString(v.cashBalance),
        share: v.cashBalance.div(total).toNumber(),
        color: '#6d8e9c',
      });
    }
    return items.filter((i) => i.share > 0);
  }, [v]);

  const comparison = useMemo(() => {
    const series: ComparisonSeries[] = [];
    const missing: string[] = [];
    if (!anchorDate || snapshots.length === 0) return { series, missing };
    const pf = portfolioIndexSeries(snapshots, rangeStart, endDate, 100);
    if (pf.length > 1) {
      series.push({ key: 'portfolio', label: 'پرتفوی من', color: CHART_COLORS.brass, strokeWidth: 2.6, points: pf.map((p) => ({ date: p.date, value: p.value.toNumber() })) });
    } else {
      missing.push('سری بازده پرتفوی (دادهٔ کافی نیست)');
    }
    for (const idx of MARKET_INDICES) {
      if (!selectedIndices.includes(idx.code)) continue;
      const rows = indexRows.filter((r) => r.code === idx.code);
      const norm = normalizeSeriesInRange(indexValueSeries(rows), anchorDate, endDate, 100);
      if (norm.length > 1) {
        series.push({ key: idx.key, label: idx.name, color: idx.key === 'tedpix' ? CHART_COLORS.ink : CHART_COLORS.navy, points: norm.map((p) => ({ date: p.date, value: p.value.toNumber() })) });
      } else {
        missing.push(idx.name);
      }
    }
    benchmarkIds.forEach((id, i) => {
      const b = benchmarks.find((x) => x.id === id);
      const d = benchmarkData?.[id];
      if (!b) return;
      if (!d || d.rows.length === 0) {
        missing.push(b.symbol);
        return;
      }
      const adjusted = adjustedCloseSeries(d.rows, d.adjs);
      const norm = normalizeSeriesInRange(adjusted, anchorDate, endDate, 100);
      if (norm.length > 1) {
        series.push({ key: `sym:${id}`, label: b.symbol, color: COMPARISON_SYMBOL_COLORS[i % COMPARISON_SYMBOL_COLORS.length], points: norm.map((p) => ({ date: p.date, value: p.value.toNumber() })) });
      } else {
        missing.push(b.symbol);
      }
    });
    return { series, missing };
  }, [anchorDate, snapshots, rangeStart, endDate, selectedIndices, indexRows, benchmarkIds, benchmarkData, benchmarks]);

  const indexHasAnyData = (indexRows?.length ?? 0) > 0;

  const toggleIndex = (code: string) => {
    setSelectedIndices((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };
  const toggleBenchmark = (id: string) => {
    const current = benchmarkIds;
    setSelectedBenchmarks(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  };

  const handleRecompute = async () => {
    setRecomputing(true);
    try {
      const res = await recomputeHistory();
      if (res.ok) toast.success(`تاریخچه بازمحاسبه شد (${formatQuantity(String(res.value?.changed ?? 0))} رکورد به‌روز شد).`);
      else toast.error(res.errors[0] ?? 'بازمحاسبه ناموفق بود.');
    } finally {
      setRecomputing(false);
    }
  };

  const removingBenchmarkAsset = removingBenchmark ? (model.assets.find((a) => a.id === removingBenchmark) ?? null) : null;

  const handleRemoveBenchmark = async () => {
    if (!removingBenchmark) return;
    const isPortfolioAsset = removingBenchmarkAsset?.inPortfolio === true;
    // نماد داخل پرتفوی فقط از فهرست مقایسه کنار می‌رود؛ نمادهای فقط-مقایسه مثل قبل حذف می‌شوند.
    const res = isPortfolioAsset ? await removeAssetFromComparison(removingBenchmark) : await deleteAssetIfUnused(removingBenchmark);
    if (!res.ok) toast.error(res.errors[0] ?? 'حذف نماد مقایسه ناموفق بود.');
    else {
      toast.success(isPortfolioAsset ? 'نماد از فهرست مقایسه حذف شد و در پرتفوی شما باقی می‌ماند.' : 'نماد از فهرست مقایسه حذف شد.');
      setSelectedBenchmarks((prev) => (prev ? prev.filter((x) => x !== removingBenchmark) : prev));
    }
    setRemovingBenchmark(null);
  };

  const tableRows = useMemo(() => [...rangeSnapshots].reverse().slice(0, 60), [rangeSnapshots]);

  const hasEnoughHistory = snapshots.length >= 2;
  const xirr = metrics.xirr;

  return (
    <div className="space-y-5">
      {model.dirtySnapshotCount > 0 ? (
        <Notice tone="warning" className="items-center justify-between">
          <span className="flex items-start gap-2">
            <AlertTriangle size={15} className="mt-1 shrink-0" />
            {formatQuantity(String(model.dirtySnapshotCount))} Snapshot به‌دلیل تغییر رویدادهای گذشته نیازمند بازمحاسبه است.
          </span>
          <Button size="sm" variant="brass" loading={recomputing} onClick={() => void handleRecompute()}>
            بازمحاسبهٔ تاریخچه
          </Button>
        </Notice>
      ) : null}

      {/* زبانه‌های تحلیل عملکرد: در موبایل سه‌ستونهٔ تمام‌عرض (بدون اسکرول افقی) */}
      <div className="sm:overflow-visible">
        <SegmentedControl<PerformanceTab>
          ariaLabel="بخش‌های تحلیل عملکرد"
          className="w-full sm:w-auto"
          options={[
            {
              value: 'overview',
              label: (
                <span className="inline-flex items-center gap-1 sm:gap-1.5">
                  <TrendingUp size={14} className="hidden min-[380px]:block" />
                  <span className="sm:hidden">بازده</span>
                  <span className="hidden sm:inline">بازده و مقایسه</span>
                </span>
              ),
            },
            {
              value: 'risk',
              label: (
                <span className="inline-flex items-center gap-1 sm:gap-1.5">
                  <Shield size={14} className="hidden min-[380px]:block" />
                  <span className="sm:hidden">ریسک</span>
                  <span className="hidden sm:inline">ریسک پرتفو</span>
                </span>
              ),
            },
            {
              value: 'trades',
              label: (
                <span className="inline-flex items-center gap-1 sm:gap-1.5">
                  <ArrowLeftRight size={14} className="hidden min-[380px]:block" />
                  <span className="sm:hidden">معاملات</span>
                  <span className="hidden sm:inline">کیفیت معاملات</span>
                </span>
              ),
            },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === 'trades' ? (
        <TradesSection quality={tradeQuality} unit={unit} onGoTransactions={() => navigate('transactions')} />
      ) : !hasEnoughHistory ? (
        <Card>
          <EmptyState
            icon={<LineChart size={22} />}
            title="برای تحلیل عملکرد و ریسک به تاریخچهٔ روزانه نیاز است"
            description="پس از ثبت معاملات و دریافت قیمت‌های روزانه و تاریخچهٔ شاخص‌ها از TSETMC، برای هر روز معاملاتی یک Snapshot ساخته می‌شود و نمودارها، TWR، XIRR، ریسک پرتفو و مقایسه با شاخص‌ها در دسترس قرار می‌گیرد. در حالت آفلاین، داده‌های ذخیره‌شدهٔ قبلی نمایش داده می‌شوند."
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button icon={<RefreshCw size={16} className={refreshBusy ? 'animate-spin' : ''} />} loading={refreshBusy} onClick={() => void refreshAll(false)}>
                  {refreshBusy ? 'در حال دریافت از TSETMC…' : 'به‌روزرسانی قیمت‌ها و شاخص‌ها'}
                </Button>
              </div>
            }
          />
        </Card>
      ) : (
        <>
          {/* بازهٔ زمانی */}
          <Card className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4">
            <div className="flex w-full items-center gap-2 text-[12px] text-ink-500 sm:w-auto sm:text-[12.5px]">
              <CalendarRange size={16} className="shrink-0 text-brass-600" />
              <span className="shrink-0">بازهٔ تحلیل:</span>
              <span className="num font-semibold leading-5 text-ink-800">
                {rangeStart ? `${formatJalaliLong(rangeStart, { withYear: false })} تا ${formatJalaliLong(endDate)}` : `از ابتدا (${formatJalaliLong(firstSnap?.date)}) تا ${formatJalaliLong(endDate)}`}
              </span>
            </div>
            <SegmentedControl<RangeKey>
              ariaLabel="بازهٔ زمانی"
              size="sm"
              className="grid w-full grid-cols-3 gap-0.5 sm:inline-flex sm:w-auto"
              options={RANGE_KEYS.map((k) => ({ value: k, label: RANGE_LABELS[k] }))}
              value={range}
              onChange={setRange}
            />
          </Card>

          {tab === 'risk' ? (
            <RiskSection
              unit={unit}
              assetsById={model.assetsById}
              concentration={concentration}
              drawdown={drawdown}
              risk={risk}
              rangeLabel={riskRangeLabel}
              tradingDays={rangeSnapshots.length}
            />
          ) : (
            <>
          {/* کارت‌های بازده */}
          <div className="grid gap-3 lg:grid-cols-2">
            <Card className="relative overflow-hidden p-4 sm:p-5">
              <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px] font-bold leading-5 text-ink-800 sm:gap-2 sm:text-[13px]">
                  <Gauge size={16} className="shrink-0 text-gain sm:h-[17px] sm:w-[17px]" />
                  <span className="min-w-0">بازده وزنی زمانی (TWR)</span>
                  <InfoHint text="TWR بازده پرتفوی را مستقل از زمان و مبلغ واریز و برداشت سرمایه می‌سنجد. جریان‌های نقدی خارجی (واریز/برداشت) در ابتدای روز فرض و از بازده همان روز مستثنا می‌شوند." />
                </div>
                <Badge tone="outline">بازهٔ انتخابی</Badge>
              </div>
              <div className={cn('num mt-2 text-[26px] font-extrabold leading-tight sm:text-[30px]', metrics.rangeTwr !== null ? signToneClass(decToString(metrics.rangeTwr)) : 'text-ink-400')}>
                {metrics.rangeTwr !== null ? formatPercent(metrics.rangeTwr, { signed: true }) : '—'}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-500">
                <span>
                  سالانه‌شده:{' '}
                  <span className="num font-semibold text-ink-700">{metrics.rangeTwrAnnualized !== null ? formatPercent(metrics.rangeTwrAnnualized, { signed: true }) : '—'}</span>
                </span>
                <span>
                  از ابتدا:{' '}
                  <span className={cn('num font-semibold', metrics.twrSinceInception !== null ? signToneClass(decToString(metrics.twrSinceInception)) : 'text-ink-400')}>
                    {metrics.twrSinceInception !== null ? formatPercent(metrics.twrSinceInception, { signed: true }) : 'دادهٔ کافی نیست'}
                  </span>
                </span>
                <span>
                  مدت بازه: <span className="num font-semibold text-ink-700">{formatQuantity(String(metrics.rangeDays))} روز</span>
                </span>
              </div>
              {metrics.rangeTwr === null || metrics.twrSinceInception === null ? (
                <p className="mt-2 text-[11.5px] leading-5 text-brass-800">
                  TWR زمانی معتبر است که برای همهٔ روزها قیمت همهٔ دارایی‌ها موجود باشد و جریان ورود سرمایه ثبت شده باشد (در غیر این صورت عدد نمایش داده نمی‌شود).
                </p>
              ) : null}
            </Card>

            <Card className="relative overflow-hidden p-4 sm:p-5">
              <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[12.5px] font-bold leading-5 text-ink-800 sm:gap-2 sm:text-[13px]">
                  <TrendingUp size={16} className="shrink-0 text-brass-600 sm:h-[17px] sm:w-[17px]" />
                  <span className="min-w-0">بازده وزنی پول (MWR / XIRR)</span>
                  <InfoHint text="XIRR بازده واقعی تجربه‌شدهٔ سرمایه‌گذار را با توجه به زمان و مبلغ جریان‌های نقدی خارجی (واریز و برداشت) و ارزش جاری پرتفوی محاسبه می‌کند. خرید و فروش و سود نقدی جریان خارجی نیستند." />
                </div>
                <Badge tone="outline">نرخ سالانه</Badge>
              </div>
              {xirr.status === 'ok' && xirr.rate ? (
                <>
                  <div className={cn('num mt-2 text-[26px] font-extrabold leading-tight sm:text-[30px]', signToneClass(decToString(xirr.rate)))}>{formatPercent(xirr.rate, { signed: true })}</div>
                  <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-ink-500">
                    <span>
                      سود و زیان کل: <span className={cn('num font-semibold', signToneClass(decToString(v.totalPnL)))}>{formatMoney(decToString(v.totalPnL), unit, { signed: true, withUnit: true })}</span>
                    </span>
                    <span>
                      سرمایهٔ خالص ورودی: <span className="num font-semibold text-ink-700">{formatMoney(decToString(v.netInvested), unit, { withUnit: true })}</span>
                    </span>
                  </div>
                  <p className="mt-2 text-[11.5px] leading-5 text-ink-400">ارزش نهایی در تاریخ {formatJalaliLong(model.today)}: {formatMoney(decToString(v.totalPortfolioValue), unit, { withUnit: true })}</p>
                </>
              ) : (
                <>
                  <div className="num mt-2 text-[30px] font-extrabold leading-tight text-ink-400">—</div>
                  <p className="mt-1.5 rounded-xl bg-brass-50 px-3 py-2 text-[12px] leading-6 text-brass-900">
                    {xirr.message ?? 'دادهٔ کافی برای محاسبهٔ بازده پولی وجود ندارد.'}
                    <span className="mt-1 block text-[11.5px] text-brass-800/80">برای محاسبهٔ XIRR، ثبت واریز/برداشت وجه و گذشت حداقل یک روز لازم است؛ به‌جای عدد اشتباه، وضعیت داده نمایش داده می‌شود.</span>
                  </p>
                </>
              )}
            </Card>
          </div>

          {/* نمودار ارزش و سود و زیان */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4 sm:p-5">
              <SectionHeader title="نمودار ارزش پرتفوی" subtitle="ارزش کل پرتفوی (دارایی‌ها + نقد) در پایان هر روز معاملاتی" />
              {valueSeries.length >= 2 ? <PortfolioValueChart data={valueSeries} unit={unit} height={250} /> : <EmptyState icon={<BarChart3 size={20} />} title="دادهٔ کافی در این بازه نیست" />}
            </Card>
            <Card className="p-4 sm:p-5">
              <SectionHeader title="نمودار سود و زیان" subtitle="سود و زیان کل در طول زمان؛ خط چین طلایی: سود تحقق‌یافتهٔ تجمعی" />
              {pnlSeries.length >= 2 ? <PnlChart data={pnlSeries} unit={unit} height={250} showRealized /> : <EmptyState icon={<BarChart3 size={20} />} title="دادهٔ کافی در این بازه نیست" />}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            {/* ترکیب دارایی‌ها */}
            <Card className="p-4 sm:p-5 lg:col-span-2">
              <SectionHeader title="ترکیب دارایی‌ها" subtitle="سهم هر دارایی و موجودی نقد از ارزش کل پرتفوی (وضعیت جاری)" />
              {composition.length > 0 ? (
                <AllocationDonut items={composition} unit={unit} height={210} />
              ) : (
                <EmptyState icon={<PieIcon size={20} />} title="دارایی یا نقدی برای نمایش نیست" />
              )}
            </Card>

            {/* مقایسه */}
            <Card className="p-4 sm:p-5 lg:col-span-3">
              <SectionHeader
                title="مقایسهٔ عملکرد با مبنای یکسان ۱۰۰"
                subtitle="اثر واریز و برداشت وجه در سری پرتفوی حذف شده است؛ همهٔ سری‌ها در ابتدای بازه روی ۱۰۰ هم‌مقیاس شده‌اند."
                action={
                  <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => setBenchmarkDialog(true)}>
                    نماد مقایسه
                  </Button>
                }
              />
              <div className="mb-3 flex flex-wrap gap-2">
                {MARKET_INDICES.map((idx) => {
                  const active = selectedIndices.includes(idx.code);
                  return (
                    <button
                      key={idx.code}
                      type="button"
                      onClick={() => toggleIndex(idx.code)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                        active ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-500 hover:border-ink-300',
                      )}
                    >
                      <span className={cn('inline-block h-2 w-2 rounded-full', active ? (idx.key === 'tedpix' ? 'bg-brass-300' : 'bg-[#9db5bf]') : 'bg-ink-200')} />
                      {idx.name}
                    </button>
                  );
                })}
                {benchmarks.map((b, i) => {
                  const active = benchmarkIds.includes(b.id);
                  return (
                    <span key={b.id} className={cn('inline-flex items-center rounded-full border text-[12px] font-medium transition-colors', active ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-500')}>
                      <button type="button" onClick={() => toggleBenchmark(b.id)} className="inline-flex items-center gap-1.5 py-1 pr-3 pl-2">
                        <span className="inline-block h-2 w-2 rounded-full" style={{ background: COMPARISON_SYMBOL_COLORS[i % COMPARISON_SYMBOL_COLORS.length] }} />
                        {b.symbol}
                      </button>
                      <button type="button" onClick={() => setRemovingBenchmark(b.id)} aria-label={`حذف ${b.symbol} از فهرست مقایسه`} className="ml-1 mr-0.5 rounded-full p-1 opacity-60 hover:opacity-100">
                        <Trash2 size={12} />
                      </button>
                    </span>
                  );
                })}
              </div>

              {!indexHasAnyData && selectedIndices.length > 0 ? (
                <Notice tone="warning" className="mb-3">
                  <span>
                    تاریخچهٔ شاخص‌ها هنوز دریافت نشده است. با «به‌روزرسانی قیمت‌ها» در نوار بالا، تاریخچهٔ شاخص کل و هم‌وزن از TSETMC دریافت و ذخیره می‌شود.
                  </span>
                </Notice>
              ) : null}

              {comparison.series.length >= 2 ? (
                <>
                  <ComparisonChart series={comparison.series} height={290} />
                  <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 min-[420px]:grid-cols-2 sm:grid-cols-3">
                    {comparison.series.map((s) => {
                      const last = s.points[s.points.length - 1];
                      const ret = last ? last.value / 100 - 1 : null;
                      return (
                        <div key={s.key} className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                            <span className="truncate text-ink-700">{s.label}</span>
                          </span>
                          <span className={cn('num shrink-0 font-bold', ret !== null ? (ret > 0 ? 'text-gain' : ret < 0 ? 'text-loss' : 'text-ink-600') : 'text-ink-400')}>
                            {ret !== null ? formatPercent(Dec(String(ret)), { signed: true }) : '—'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <EmptyState
                  icon={<LineChart size={20} />}
                  title="دادهٔ مقایسه برای این بازه در دسترس نیست"
                  description={
                    comparison.missing.length > 0
                      ? `دادهٔ ${comparison.missing.join('، ')} برای این بازه ذخیره نشده است. قیمت‌ها و تاریخچهٔ شاخص‌ها را به‌روزرسانی کنید یا بازهٔ بزرگ‌تری انتخاب نمایید.`
                      : 'برای مقایسه، حداقل یک شاخص یا نماد انتخاب کنید و تاریخچهٔ آن را دریافت نمایید.'
                  }
                />
              )}
            </Card>
          </div>

          {/* جدول تاریخچه */}
          <Card className="p-4 sm:p-5">
            <SectionHeader
              title="تاریخچهٔ روزانهٔ پرتفوی"
              subtitle={`${formatQuantity(String(rangeSnapshots.length))} روز معاملاتی در بازهٔ انتخابی · Snapshotهای ذخیره‌شده`}
              action={
                <Button variant="secondary" size="sm" icon={showTable ? <RotateCcw size={14} /> : <Table2 size={14} />} onClick={() => setShowTable((s) => !s)}>
                  {showTable ? 'بستن جدول' : 'نمایش جدول'}
                </Button>
              }
            />
            {showTable ? (
              tableRows.length === 0 ? (
                <p className="text-[12.5px] text-ink-500">در این بازه Snapshotی ثبت نشده است.</p>
              ) : (
                <>
                  {/* موبایل: کارت هر روز به‌جای جدول ۹ ستونه با اسکرول افقی */}
                  <ul className="divide-y divide-paper-line/70 sm:hidden">
                    {tableRows.map((s) => (
                      <li key={s.id} className="py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="num text-[12.5px] font-bold text-ink-800">{formatJalaliLong(s.date, { withWeekday: false, withYear: false })}</span>
                          {s.isPartial ? <Badge tone="warn">ناقص</Badge> : <Badge tone="gain">کامل</Badge>}
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between gap-2">
                          <span className="text-[11px] text-ink-500">ارزش کل</span>
                          <span className="num text-[14px] font-extrabold text-ink-900">{formatMoney(s.totalPortfolioValue, unit)}</span>
                        </div>
                        <dl className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">نقد</dt>
                            <dd className="num mt-0.5 font-bold text-ink-800">{formatMoney(s.cashBalance, unit)}</dd>
                          </div>
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">سود کل</dt>
                            <dd className={cn('num mt-0.5 font-bold', signToneClass(s.totalPnL))}>{formatMoney(s.totalPnL, unit, { signed: true })}</dd>
                          </div>
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">TWR تجمعی</dt>
                            <dd className={cn('num mt-0.5 font-bold', s.twr ? signToneClass(s.twr) : 'text-ink-400')}>{s.twr ? formatPercent(s.twr, { signed: true }) : '—'}</dd>
                          </div>
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">تحقق‌نیافته</dt>
                            <dd className={cn('num mt-0.5 font-semibold', signToneClass(s.unrealizedPnL))}>{formatMoney(s.unrealizedPnL, unit, { signed: true })}</dd>
                          </div>
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">تحقق‌یافته</dt>
                            <dd className={cn('num mt-0.5 font-semibold', signToneClass(s.realizedPnL))}>{formatMoney(s.realizedPnL, unit, { signed: true })}</dd>
                          </div>
                          <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                            <dt className="text-ink-500">سود نقدی</dt>
                            <dd className="num mt-0.5 font-semibold text-ink-700">{formatMoney(s.dividendsReceived, unit)}</dd>
                          </div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="w-full min-w-[760px] border-collapse text-right text-[12.5px]">
                      <thead>
                        <tr className="border-b border-paper-line text-[11.5px] text-ink-500">
                          <th className="px-3 py-2 font-semibold">تاریخ</th>
                          <th className="px-3 py-2 font-semibold">ارزش کل ({unitLabel})</th>
                          <th className="px-3 py-2 font-semibold">نقد</th>
                          <th className="px-3 py-2 font-semibold">تحقق‌نیافته</th>
                          <th className="px-3 py-2 font-semibold">تحقق‌یافته</th>
                          <th className="px-3 py-2 font-semibold">سود نقدی</th>
                          <th className="px-3 py-2 font-semibold">سود کل</th>
                          <th className="px-3 py-2 font-semibold">TWR تجمعی</th>
                          <th className="px-3 py-2 font-semibold">وضعیت</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-paper-line/60">
                        {tableRows.map((s) => (
                          <tr key={s.id} className="num">
                            <td className="whitespace-nowrap px-3 py-2 font-semibold text-ink-800">{formatJalaliNumeric(s.date)}</td>
                            <td className="px-3 py-2 font-bold text-ink-900">{formatMoney(s.totalPortfolioValue, unit)}</td>
                            <td className="px-3 py-2 text-ink-700">{formatMoney(s.cashBalance, unit)}</td>
                            <td className={cn('px-3 py-2', signToneClass(s.unrealizedPnL))}>{formatMoney(s.unrealizedPnL, unit, { signed: true })}</td>
                            <td className={cn('px-3 py-2', signToneClass(s.realizedPnL))}>{formatMoney(s.realizedPnL, unit, { signed: true })}</td>
                            <td className="px-3 py-2 text-ink-700">{formatMoney(s.dividendsReceived, unit)}</td>
                            <td className={cn('px-3 py-2 font-semibold', signToneClass(s.totalPnL))}>{formatMoney(s.totalPnL, unit, { signed: true })}</td>
                            <td className={cn('px-3 py-2', s.twr ? signToneClass(s.twr) : 'text-ink-400')}>{s.twr ? formatPercent(s.twr, { signed: true }) : '—'}</td>
                            <td className="px-3 py-2">{s.isPartial ? <Badge tone="warn">ناقص</Badge> : <Badge tone="gain">کامل</Badge>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {rangeSnapshots.length > 60 ? <p className="mt-2 text-[11px] text-ink-400">فقط ۶۰ روز آخر بازه نمایش داده شده است (از {formatQuantity(String(rangeSnapshots.length))} روز).</p> : null}
                </>
              )
            ) : (
              <p className="text-[12px] leading-6 text-ink-500">
                هر روز معاملاتی یک Snapshot شامل تعداد و قیمت هر دارایی، ارزش هر دارایی، موجودی نقد، ارزش کل، سود تحقق‌یافته و تحقق‌نیافته، سود نقدی و بازده تجمعی ذخیره می‌شود. روزهای تعطیل بازار Snapshot نمی‌سازند.
              </p>
            )}
          </Card>

          <p className="flex items-start gap-1.5 text-[11.5px] leading-6 text-ink-400">
            <Info size={13} className="mt-1 shrink-0" />
            مقایسه با شاخص‌ها از تاریخچهٔ رسمی شاخص کل و شاخص کل هم‌وزن (TSETMC) و برای نمادهای انتخابی از قیمت پایانی تعدیل‌شده (با اعمال تعدیل‌های رویدادهای شرکتی) استفاده می‌کند. سری پرتفوی از زنجیرهٔ بازده TWR ساخته می‌شود تا واریز و برداشت وجه بازده محسوب نشود.
          </p>
            </>
          )}
        </>
      )}

      <AddSymbolDialog
        open={benchmarkDialog}
        onClose={() => setBenchmarkDialog(false)}
        mode="benchmark"
        assets={model.assets}
        onAdded={(a) => setSelectedBenchmarks((prev) => Array.from(new Set([...(prev ?? benchmarks.map((b) => b.id)), a.id])))}
      />
      <ConfirmDialog
        open={!!removingBenchmark}
        title="حذف نماد از مقایسه"
        message={
          removingBenchmarkAsset?.inPortfolio
            ? 'این نماد فقط از فهرست مقایسهٔ عملکرد کنار گذاشته می‌شود؛ نماد، معاملات و قیمت‌های آن در پرتفوی شما باقی می‌مانند و بعداً هم می‌توانید دوباره آن را به مقایسه اضافه کنید.'
            : 'این نماد از فهرست دارایی‌ها (بخش مقایسه) و داده‌های قیمت ذخیره‌شده‌اش حذف می‌شود. معاملات پرتفوی شما تغییری نمی‌کنند.'
        }
        confirmLabel={removingBenchmarkAsset?.inPortfolio ? 'حذف از مقایسه' : 'حذف نماد مقایسه'}
        tone="danger"
        onCancel={() => setRemovingBenchmark(null)}
        onConfirm={() => void handleRemoveBenchmark()}
      />
    </div>
  );
}
