import { describe, expect, it } from 'vitest';
import { Dec, decToString } from '@/core/decimal';
import {
  computeTradeQuality,
  indexReturnBetween,
  lotStatusLabel,
  lotsNewestFirst,
  valueAtOrBefore,
  type TradeQualityInput,
} from '@/core/financial/trades';
import { buildPriceLookup } from '@/core/financial/valuation';
import type { Asset, LedgerDataset, MarketData } from '@/core/types';
import { makeAsset, makeCa, makePrice, makeTx } from '../helpers';

const A1 = makeAsset({ id: 'a1', symbol: 'فولاد', name: 'فولاد مبارکه', instrumentId: '46348559193224090' });
const A2 = makeAsset({ id: 'a2', symbol: 'خودرو', name: 'ایران خودرو', instrumentId: '65883838195688438' });
const assetsById = new Map<string, Asset>([A1, A2].map((a) => [a.id, a]));

const DAYS = ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09', '2026-01-10'];
const d = (i: number) => DAYS[i] ?? `2026-01-${String(10 + i).padStart(2, '0')}`;

function idx(values: string[]): Array<{ date: string; value: Dec }> {
  return values.map((v, i) => ({ date: d(i), value: Dec(v) }));
}

function input(partial: Partial<TradeQualityInput> & { dataset: LedgerDataset }): TradeQualityInput {
  const prices: MarketData[] = [
    makePrice('a1', d(0), '1000'),
    makePrice('a1', d(6), '1300'),
    makePrice('a2', d(0), '2000'),
    makePrice('a2', d(6), '1800'),
  ];
  return {
    assetsById,
    priceLookup: buildPriceLookup(prices),
    benchmarkSeries: idx(['1000', '1000', '1000', '1000', '1000', '1000', '1100', '1100', '1100', '1100']),
    asOfDate: d(6),
    benchmarkName: 'شاخص کل',
    ...partial,
  };
}

function ds(partial: Partial<LedgerDataset>): LedgerDataset {
  return { transactions: [], cashTransactions: [], corporateActions: [], ...partial };
}

