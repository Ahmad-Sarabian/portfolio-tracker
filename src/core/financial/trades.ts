import { Dec, ZERO, decToString } from '../decimal';
import { daysBetweenISO } from '../calendar';
import type { Asset, CorporateAction, LedgerDataset, Transaction } from '../types';
import type { PriceLookup } from './valuation';

/**
 * کیفیت معاملات — تحلیل «تصمیم‌های خرید» و «نتیجهٔ فروش‌ها» به‌صورت خالص و مستقل از UI.
 *
 * روش:
 *  - هر خرید یک «لات» (بستهٔ خرید) با تاریخ، تعداد و بهای تمام‌شدهٔ خودش (با کارمزد) می‌سازد.
 *  - فروش‌ها به روش FIFO از لات‌های قدیمی‌تر کم می‌شوند تا سهم هر خرید از فروش‌ها و نتیجهٔ آن مشخص شود.
 *    (این روش فقط تحلیلی است و حسابداری دفتر کل همان میانگین موزون متحرک باقی می‌ماند.)
 *  - رویدادهای شرکتی روی لات‌های باز اعمال می‌شوند: سهام جایزه و تجزیه/تجمیع تعداد را مقیاس می‌دهند،
 *    افزایش سرمایه تعداد و بهای تمام‌شده را افزایش می‌دهد و تغییر نماد لات‌ها را به نماد جدید منتقل می‌کند.
 *  - بازده هر لات = (خالص دریافتی از فروش‌ها + ارزش روز باقی‌مانده) ÷ بهای تمام‌شده − ۱
 *  - بازده شاخص مرجع در همان بازهٔ [تاریخ خرید، تاریخ بستن لات یا امروز] محاسبه و «بازده مازاد» = بازده لات − بازده شاخص.
 *
 * با حجم نمونهٔ کم، عدد گمراه‌کننده ساخته نمی‌شود: میانگین‌ها فقط روی لات‌های دارای قیمت/داده معتبر محاسبه می‌شوند
 * و نرخ برد و دورهٔ نگهداری همراه با حجم نمونه برگردانده می‌شوند.
 */

export interface LotAnalysis {
  /** شناسهٔ معاملهٔ خرید متناظر */
  txId: string;
  assetId: string;
  symbol: string;
  buyDate: string;
  /** تعداد خریداری‌شده در معاملهٔ خرید (پیش از اعمال رویدادهای شرکتی) */
  boughtQuantity: Dec;
  /** بهای تمام‌شدهٔ کل لات: مبلغ خرید + کارمزد + پرداخت‌های افزایش سرمایه */
  totalCost: Dec;
  /** بهای تمام‌شدهٔ واحدهای فروخته‌شده (FIFO) */
  costOfSold: Dec;
  /** بهای تمام‌شدهٔ واحدهای باقی‌مانده */
  remainingCost: Dec;
  /** تعداد فروخته‌شده از این لات */
  soldQuantity: Dec;
  /** تعداد باقی‌مانده از این لات (پس از اعمال رویدادهای شرکتی) */
  remainingQuantity: Dec;
  /** خالص دریافتی از فروش‌های این لات */
  realizedProceeds: Dec;
  /** ارزش روز باقی‌مانده در تاریخ ارزیابی؛ null اگر قیمتی موجود نباشد */
  currentValue: Dec | null;
  /** خالص دریافتی + ارزش روز؛ null اگر قیمت روز موجود نباشد */
  totalValue: Dec | null;
  /** سود/زیان کل لات = totalValue − totalCost */
  pnl: Dec | null;
  /** بازده لات (کسر)؛ null اگر قیمت روز موجود نباشد */
  returnPct: Dec | null;
  /** بازده شاخص مرجع در همان بازه؛ null اگر تاریخچهٔ شاخص برای آن بازه موجود نباشد */
  benchmarkReturnPct: Dec | null;
  /** بازده لات منهای بازده شاخص مرجع */
  excessReturnPct: Dec | null;
  /** تاریخ بسته‌شدن لات (آخرین فروش)؛ null اگر هنوز باز است */
  closedDate: string | null;
  /** تعداد روز نگهداری (تا تاریخ بسته‌شدن یا تاریخ ارزیابی) */
  holdingDays: number | null;
  status: 'open' | 'partial' | 'closed';
}

