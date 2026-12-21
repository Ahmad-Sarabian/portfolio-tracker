import { Dec, ZERO, decToString } from '../decimal';
import type { Asset, LedgerDataset, MarketData, PriceSource } from '../types';
import { replayLedger, type LedgerState } from './ledger';

/**
 * ارزش‌گذاری پرتفوی: ارزش روز هر دارایی، ارزش کل پرتفوی، سود/زیان تحقق‌نیافته و تحقق‌یافته.
 *
 * ارزش روز دارایی = تعداد موجودی × قیمت روز (قیمت پایانی)
 * ارزش کل پرتفوی = مجموع ارزش روز دارایی‌ها + موجودی نقد
 * سود و زیان تحقق‌نیافته = ارزش روز دارایی‌های موجود − بهای تمام‌شدهٔ موجودی
 * سود و زیان تحقق‌یافته = خالص دریافتی فروش − بهای تمام‌شدهٔ واحدهای فروخته‌شده (در دفتر کل)
 * سود و زیان کل = تحقق‌یافته + تحقق‌نیافته + سودهای نقدی دریافت‌شده
 *
 * این ماژول هیچ داده‌ای نمی‌سازد: اگر برای دارایی قیمتی موجود نباشد، آن دارایی «بدون قیمت» علامت می‌خورد
 * و در محاسبهٔ ارزش با صفر لحاظ می‌شود تا عدد ساختگی نمایش داده نشود.
 */

export interface PricePoint {
  date: string;
  closingPrice: Dec;
  source: PriceSource;
  updatedAt: string;
}

export interface PriceLookup {
  /** جدیدترین قیمت با تاریخ <= asOfDate؛ اگر asOfDate خالی باشد جدیدترین قیمت موجود */
  atOrBefore(assetId: string, asOfDate: string | null): PricePoint | null;
  /** جدیدترین قیمت موجود برای دارایی */
  latest(assetId: string): PricePoint | null;
}

interface IndexedRow extends PricePoint {
  raw: MarketData;
}

export function buildPriceLookup(rows: MarketData[]): PriceLookup {
  const byAsset = new Map<string, PricePoint[]>();
  for (const r of rows) {
    if (!r.closingPrice) continue;
    let price: Dec;
    try {
      price = Dec(r.closingPrice);
    } catch {
      continue;
    }
    if (!price.isFinite() || price.lessThan(0)) continue;
    const arr = byAsset.get(r.assetId) ?? [];
    arr.push({ date: r.date, closingPrice: price, source: r.source, updatedAt: r.updatedAt });
    byAsset.set(r.assetId, arr);
  }
  byAsset.forEach((arr) => arr.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));

  const atOrBefore = (assetId: string, asOfDate: string | null): PricePoint | null => {
    const arr = byAsset.get(assetId);
    if (!arr || arr.length === 0) return null;
    if (asOfDate === null) return arr[arr.length - 1];
    let lo = 0;
    let hi = arr.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid].date <= asOfDate) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans >= 0 ? arr[ans] : null;
  };

  return {
    atOrBefore,
    latest: (assetId) => atOrBefore(assetId, null),
  };
}

export type PriceFreshness = 'fresh' | 'stale' | 'manual' | 'unknown' | 'none';

export function classifyFreshness(
  priceDate: string | null,
  source: PriceSource | null,
  lastMarketDate: string | null,
): PriceFreshness {
  if (!priceDate || !source) return 'none';
  if (source !== 'tsetmc') return 'manual';
  if (!lastMarketDate) return 'unknown';
  return priceDate >= lastMarketDate ? 'fresh' : 'stale';
}

export interface AssetValuation {
  assetId: string;
  symbol: string;
  name: string;
  assetType: Asset['assetType'] | null;
  quantity: Dec;
  avgCost: Dec;
  costBasis: Dec;
  realizedPnL: Dec;
  price: Dec | null;
  priceDate: string | null;
  priceSource: PriceSource | null;
  priceUpdatedAt: string | null;
  marketValue: Dec;
  unrealizedPnL: Dec;
  unrealizedPnLPercent: Dec | null;
  weight: Dec;
  isPriced: boolean;
  freshness: PriceFreshness;
}

export interface PortfolioValuation {
  asOfDate: string;
  live: boolean;
  positions: AssetValuation[];
  cashBalance: Dec;
  totalAssetValue: Dec;
  totalPortfolioValue: Dec;
  costBasisTotal: Dec;
  realizedPnL: Dec;
  unrealizedPnL: Dec;
  dividendsReceived: Dec;
  totalPnL: Dec;
  /** مجموع جریان‌های نقدی خارجی (واریز − برداشت) */
  netInvested: Dec;
  /** بازده ساده روی سرمایهٔ خالص ورودی؛ null اگر سرمایهٔ ورودی مثبت نباشد */
  simpleReturnRatio: Dec | null;
  unpricedAssetIds: string[];
  stalePriceAssetIds: string[];
  /** مجموع کارمزدهای پرداختی */
  totalCommissions: Dec;
  lastMarketDate: string | null;
  newestPriceDate: string | null;
  newestPriceUpdatedAt: string | null;
}

export interface ValuationOptions {
  /** تاریخ ارزش‌گذاری؛ برای ارزش‌گذاری زنده، امروز تهران */
  asOfDate: string;
  /** true: از جدیدترین قیمت موجود استفاده کن (ارزش‌گذاری جاری) */
  live?: boolean;
  /** آخرین روز معاملاتی شناخته‌شدهٔ بازار برای تشخیص تازگی قیمت */
  lastMarketDate?: string | null;
}