describe('کیفیت معاملات — لات‌های خرید (FIFO) و بازده هر خرید', () => {
  it('یک خرید باز: بازده لات، بازده شاخص از تاریخ خرید و بازده مازاد', () => {
    const dataset = ds({ transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '100', d(0))] });
    const q = computeTradeQuality(input({ dataset }));
    expect(q.totalBuys).toBe(1);
    expect(q.lots).toHaveLength(1);
    const lot = q.lots[0];
    // بهای تمام‌شده = 100×1000 + 100 = 100,100
    expect(decToString(lot.totalCost)).toBe('100100');
    expect(lot.remainingQuantity.toNumber()).toBe(100);
    // قیمت روز ۱۳۰۰ → ارزش ۱۳۰,۰۰۰ → سود ۲۹,۹۰۰ → بازده 29,900/100,100
    expect(lot.currentValue!.toNumber()).toBe(130000);
    expect(lot.pnl!.toNumber()).toBe(29900);
    expect(lot.returnPct!.toNumber()).toBeCloseTo(29900 / 100100, 12);
    // شاخص از ۱۰۰۰ به ۱۱۰۰ → +۱۰٪
    expect(lot.benchmarkReturnPct!.toNumber()).toBeCloseTo(0.1, 12);
    expect(lot.excessReturnPct!.toNumber()).toBeCloseTo(29900 / 100100 - 0.1, 12);
    expect(lot.status).toBe('open');
    expect(lot.closedDate).toBeNull();
    expect(lot.holdingDays).toBe(6);
    expect(q.hasBenchmarkData).toBe(true);
    expect(lotsNewestFirst(q.lots)[0].txId).toBe('t1');
    expect(lotStatusLabel(lot.status)).toBe('باز');
  });

  it('خرید، فروش جزئی و فروش کامل: روش FIFO، نرخ برد، نسبت پرداخت و دورهٔ نگهداری', () => {
    // خرید ۱: ۱۰۰ @ ۱۰۰۰ + کارمزد ۱۰۰ → بهای هر واحد ۱۰۰۱
    // خرید ۲: ۱۰۰ @ ۱۲۰۰ + کارمزد ۱۰۰ → بهای هر واحد ۱۲۰۱
    // فروش ۱: ۱۵۰ @ ۱۳۰۰ − کارمزد ۱۵۰ = ۱۹۴,۸۵۰ → ۱۰۰ واحد از لات ۱ (۱۰۰,۱۰۰) و ۵۰ واحد از لات ۲ (۶۰,۰۵۰)
    // فروش ۲: ۵۰ @ ۹۰۰ − کارمزد ۵۰ = ۴۴,۹۵۰ → ۵۰ واحد باقی‌ماندهٔ لات ۲ (۶۰,۰۵۰): زیان ۱۵,۱۰۰
    const dataset = ds({
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '100', d(0)),
        makeTx('t2', 'a1', 'buy', '100', '1200', '100', d(1)),
        makeTx('t3', 'a1', 'sell', '150', '1300', '150', d(3)),
        makeTx('t4', 'a1', 'sell', '50', '900', '50', d(5)),
      ],
    });
    const q = computeTradeQuality(input({ dataset }));
    expect(q.totalBuys).toBe(2);
    expect(q.totalSells).toBe(2);

    const lot1 = q.lots.find((l) => l.txId === 't1')!;
    const lot2 = q.lots.find((l) => l.txId === 't2')!;

    // لات ۱ کاملاً بسته شده با سود: خالص دریافتی = ۱۰۰ × (194,850 ÷ ۱۵۰) = ۱۲۹,۹۰۰
    expect(lot1.status).toBe('closed');
    expect(lot1.soldQuantity.toNumber()).toBe(100);
    expect(lot1.remainingQuantity.toNumber()).toBe(0);
    expect(lot1.costOfSold.toNumber()).toBeCloseTo(100100, 9);
    expect(lot1.realizedProceeds.toNumber()).toBeCloseTo(129900, 9);
    expect(lot1.pnl!.toNumber()).toBeCloseTo(29800, 9);
    expect(lot1.closedDate).toBe(d(3));
    expect(lot1.holdingDays).toBe(3);
    // شاخص از ۱۰۰۰ به ۱۰۰۰ در روز فروش تغییری نداشته → بازده شاخص صفر
    expect(lot1.benchmarkReturnPct!.toNumber()).toBeCloseTo(0, 12);

    // لات ۲: ۵۰ واحد در فروش اول و ۵۰ واحد در فروش دوم فروخته شده → کاملاً بسته با زیان
    expect(lot2.status).toBe('closed');
    expect(lot2.soldQuantity.toNumber()).toBe(100);
    // بهای تمام‌شدهٔ فروخته‌شده = کل ۱۲۰,۱۰۰
    expect(lot2.costOfSold.toNumber()).toBeCloseTo(120100, 9);
    // خالص دریافتی = ۵۰ × (194,850 ÷ ۱۵۰) + ۴۴,950 = ۶۴,۹۵۰ + ۴۴,۹۵۰ = ۱۰۹,۹۰۰
    expect(lot2.realizedProceeds.toNumber()).toBeCloseTo(109900, 9);
    expect(lot2.pnl!.toNumber()).toBeCloseTo(-10200, 9);
    expect(lot2.closedDate).toBe(d(5));
    expect(lot2.holdingDays).toBe(4);

    // آمار فروش‌ها: یک فروش سودده (t3) و یک فروش زیان‌ده (t4)
    expect(q.sellWins).toBe(1);
    expect(q.sellLosses).toBe(1);
    expect(q.sellWinRate!.toNumber()).toBeCloseTo(0.5, 12);
    const sell1 = q.sells.find((s) => s.txId === 't3')!;
    expect(sell1.realizedPnL.toNumber()).toBeCloseTo(34700, 9); // ۱۵۰ واحد: ۱۹۴,۸۵۰ − ۱۶۰,۱۵۰
    const sell2 = q.sells.find((s) => s.txId === 't4')!;
    expect(sell2.realizedPnL.toNumber()).toBeCloseTo(-15100, 9);
    expect(q.sellBreakeven).toBe(0);
    expect(q.avgWin!.toNumber()).toBeCloseTo(34700, 9);
    expect(q.avgLoss!.toNumber()).toBeCloseTo(15100, 9);
    expect(q.payoffRatio!.toNumber()).toBeCloseTo(34700 / 15100, 9);
    expect(q.profitFactor!.toNumber()).toBeCloseTo(34700 / 15100, 9);

    // آمار لات‌ها: ۱ برنده، ۱ بازنده → نرخ برد ۵۰٪
    expect(q.closedLots).toBe(2);
    expect(q.lotWins).toBe(1);
    expect(q.lotLosses).toBe(1);
    expect(q.lotWinRate!.toNumber()).toBeCloseTo(0.5, 12);
    expect(q.avgHoldingDays!.toNumber()).toBeCloseTo((3 + 4) / 2, 12);
    expect(q.medianHoldingDays!.toNumber()).toBeCloseTo(3.5, 12);
    expect(q.avgHoldingDaysWinners!.toNumber()).toBe(3);
    expect(q.avgHoldingDaysLosers!.toNumber()).toBe(4);
  });

  it('سهام جایزه و تجزیه تعداد لات را مقیاس می‌دهند و افزایش سرمایه بهای تمام‌شده را اضافه می‌کند', () => {
    // خرید ۱۰۰ @ ۱۰۰۰ (کارمزد ۰)
    // سهام جایزه ۵۰٪ → ۱۵۰ سهم
    // افزایش سرمایه ۱۰۰٪ با قیمت ۵۰۰ → ۱۵۰ سهم جدید با پرداخت ۷۵,۰۰۰ → ۳۰۰ سهم با بهای تمام‌شدهٔ ۱۷۵,۰۰۰
    // فروش ۳۰۰ @ ۷۰۰ − کارمزد ۰ = ۲۱۰,۰۰۰ → سود ۳۵,۰۰۰
    const dataset = ds({
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', d(0)), makeTx('t2', 'a1', 'sell', '300', '700', '0', d(5))],
      corporateActions: [
        makeCa('ca1', 'a1', 'bonus_shares', d(2), { ratio: '0.5' }),
        makeCa('ca2', 'a1', 'capital_increase', d(3), { ratio: '1', subscriptionPrice: '500' }),
      ],
    });
    const q = computeTradeQuality(input({ dataset }));
    const lot = q.lots[0];
    expect(lot.totalCost.toNumber()).toBe(175000);
    expect(lot.status).toBe('closed');
    expect(lot.realizedProceeds.toNumber()).toBe(210000);
    expect(lot.pnl!.toNumber()).toBe(35000);
    expect(lot.returnPct!.toNumber()).toBeCloseTo(35000 / 175000, 12);
    expect(lot.holdingDays).toBe(5);
  });

  it('تغییر نماد لات باز را به نماد جدید منتقل می‌کند و سود نقدی بهای تمام‌شده را تغییر نمی‌دهد', () => {
    const dataset = ds({
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', d(0))],
      corporateActions: [
        makeCa('ca1', 'a1', 'cash_dividend', d(2), { dividendPerShare: '50' }),
        makeCa('ca2', 'a1', 'symbol_change', d(3), { newAssetId: 'a2', newSymbol: 'خودرو', newName: 'ایران خودرو' }),
      ],
    });
    const q = computeTradeQuality(input({ dataset }));
    const lot = q.lots[0];
    // لات به نماد جدید منتقل شده و ارزش روز با قیمت نماد جدید (۱۸۰۰) سنجیده می‌شود
    expect(lot.assetId).toBe('a2');
    expect(lot.symbol).toBe('خودرو');
    expect(lot.totalCost.toNumber()).toBe(100000);
    expect(lot.currentValue!.toNumber()).toBe(180000);
    expect(lot.status).toBe('open');
  });

  it('بدون شاخص: بازده شاخص و مازاد null است و نرخ برد بدون فروش null', () => {
    const dataset = ds({ transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', d(0))] });
    const q = computeTradeQuality(input({ dataset, benchmarkSeries: [] }));
    expect(q.hasBenchmarkData).toBe(false);
    expect(q.lots[0].benchmarkReturnPct).toBeNull();
    expect(q.lots[0].excessReturnPct).toBeNull();
    expect(q.sellWinRate).toBeNull();
    expect(q.lotWinRate).toBeNull();
    expect(q.weightedAvgLotReturn!.toNumber()).toBeCloseTo(0.3, 12);
  });

  it('لات بدون قیمت روز: مقدار null و در میانگین‌ها لحاظ نمی‌شود', () => {
    const dataset = ds({ transactions: [makeTx('t1', 'a2', 'buy', '10', '2000', '0', d(0))] });
    const q = computeTradeQuality(input({ dataset, priceLookup: buildPriceLookup([]) }));
    expect(q.lots[0].currentValue).toBeNull();
    expect(q.lots[0].pnl).toBeNull();
    expect(q.lots[0].returnPct).toBeNull();
    expect(q.weightedAvgLotReturn).toBeNull();
    expect(q.lots[0].status).toBe('open');
  });

  it('فروش بدون موجودی نادیده گرفته می‌شود و خطای موتور نیست', () => {
    const dataset = ds({ transactions: [makeTx('t1', 'a1', 'sell', '10', '1000', '0', d(0))] });
    const q = computeTradeQuality(input({ dataset }));
    expect(q.totalBuys).toBe(0);
    expect(q.totalSells).toBe(0);
  });
});

describe('کیفیت معاملات — ابزارهای شاخص', () => {
  it('valueAtOrBefore و indexReturnBetween', () => {
    const series = idx(['1000', '1050', '1100']);
    expect(valueAtOrBefore(series, d(1))!.toNumber()).toBe(1050);
    expect(valueAtOrBefore(series, '2025-12-31')).toBeNull();
    // تاریخ بین دو نقطه: آخرین مقدار قبلی
    expect(valueAtOrBefore(series, '2026-01-03T12:00')!.toNumber()).toBe(1050);
    expect(indexReturnBetween(series, d(0), d(2))!.toNumber()).toBeCloseTo(0.1, 12);
    expect(indexReturnBetween(series, d(2), d(0))).toBeNull();
  });
});
