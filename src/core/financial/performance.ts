import { Dec, ZERO, decToString } from '../decimal';
import { addDaysISO, shiftMonthsISO } from '../calendar';
import type {
  DailyPortfolioHistory,
  IndexData,
  LedgerDataset,
  MarketData,
  PriceAdjustment,
} from '../types';
import { isManualCashTransaction, replayLedger } from './ledger';
import { computeTwrSeries, type TwrPoint } from './twr';
import { buildXirrFlows, solveXirr, type XirrResult } from './xirr';

/**
 * تحلیل عملکرد: شاخص‌های مقایسه با مبنای یکسان ۱۰۰، TWR و XIRR.
 * اثر واریز و برداشت وجه هرگز به‌عنوان بازده سرمایه‌گذاری محسوب نمی‌شود؛
 * سری پرتفوی از زنجیرهٔ TWR (که جریان‌های خارجی را حذف می‌کند) ساخته می‌شود.
 */

export type RangeKey = '1W' | '1M' | '3M' | '6M' | '1Y' | 'ALL';

export const RANGE_KEYS: RangeKey[] = ['1W', '1M', '3M', '6M', '1Y', 'ALL'];

export const RANGE_LABELS: Record<RangeKey, string> = {
  '1W': 'یک هفته',
  '1M': 'یک ماه',
  '3M': 'سه ماه',
  '6M': 'شش ماه',
  '1Y': 'یک سال',
  ALL: 'از ابتدا',
};

export function rangeStartDate(range: RangeKey, endDate: string): string | null {
  switch (range) {
    case '1W':
      return addDaysISO(endDate, -7);
    case '1M':
      return shiftMonthsISO(endDate, -1);
    case '3M':
      return shiftMonthsISO(endDate, -3);
    case '6M':
      return shiftMonthsISO(endDate, -6);
    case '1Y':
      return shiftMonthsISO(endDate, -12);
    case 'ALL':
      return null;
  }
}

export interface DatedValue {
  date: string;
  value: Dec;
}

export interface IndexPoint {
  date: string;
  /** مقدار شاخص با مبنای base (پیش‌فرض ۱۰۰) */
  value: Dec;
}

/** نرمال‌سازی یک سری زمانی به مبنای یکسان در تاریخ لنگر */
export function normalizeSeriesInRange(
  points: DatedValue[],
  anchorDate: string,
  endDate: string,
  base = 100,
): IndexPoint[] {
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let ref: DatedValue | null = null;
  for (const p of sorted) {
    if (p.date <= anchorDate) ref = p;
    else break;
  }
  if (!ref || ref.value.lessThanOrEqualTo(0)) return [];
  const out: IndexPoint[] = [{ date: anchorDate, value: Dec(base) }];
  for (const p of sorted) {
    if (p.date <= anchorDate || p.date > endDate) continue;
    out.push({ date: p.date, value: p.value.div(ref.value).times(base) });
  }
  return out;
}

/**
 * سری شاخص TWR پرتفوی با مبنای ۱۰۰.
 * rangeStart = null → لنگر روی اولین Snapshot معتبر؛ در غیر این صورت لنگر روی تاریخ rangeStart.
 */
export function portfolioIndexSeries(
  snapshots: DailyPortfolioHistory[],
  rangeStart: string | null,
  endDate: string,
  base = 100,
): IndexPoint[] {
  const sorted = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const twr = computeTwrSeries(
    sorted.map((s) => ({
      date: s.date,
      value: Dec(s.totalPortfolioValue),
      netFlow: Dec(s.netFlow),
      valid: !s.isPartial,
    })),
  );
  let refFactor: Dec | null = null;
  let anchorDate: string;
  let startIdx = 0;
  if (rangeStart === null) {
    const firstValid = twr.findIndex((t) => t.cumulativeFactor !== null);
    if (firstValid < 0) return [];
    refFactor = twr[firstValid].cumulativeFactor;
    anchorDate = twr[firstValid].date;
    startIdx = firstValid + 1;
  } else {
    let refIdx = -1;
    for (let i = 0; i < twr.length; i++) {
      if (twr[i].date <= rangeStart) refIdx = i;
      else break;
    }
    if (refIdx < 0 || twr[refIdx].cumulativeFactor === null) return [];
    refFactor = twr[refIdx].cumulativeFactor;
    anchorDate = rangeStart;
    startIdx = refIdx + 1;
  }
  const anchorFactor: Dec = refFactor as Dec;
  const out: IndexPoint[] = [{ date: anchorDate, value: Dec(base) }];
  for (let i = startIdx; i < twr.length; i++) {
    const t = twr[i];
    if (t.date > endDate) break;
    if (t.cumulativeFactor === null) break;
    out.push({ date: t.date, value: t.cumulativeFactor.div(anchorFactor).times(base) });
  }
  return out;
}

/**
 * قیمت پایانی تعدیل‌شده برای سری مقایسهٔ نمادها.
 * TSETMC برای هر رویداد تعدیل، قیمت پایانی تعدیل‌شده و قیمت خام آخرین روز قبل از اعمال را می‌دهد؛
 * همهٔ روزهای تا آن تاریخ (شامل خود آن روز) با نسبت adjusted/raw هم‌مقیاس می‌شوند.
 */