export interface SellAnalysis {
  txId: string;
  assetId: string;
  symbol: string;
  date: string;
  quantity: Dec;
  /** خالص دریافتی فروش */
  proceeds: Dec;
  /** بهای تمام‌شدهٔ واحدهای فروخته‌شده (FIFO) */
  costOfSold: Dec;
  realizedPnL: Dec;
  /** بازده فروش نسبت به بهای تمام‌شده؛ null اگر costOfSold صفر باشد */
  returnPct: Dec | null;
}

export interface TradeQualitySummary {
  totalBuys: number;
  totalSells: number;
  lots: LotAnalysis[];
  sells: SellAnalysis[];

  /** فروش‌های سودده / زیان‌ده / بی‌تفاوت */
  sellWins: number;
  sellLosses: number;
  sellBreakeven: number;
  /** نرخ برد فروش‌ها: فروش‌های سودده ÷ کل فروش‌ها؛ null اگر فروشی نباشد */
  sellWinRate: Dec | null;
  /** میانگین سود فروش‌های سودده */
  avgWin: Dec | null;
  /** میانگین زیان فروش‌های زیان‌ده (مقدار مطلق، مثبت) */
  avgLoss: Dec | null;
  /** نسبت میانگین برد به میانگین باخت؛ null اگر یکی از آن‌ها موجود نباشد */
  payoffRatio: Dec | null;
  /** مجموع سود فروش‌ها ÷ مجموع زیان فروش‌ها (مقدار مطلق)؛ null اگر زیانی نباشد */
  profitFactor: Dec | null;

  /** تعداد لات‌های بسته‌شده / باز / نیمه‌بسته */
  closedLots: number;
  openLots: number;
  /** لات‌های سودده و زیان‌ده در بین لات‌های بسته‌شده */
  lotWins: number;
  lotLosses: number;
  /** نرخ برد لات‌های بسته‌شده؛ null اگر لات بسته‌ای نباشد */
  lotWinRate: Dec | null;
  /** میانگین وزنی بازده لات‌ها (به وزن بهای تمام‌شده)؛ null اگر داده نباشد */
  weightedAvgLotReturn: Dec | null;
  /** میانگین وزنی بازده شاخص در بازهٔ همان لات‌ها */
  weightedAvgBenchmarkReturn: Dec | null;
  /** میانگین وزنی بازده مازاد لات‌ها نسبت به شاخص */
  weightedAvgExcessReturn: Dec | null;
  /** سهم لات‌های دارای دادهٔ شاخص که بازده آن‌ها از شاخص بیشتر بوده (کسر ۰ تا ۱) */
  beatBenchmarkRate: Dec | null;
  /** تعداد لات‌هایی که دادهٔ شاخص برای آن‌ها موجود است */
  lotsWithBenchmark: number;

  /** میانگین و میانهٔ دورهٔ نگهداری لات‌های بسته‌شده (روز) */
  avgHoldingDays: Dec | null;
  medianHoldingDays: Dec | null;
  avgHoldingDaysWinners: Dec | null;
  avgHoldingDaysLosers: Dec | null;

  /** نام شاخص مرجع */
  benchmarkName: string;
  /** آیا تاریخچهٔ شاخص مرجع موجود بوده است؟ */
  hasBenchmarkData: boolean;
  /** تاریخ ارزیابی */
  asOfDate: string;
}

/* ------------------------------------------------------------------ */
/*                        ابزارهای کمکی شاخص                          */
/* ------------------------------------------------------------------ */

/** مقدار سری در تاریخ <= date (نزدیک‌ترین مقدار موجود در گذشته) */
export function valueAtOrBefore(series: Array<{ date: string; value: Dec }>, date: string): Dec | null {
  let ans: Dec | null = null;
  for (const p of series) {
    if (p.date <= date) ans = p.value;
    else break;
  }
  return ans;
}

