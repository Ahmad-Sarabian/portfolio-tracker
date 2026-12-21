import { Dec, ZERO, decToString } from '../decimal';
import type {
  Asset,
  DailyPortfolioHistory,
  LedgerDataset,
  MarketData,
  SnapshotPosition,
} from '../types';
import { netExternalFlow, simulateLedger } from './ledger';
import { buildPriceLookup, valuePortfolio } from './valuation';
import { computeTwrSeries } from './twr';

/**
 * تاریخچهٔ روزانهٔ پرتفوی (Snapshot).
 *
 *  - برای هر روز معاملاتی (از تاریخ اولین رویداد پرتفوی تا آخرین روز معاملاتی موجود) یک Snapshot ساخته می‌شود.
 *  - روزهای تعطیل بازار در تقویم معاملاتی نیستند، پس Snapshot تکراری یا مصنوعی ساخته نمی‌شود.
 *  - قیمت هر دارایی در روز D، آخرین قیمت پایانی ثبت‌شده تا روز D است (از داده‌های ذخیره‌شدهٔ MarketData).
 *  - Snapshotها ذخیره می‌شوند و سریع‌ترین راه نمایش تاریخچه، خواندن همان رکوردهاست؛ اما پس از هر تغییر در
 *    رویدادهای گذشته، تاریخ‌های متأثر (از تاریخ رویداد به بعد) علامت‌گذاری و از روی داده‌های تاریخی بازار
 *    بازمحاسبه می‌شوند (نه از روی وضعیت فعلی).
 */

export interface BuildSnapshotsInput {
  portfolioId: string;
  dataset: LedgerDataset;
  assets: Asset[];
  marketData: MarketData[];
  /** تاریخ‌های معاملاتی (ISO، صعودی و یکتا) */
  tradingDates: string[];
  /** امروز به وقت تهران؛ تاریخ‌های بعد از آن نادیده گرفته می‌شوند */
  today: string;
  /** Snapshotهای موجود برای حفظ createdAt */
  existing?: DailyPortfolioHistory[];
  now?: string;
}

export interface BuildSnapshotsResult {
  snapshots: DailyPortfolioHistory[];
  firstEventDate: string | null;
  lastDate: string | null;
}

export function makeSnapshotId(portfolioId: string, date: string): string {
  return `${portfolioId}:${date}`;
}

export function firstLedgerEventDate(dataset: LedgerDataset): string | null {
  let first: string | null = null;
  const consider = (d: string) => {
    if (!first || d < first) first = d;
  };
  for (const t of dataset.transactions) consider(t.transactionDate);
  for (const c of dataset.corporateActions) consider(c.date);
  for (const c of dataset.cashTransactions) {
    if (c.relatedTransactionId || c.relatedCorporateActionId) continue;
    consider(c.date);
  }
  return first;
}

/**
 * فهرست یکتای تاریخ‌های معاملاتی بازار.
 * اگر تقویم شاخص‌ها (تاریخچهٔ شاخص کل از TSETMC) موجود باشد، مبنای تقویم همان است تا قیمت‌های دستی
 * ثبت‌شده در روزهای تعطیل، Snapshot مصنوعی نسازند؛ در غیر این صورت از تاریخ‌های دادهٔ بازار استفاده می‌شود.
 */
export function collectTradingDates(indexDates: string[], marketDataDates: string[], lastMarketDate: string | null): string[] {
  const set = new Set<string>();
  if (indexDates.length > 0) {
    for (const d of indexDates) set.add(d);
  } else {
    for (const d of marketDataDates) set.add(d);
  }
  if (lastMarketDate) set.add(lastMarketDate);
  return Array.from(set).sort();
}