export function adjustedCloseSeries(rows: MarketData[], adjustments: PriceAdjustment[]): DatedValue[] {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const adjs = [...adjustments]
    .filter((a) => {
      const raw = Dec(a.rawClosing);
      const adj = Dec(a.adjustedClosing);
      return raw.greaterThan(0) && adj.greaterThan(0);
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out: DatedValue[] = [];
  let factor = Dec(1);
  let aIdx = adjs.length - 1;
  // از آخر به اول: هر تعدیلی با date >= روز جاری روی قیمت آن روز اعمال می‌شود
  for (let i = sorted.length - 1; i >= 0; i--) {
    const row = sorted[i];
    while (aIdx >= 0 && adjs[aIdx].date >= row.date) {
      factor = factor.times(Dec(adjs[aIdx].adjustedClosing).div(adjs[aIdx].rawClosing));
      aIdx--;
    }
    const close = Dec(row.closingPrice);
    if (!close.isFinite() || close.lessThan(0)) continue;
    out.push({ date: row.date, value: close.times(factor) });
  }
  return out.reverse();
}

export function indexValueSeries(rows: IndexData[]): DatedValue[] {
  return rows
    .map((r) => ({ date: r.date, value: Dec(r.value) }))
    .filter((p) => p.value.isFinite() && p.value.greaterThan(0))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export interface PerformanceMetrics {
  twrSeries: TwrPoint[];
  /** بازده TWR تجمعی از ابتدا (کسر)؛ null اگر زنجیره معتبر نباشد */
  twrSinceInception: Dec | null;
  /** بازده TWR دورهٔ (startDate, endDate] برای بازهٔ انتخابی؛ startDate=null → از ابتدا */
  rangeTwr: Dec | null;
  rangeTwrAnnualized: Dec | null;
  rangeDays: number;
  xirr: XirrResult;
}

export function externalFlowList(dataset: LedgerDataset): Array<{ date: string; amount: Dec }> {
  const flows: Array<{ date: string; amount: Dec }> = [];
  for (const ct of dataset.cashTransactions) {
    if (!isManualCashTransaction(ct)) continue;
    if (ct.transactionType === 'deposit' || ct.transactionType === 'withdrawal' || ct.transactionType === 'initial_balance') {
      flows.push({ date: ct.date, amount: Dec(ct.amount) });
    }
  }
  return flows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function computePerformanceMetrics(
  snapshots: DailyPortfolioHistory[],
  dataset: LedgerDataset,
  terminal: { date: string; value: Dec },
  range: { startDate: string | null; endDate: string },
): PerformanceMetrics {
  const sorted = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const twrSeries = computeTwrSeries(
    sorted.map((s) => ({
      date: s.date,
      value: Dec(s.totalPortfolioValue),
      netFlow: Dec(s.netFlow),
      valid: !s.isPartial,
    })),
  );
  const twrSinceInception = twrSeries.length > 0 ? twrSeries[twrSeries.length - 1].twr : null;

  // بازده بازهٔ انتخابی: ضریب تجمعی پایان بازه تقسیم بر ضریب تجمعی ابتدای بازه
  let rangeTwr: Dec | null = null;
  let rangeDays = 0;
  let rangeTwrAnnualized: Dec | null = null;
  if (twrSeries.length > 0) {
    const endPoint = [...twrSeries].reverse().find((p) => p.date <= range.endDate);
    if (endPoint && endPoint.cumulativeFactor !== null) {
      let refFactor: Dec = Dec(1);
      const startDate = range.startDate;
      if (startDate !== null) {
        const refPoint = [...twrSeries].reverse().find((p) => p.date <= startDate);
        if (refPoint && refPoint.cumulativeFactor !== null) refFactor = refPoint.cumulativeFactor;
        else refFactor = Dec(1);
      }
      rangeTwr = endPoint.cumulativeFactor.div(refFactor).minus(1);
      const firstDate = startDate ?? twrSeries[0].date;
      rangeDays = Math.max(1, daysBetween(firstDate, endPoint.date));
      if (rangeDays >= 1 && rangeTwr.greaterThan(-1)) {
        rangeTwrAnnualized = Dec(1).plus(rangeTwr).pow(Dec(365).div(rangeDays)).minus(1);
      }
    }
  }

  // XIRR از جریان‌های خارجی و ارزش نهایی جاری
  const flows = buildXirrFlows(externalFlowList(dataset), { date: terminal.date, value: terminal.value });
  const xirr = solveXirr(flows);

  return {
    twrSeries,
    twrSinceInception,
    rangeTwr,
    rangeTwrAnnualized,
    rangeDays,
    xirr,
  };
}

function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** محاسبهٔ سری TWR و XIRR برای بازهٔ مشخص از Snapshotهای ذخیره‌شده */
export function computeXirrForDataset(
  dataset: LedgerDataset,
  terminal: { date: string; value: Dec },
): XirrResult {
  return solveXirr(buildXirrFlows(externalFlowList(dataset), { date: terminal.date, value: terminal.value }));
}

/** خلاصهٔ جریان‌های خارجی: مجموع واریز، برداشت و خالص */
export function externalFlowSummary(dataset: LedgerDataset): { deposits: Dec; withdrawals: Dec; net: Dec } {
  let deposits = ZERO;
  let withdrawals = ZERO;
  for (const ct of dataset.cashTransactions) {
    if (!isManualCashTransaction(ct)) continue;
    if (ct.transactionType === 'deposit' || (ct.transactionType === 'initial_balance' && Dec(ct.amount).greaterThan(0))) {
      deposits = deposits.plus(Dec(ct.amount));
    } else if (ct.transactionType === 'withdrawal' || (ct.transactionType === 'initial_balance' && Dec(ct.amount).lessThan(0))) {
      withdrawals = withdrawals.plus(Dec(ct.amount).abs());
    }
  }
  return { deposits, withdrawals, net: deposits.minus(withdrawals) };
}

export function ledgerCash(dataset: LedgerDataset): Dec {
  return replayLedger(dataset).cash;
}

export { decToString };