export function valuePortfolio(
  state: LedgerState,
  assetsById: Map<string, Asset>,
  lookup: PriceLookup,
  opts: ValuationOptions,
): PortfolioValuation {
  const live = opts.live ?? false;
  const lastMarketDate = opts.lastMarketDate ?? null;
  const raw: Array<Omit<AssetValuation, 'weight' | 'freshness'>> = [];

  state.positions.forEach((pos) => {
    if (pos.quantity.lessThanOrEqualTo(0)) return;
    const asset = assetsById.get(pos.assetId);
    const pp = live ? lookup.latest(pos.assetId) : lookup.atOrBefore(pos.assetId, opts.asOfDate);
    const price = pp ? pp.closingPrice : null;
    const isPriced = price !== null;
    const marketValue = isPriced ? pos.quantity.times(price!) : ZERO;
    const unrealizedPnL = isPriced ? marketValue.minus(pos.costBasis) : ZERO;
    const unrealizedPnLPercent =
      isPriced && pos.costBasis.greaterThan(0) ? unrealizedPnL.div(pos.costBasis) : null;
    raw.push({
      assetId: pos.assetId,
      symbol: asset?.symbol ?? pos.assetId,
      name: asset?.name ?? '',
      assetType: asset?.assetType ?? null,
      quantity: pos.quantity,
      avgCost: pos.avgCost,
      costBasis: pos.costBasis,
      realizedPnL: pos.realizedPnL,
      price,
      priceDate: pp?.date ?? null,
      priceSource: pp?.source ?? null,
      priceUpdatedAt: pp?.updatedAt ?? null,
      marketValue,
      unrealizedPnL,
      unrealizedPnLPercent,
      isPriced,
    });
  });

  raw.sort((a, b) => {
    if (a.marketValue.equals(b.marketValue)) return a.symbol < b.symbol ? -1 : 1;
    return b.marketValue.minus(a.marketValue).isPositive() ? 1 : -1;
  });

  let totalAssetValue = ZERO;
  let costBasisTotal = ZERO;
  let unrealizedPnL = ZERO;
  const unpricedAssetIds: string[] = [];
  const stalePriceAssetIds: string[] = [];
  let newestPriceDate: string | null = null;
  let newestPriceUpdatedAt: string | null = null;

  const withMeta: Array<AssetValuation> = raw.map((p) => {
    totalAssetValue = totalAssetValue.plus(p.marketValue);
    costBasisTotal = costBasisTotal.plus(p.costBasis);
    unrealizedPnL = unrealizedPnL.plus(p.unrealizedPnL);
    if (!p.isPriced) unpricedAssetIds.push(p.assetId);
    const freshness = live ? classifyFreshness(p.priceDate, p.priceSource, lastMarketDate) : 'unknown';
    if (freshness === 'stale') stalePriceAssetIds.push(p.assetId);
    if (p.priceDate && (newestPriceDate === null || p.priceDate > newestPriceDate)) {
      newestPriceDate = p.priceDate;
      newestPriceUpdatedAt = p.priceUpdatedAt;
    } else if (p.priceUpdatedAt && (newestPriceUpdatedAt === null || p.priceUpdatedAt > newestPriceUpdatedAt)) {
      newestPriceUpdatedAt = p.priceUpdatedAt;
    }
    return { ...p, weight: ZERO, freshness };
  });

  const cashBalance = state.cash;
  const totalPortfolioValue = totalAssetValue.plus(cashBalance);
  const positions: AssetValuation[] = withMeta.map((p) => ({
    ...p,
    weight: totalPortfolioValue.greaterThan(0) ? p.marketValue.div(totalPortfolioValue) : ZERO,
  }));

  const netInvested = state.externalFlows.reduce((acc, f) => acc.plus(f.amount), ZERO);
  const realizedPnL = state.realizedPnL;
  const dividendsReceived = state.dividendsReceived;
  const totalPnL = realizedPnL.plus(unrealizedPnL).plus(dividendsReceived);
  const simpleReturnRatio = netInvested.greaterThan(0) ? totalPnL.div(netInvested) : null;

  return {
    asOfDate: opts.asOfDate,
    live,
    positions,
    cashBalance,
    totalAssetValue,
    totalPortfolioValue,
    costBasisTotal,
    realizedPnL,
    unrealizedPnL,
    dividendsReceived,
    totalPnL,
    netInvested,
    simpleReturnRatio,
    unpricedAssetIds,
    stalePriceAssetIds,
    totalCommissions: state.totalCommissions,
    lastMarketDate,
    newestPriceDate,
    newestPriceUpdatedAt,
  };
}

/** ارزش‌گذاری جاری از روی داده‌های خام (راحتی برای سرویس‌ها و تست‌ها) */
export function valueCurrentPortfolio(
  dataset: LedgerDataset,
  assets: Asset[],
  marketRows: MarketData[],
  opts: { asOfDate: string; lastMarketDate?: string | null },
): { state: LedgerState; valuation: PortfolioValuation } {
  const state = replayLedger(dataset);
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  const lookup = buildPriceLookup(marketRows);
  const valuation = valuePortfolio(state, assetsById, lookup, {
    asOfDate: opts.asOfDate,
    live: true,
    lastMarketDate: opts.lastMarketDate ?? null,
  });
  return { state, valuation };
}

export function decToStrOrNull(d: Dec | null | undefined): string | null {
  return d === null || d === undefined ? null : decToString(d);
}