/** بازده شاخص بین دو تاریخ (از مقدار موجود در startDate تا مقدار موجود در endDate) */
export function indexReturnBetween(series: Array<{ date: string; value: Dec }>, startDate: string, endDate: string): Dec | null {
  if (endDate < startDate) return null;
  const start = valueAtOrBefore(series, startDate);
  const end = valueAtOrBefore(series, endDate);
  if (start === null || end === null || start.lessThanOrEqualTo(0)) return null;
  return end.div(start).minus(1);
}

/* ------------------------------------------------------------------ */
/*                         موتور لات‌ها (FIFO)                         */
/* ------------------------------------------------------------------ */

interface LotState {
  txId: string;
  assetId: string;
  buyDate: string;
  boughtQuantity: Dec;
  totalCost: Dec;
  remainingQuantity: Dec;
  remainingCost: Dec;
  soldQuantity: Dec;
  costOfSold: Dec;
  realizedProceeds: Dec;
  closedDate: string | null;
}

const CA_RANK: Record<CorporateAction['actionType'], number> = {
  symbol_change: 0,
  cash_dividend: 1,
  stock_split: 2,
  bonus_shares: 3,
  capital_increase: 4,
};
const RANK_TX = 5;

type LotEvent =
  | { kind: 'tx'; date: string; rank: number; ts: number; id: string; tx: Transaction }
  | { kind: 'ca'; date: string; rank: number; ts: number; id: string; ca: CorporateAction };