export function buildSnapshots(input: BuildSnapshotsInput): BuildSnapshotsResult {
  const now = input.now ?? new Date().toISOString();
  const firstEventDate = firstLedgerEventDate(input.dataset);
  if (!firstEventDate) {
    return { snapshots: [], firstEventDate: null, lastDate: null };
  }

  const dates = Array.from(
    new Set(
      input.tradingDates.filter((d) => d <= input.today && d >= firstEventDate),
    ),
  ).sort();
  if (dates.length === 0) {
    return { snapshots: [], firstEventDate, lastDate: null };
  }

  const assetsById = new Map(input.assets.map((a) => [a.id, a]));
  const lookup = buildPriceLookup(input.marketData);
  const timeline = simulateLedger(input.dataset, dates);
  const existingById = new Map((input.existing ?? []).map((s) => [s.id, s]));

  interface Draft {
    date: string;
    value: Dec;
    netFlow: Dec;
    base: Omit<DailyPortfolioHistory, 'twr' | 'dailyReturn' | 'dirty' | 'createdAt' | 'updatedAt' | 'id'>;
  }

  const drafts: Draft[] = [];
  let prevDate: string | null = null;
  for (const { date, state } of timeline) {
    const valuation = valuePortfolio(state, assetsById, lookup, { asOfDate: date, live: false });
    const flow = netExternalFlow(input.dataset, prevDate, date);
    const positions: SnapshotPosition[] = valuation.positions.map((p) => ({
      assetId: p.assetId,
      symbol: p.symbol,
      quantity: decToString(p.quantity),
      price: p.price === null ? null : decToString(p.price),
      priceDate: p.priceDate,
      value: decToString(p.marketValue),
      costBasis: decToString(p.costBasis),
    }));
    drafts.push({
      date,
      value: valuation.totalPortfolioValue,
      netFlow: flow,
      base: {
        portfolioId: input.portfolioId,
        date,
        totalAssetValue: decToString(valuation.totalAssetValue),
        cashBalance: decToString(valuation.cashBalance),
        totalPortfolioValue: decToString(valuation.totalPortfolioValue),
        realizedPnL: decToString(valuation.realizedPnL),
        unrealizedPnL: decToString(valuation.unrealizedPnL),
        totalPnL: decToString(valuation.totalPnL),
        dividendsReceived: decToString(valuation.dividendsReceived),
        netFlow: decToString(flow),
        positions,
        unpricedAssetIds: valuation.unpricedAssetIds,
        isPartial: valuation.unpricedAssetIds.length > 0,
        marketDataTimestamp: valuation.newestPriceUpdatedAt,
      },
    });
    prevDate = date;
  }

  const twrSeries = computeTwrSeries(
    drafts.map((d) => ({ date: d.date, value: d.value, netFlow: d.netFlow, valid: !d.base.isPartial })),
  );

  const snapshots: DailyPortfolioHistory[] = drafts.map((d, i) => {
    const id = makeSnapshotId(input.portfolioId, d.date);
    const prev = existingById.get(id);
    const t = twrSeries[i];
    const built: DailyPortfolioHistory = {
      id,
      ...d.base,
      // نسبت‌های بازده با ۱۶ رقم اعشار ذخیره می‌شوند تا نویز دقت ۳۴ رقمی Decimal در مقایسه‌ها اثر نکند
      twr: t.twr === null ? null : decToString(t.twr.toDecimalPlaces(16, 5)),
      dailyReturn: t.dailyReturn === null ? null : decToString(t.dailyReturn.toDecimalPlaces(16, 5)),
      dirty: false,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    // اگر محاسبات بدون تغییر است، رکورد قبلی (با createdAt و updatedAt اصلی) دست‌نخورده می‌ماند
    if (prev && !prev.dirty && snapshotsEqual(prev, built)) return prev;
    return built;
  });

  return { snapshots, firstEventDate, lastDate: dates[dates.length - 1] };
}

/** مقایسهٔ دو Snapshot از نظر محتوای محاسباتی (برای جلوگیری از نوشتن غیرضروری) */
export function snapshotsEqual(a: DailyPortfolioHistory, b: DailyPortfolioHistory): boolean {
  const keys: Array<keyof DailyPortfolioHistory> = [
    'totalAssetValue',
    'cashBalance',
    'totalPortfolioValue',
    'realizedPnL',
    'unrealizedPnL',
    'totalPnL',
    'dividendsReceived',
    'twr',
    'dailyReturn',
    'netFlow',
    'isPartial',
    'marketDataTimestamp',
    'dirty',
  ];
  for (const k of keys) {
    if (a[k] !== b[k]) return false;
  }
  if (a.unpricedAssetIds.length !== b.unpricedAssetIds.length) return false;
  if (a.unpricedAssetIds.some((id, i) => id !== b.unpricedAssetIds[i])) return false;
  if (a.positions.length !== b.positions.length) return false;
  for (let i = 0; i < a.positions.length; i++) {
    const x = a.positions[i];
    const y = b.positions[i];
    if (
      x.assetId !== y.assetId ||
      x.symbol !== y.symbol ||
      x.quantity !== y.quantity ||
      x.price !== y.price ||
      x.priceDate !== y.priceDate ||
      x.value !== y.value ||
      x.costBasis !== y.costBasis
    ) {
      return false;
    }
  }
  return true;
}

/** خالص جریان نقدی خارجی یک روز مشخص */
export function dailyNetExternalFlow(dataset: LedgerDataset, date: string): Dec {
  let total = ZERO;
  for (const ct of dataset.cashTransactions) {
    if (ct.relatedTransactionId || ct.relatedCorporateActionId) continue;
    if (ct.date !== date) continue;
    if (ct.transactionType === 'deposit' || ct.transactionType === 'withdrawal' || ct.transactionType === 'initial_balance') {
      total = total.plus(Dec(ct.amount));
    }
  }
  return total;
}