function tsOf(iso: string | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

function buildLotEvents(dataset: LedgerDataset): LotEvent[] {
  const events: LotEvent[] = [];
  for (const tx of dataset.transactions) {
    events.push({ kind: 'tx', date: tx.transactionDate, rank: RANK_TX, ts: tsOf(tx.createdAt), id: tx.id, tx });
  }
  for (const ca of dataset.corporateActions) {
    events.push({ kind: 'ca', date: ca.date, rank: CA_RANK[ca.actionType] ?? 9, ts: tsOf(ca.createdAt), id: ca.id, ca });
  }
  events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return events;
}

function applyCaToLots(lots: LotState[], ca: CorporateAction): void {
  if (ca.actionType === 'cash_dividend') return; // سود نقدی درآمد است و بهای تمام‌شده/تعداد لات را تغییر نمی‌دهد
  if (ca.actionType === 'symbol_change') {
    if (!ca.newAssetId || ca.newAssetId === ca.assetId) return;
    for (const l of lots) {
      if (l.assetId === ca.assetId && l.remainingQuantity.greaterThan(0)) l.assetId = ca.newAssetId;
    }
    return;
  }
  const open = lots.filter((l) => l.assetId === ca.assetId && l.remainingQuantity.greaterThan(0));
  if (open.length === 0) return;

  if (ca.actionType === 'bonus_shares') {
    let ratio: Dec;
    try {
      ratio = Dec(ca.ratio ?? '');
    } catch {
      return;
    }
    if (!ratio.isFinite() || ratio.lessThanOrEqualTo(0)) return;
    for (const l of open) l.remainingQuantity = l.remainingQuantity.times(Dec(1).plus(ratio));
    return;
  }
  if (ca.actionType === 'stock_split') {
    let factor: Dec;
    try {
      factor = Dec(ca.ratio ?? '');
    } catch {
      return;
    }
    if (!factor.isFinite() || factor.lessThanOrEqualTo(0)) return;
    for (const l of open) l.remainingQuantity = l.remainingQuantity.times(factor);
    return;
  }
  if (ca.actionType === 'capital_increase') {
    let ratio: Dec;
    let price: Dec;
    try {
      ratio = Dec(ca.ratio ?? '');
      price = Dec(ca.subscriptionPrice ?? '0');
    } catch {
      return;
    }
    if (!ratio.isFinite() || ratio.lessThanOrEqualTo(0) || !price.isFinite() || price.lessThan(0)) return;
    for (const l of open) {
      const newUnits = l.remainingQuantity.times(ratio);
      const paid = newUnits.times(price);
      l.remainingQuantity = l.remainingQuantity.plus(newUnits);
      l.totalCost = l.totalCost.plus(paid);
      l.remainingCost = l.remainingCost.plus(paid);
    }
  }
}

function consumeLotsFifo(lots: LotState[], assetId: string, qty: Dec, netProceeds: Dec, date: string, txId: string): { costOfSold: Dec; consumed: Dec } {
  let need = qty;
  let costOfSold = ZERO;
  let consumed = ZERO;
  const netPerUnit = netProceeds.div(qty);
  for (const l of lots) {
    if (need.lessThanOrEqualTo(0)) break;
    if (l.assetId !== assetId || l.remainingQuantity.lessThanOrEqualTo(0)) continue;
    const take = l.remainingQuantity.lessThan(need) ? l.remainingQuantity : need;
    const portionCost = take.equals(l.remainingQuantity) ? l.remainingCost : l.remainingCost.div(l.remainingQuantity).times(take);
    l.remainingQuantity = l.remainingQuantity.minus(take);
    l.remainingCost = l.remainingCost.minus(portionCost);
    l.soldQuantity = l.soldQuantity.plus(take);
    l.costOfSold = l.costOfSold.plus(portionCost);
    l.realizedProceeds = l.realizedProceeds.plus(take.times(netPerUnit));
    costOfSold = costOfSold.plus(portionCost);
    consumed = consumed.plus(take);
    need = need.minus(take);
    if (l.remainingQuantity.isZero()) {
      l.closedDate = date;
      void txId;
    }
  }
  return { costOfSold, consumed };
}

/* ------------------------------------------------------------------ */
/*                        تحلیل کیفیت معاملات                        */
/* ------------------------------------------------------------------ */

export interface TradeQualityInput {
  dataset: LedgerDataset;
  assetsById: Map<string, Asset>;
  /** قیمت‌های روز برای ارزش‌گذاری لات‌های باز */
  priceLookup: PriceLookup;
  /** سری شاخص مرجع (صعودی بر اساس تاریخ) */
  benchmarkSeries: Array<{ date: string; value: Dec }>;
  /** تاریخ ارزیابی (امروز) */
  asOfDate: string;
  benchmarkName?: string;
}

/**
 * تحلیل کامل کیفیت معاملات: هر خرید (لات)، هر فروش، نرخ برد، نسبت برد/باخت، دورهٔ نگهداری و بازده مازاد نسبت به شاخص مرجع.
 */
export function computeTradeQuality(input: TradeQualityInput): TradeQualitySummary {
  const { dataset, assetsById, priceLookup, benchmarkSeries, asOfDate } = input;
  const benchmarkName = input.benchmarkName ?? 'شاخص کل';
  const events = buildLotEvents(dataset);

  const lots: LotState[] = [];
  const sells: SellAnalysis[] = [];
  const seenTx = new Set<string>();
  const seenCa = new Set<string>();

  for (const ev of events) {
    if (ev.kind === 'ca') {
      if (seenCa.has(ev.id)) continue;
      seenCa.add(ev.id);
      applyCaToLots(lots, ev.ca);
      continue;
    }
    if (seenTx.has(ev.id)) continue;
    seenTx.add(ev.id);
    const tx = ev.tx;
    let qty: Dec, price: Dec, commission: Dec;
    try {
      qty = Dec(tx.quantity);
      price = Dec(tx.price);
      commission = Dec(tx.commission || '0');
    } catch {
      continue;
    }
    if (!qty.isFinite() || !price.isFinite() || !commission.isFinite() || qty.lessThanOrEqualTo(0) || price.lessThan(0) || commission.lessThan(0)) continue;

    if (tx.transactionType === 'buy') {
      const total = qty.times(price).plus(commission);
      lots.push({
        txId: tx.id,
        assetId: tx.assetId,
        buyDate: tx.transactionDate,
        boughtQuantity: qty,
        totalCost: total,
        remainingQuantity: qty,
        remainingCost: total,
        soldQuantity: ZERO,
        costOfSold: ZERO,
        realizedProceeds: ZERO,
        closedDate: null,
      });
    } else if (tx.transactionType === 'sell') {
      const proceeds = qty.times(price).minus(commission);
      const { costOfSold, consumed } = consumeLotsFifo(lots, tx.assetId, qty, proceeds, tx.transactionDate, tx.id);
      if (consumed.lessThanOrEqualTo(0)) continue; // فروش بدون موجودی معتبر (نباید در دفتر معتبر رخ دهد)
      const realizedPnL = proceeds.minus(costOfSold);
      sells.push({
        txId: tx.id,
        assetId: tx.assetId,
        symbol: assetsById.get(tx.assetId)?.symbol ?? tx.assetId,
        date: tx.transactionDate,
        quantity: consumed,
        proceeds,
        costOfSold,
        realizedPnL,
        returnPct: costOfSold.greaterThan(0) ? realizedPnL.div(costOfSold) : null,
      });
    }
  }

  // ارزیابی هر لات
  const lotAnalyses: LotAnalysis[] = lots.map((l) => {
    const symbol = assetsById.get(l.assetId)?.symbol ?? l.assetId;
    const isOpen = l.remainingQuantity.greaterThan(0);
    let currentValue: Dec | null = null;
    if (isOpen) {
      const pp = priceLookup.latest(l.assetId);
      currentValue = pp ? l.remainingQuantity.times(pp.closingPrice) : null;
    }
    const totalValue = isOpen ? (currentValue === null ? null : l.realizedProceeds.plus(currentValue)) : l.realizedProceeds;
    const pnl = totalValue === null ? null : totalValue.minus(l.totalCost);
    const returnPct = pnl === null || l.totalCost.lessThanOrEqualTo(0) ? null : pnl.div(l.totalCost);
    const closedDate = isOpen ? null : l.closedDate;
    const endDate = closedDate ?? asOfDate;
    const holdingDays = daysBetweenISO(l.buyDate, endDate);
    const benchmarkReturnPct = indexReturnBetween(benchmarkSeries, l.buyDate, endDate);
    const excessReturnPct = returnPct !== null && benchmarkReturnPct !== null ? returnPct.minus(benchmarkReturnPct) : null;
    const status: LotAnalysis['status'] = !isOpen ? 'closed' : l.soldQuantity.greaterThan(0) ? 'partial' : 'open';
    return {
      txId: l.txId,
      assetId: l.assetId,
      symbol,
      buyDate: l.buyDate,
      boughtQuantity: l.boughtQuantity,
      totalCost: l.totalCost,
      costOfSold: l.costOfSold,
      remainingCost: l.remainingCost,
      soldQuantity: l.soldQuantity,
      remainingQuantity: l.remainingQuantity,
      realizedProceeds: l.realizedProceeds,
      currentValue,
      totalValue,
      pnl,
      returnPct,
      benchmarkReturnPct,
      excessReturnPct,
      closedDate,
      holdingDays,
      status,
    };
  });

  // آمار فروش‌ها
  const sellWinsList = sells.filter((s) => s.realizedPnL.greaterThan(0));
  const sellLossList = sells.filter((s) => s.realizedPnL.lessThan(0));
  const sellBreakeven = sells.length - sellWinsList.length - sellLossList.length;
  const sellWinRate = sells.length > 0 ? Dec(sellWinsList.length).div(sells.length) : null;
  const avgWin = averageOf(sellWinsList.map((s) => s.realizedPnL));
  const avgLossAbs = averageOf(sellLossList.map((s) => s.realizedPnL.abs()));
  const payoffRatio = avgWin !== null && avgLossAbs !== null && avgLossAbs.greaterThan(0) ? avgWin.div(avgLossAbs) : null;
  const totalWin = sellWinsList.reduce((acc, s) => acc.plus(s.realizedPnL), ZERO);
  const totalLossAbs = sellLossList.reduce((acc, s) => acc.plus(s.realizedPnL.abs()), ZERO);
  const profitFactor = totalLossAbs.greaterThan(0) ? totalWin.div(totalLossAbs) : null;

  // آمار لات‌ها
  const closed = lotAnalyses.filter((l) => l.status === 'closed');
  const openLots = lotAnalyses.length - closed.length;
  const lotWinsList = closed.filter((l) => l.pnl !== null && l.pnl.greaterThan(0));
  const lotLossList = closed.filter((l) => l.pnl !== null && l.pnl.lessThan(0));
  const lotWinRate = closed.length > 0 ? Dec(lotWinsList.length).div(closed.length) : null;

  // میانگین‌های وزنی روی لات‌های دارای بازده معتبر (باز و بسته)
  const withReturn = lotAnalyses.filter((l) => l.returnPct !== null && l.totalCost.greaterThan(0));
  const totalWeight = withReturn.reduce((acc, l) => acc.plus(l.totalCost), ZERO);
  const weighted = (pick: (l: LotAnalysis) => Dec | null): Dec | null => {
    if (withReturn.length === 0 || totalWeight.lessThanOrEqualTo(0)) return null;
    let sum = ZERO;
    let usedWeight = ZERO;
    for (const l of withReturn) {
      const v = pick(l);
      if (v === null) continue;
      sum = sum.plus(v.times(l.totalCost));
      usedWeight = usedWeight.plus(l.totalCost);
    }
    return usedWeight.greaterThan(0) ? sum.div(usedWeight) : null;
  };
  const weightedAvgLotReturn = weighted((l) => l.returnPct);
  const weightedAvgBenchmarkReturn = weighted((l) => l.benchmarkReturnPct);
  const weightedAvgExcessReturn = weighted((l) => l.excessReturnPct);

  const withBenchmark = lotAnalyses.filter((l) => l.excessReturnPct !== null);
  const beatCount = withBenchmark.filter((l) => l.excessReturnPct!.greaterThan(0)).length;
  const beatBenchmarkRate = withBenchmark.length > 0 ? Dec(beatCount).div(withBenchmark.length) : null;
  const hasBenchmarkData = benchmarkSeries.length > 0;

  // دورهٔ نگهداری لات‌های بسته‌شده
  const closedDays = closed.filter((l) => l.holdingDays !== null).map((l) => l.holdingDays as number);
  const winnerDays = lotWinsList.filter((l) => l.holdingDays !== null).map((l) => l.holdingDays as number);
  const loserDays = lotLossList.filter((l) => l.holdingDays !== null).map((l) => l.holdingDays as number);

  return {
    totalBuys: lots.length,
    totalSells: sells.length,
    lots: lotAnalyses,
    sells,

    sellWins: sellWinsList.length,
    sellLosses: sellLossList.length,
    sellBreakeven,
    sellWinRate,
    avgWin,
    avgLoss: avgLossAbs,
    payoffRatio,
    profitFactor,

    closedLots: closed.length,
    openLots,
    lotWins: lotWinsList.length,
    lotLosses: lotLossList.length,
    lotWinRate,
    weightedAvgLotReturn,
    weightedAvgBenchmarkReturn,
    weightedAvgExcessReturn,
    beatBenchmarkRate,
    lotsWithBenchmark: withBenchmark.length,

    avgHoldingDays: averageOf(closedDays.map((d) => Dec(d))),
    medianHoldingDays: medianOf(closedDays),
    avgHoldingDaysWinners: averageOf(winnerDays.map((d) => Dec(d))),
    avgHoldingDaysLosers: averageOf(loserDays.map((d) => Dec(d))),

    benchmarkName,
    hasBenchmarkData,
    asOfDate,
  };
}

function averageOf(values: Dec[]): Dec | null {
  if (values.length === 0) return null;
  let sum = ZERO;
  for (const v of values) sum = sum.plus(v);
  return sum.div(values.length);
}

function medianOf(values: number[]): Dec | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const m = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Dec(m);
}

/** فهرست لات‌ها به ترتیب جدیدترین خرید اول (برای نمایش جدولی) */
export function lotsNewestFirst(lots: LotAnalysis[]): LotAnalysis[] {
  return [...lots].sort((a, b) => (a.buyDate !== b.buyDate ? (a.buyDate < b.buyDate ? 1 : -1) : a.txId < b.txId ? 1 : -1));
}

/** برچسب وضعیت لات برای نمایش */
export function lotStatusLabel(status: LotAnalysis['status']): string {
  switch (status) {
    case 'open':
      return 'باز';
    case 'partial':
      return 'نیمه‌فروخته';
    case 'closed':
      return 'بسته‌شده';
  }
}

export { decToString };
