import { describe, expect, it } from 'vitest';
import { Dec, decToString } from '@/core/decimal';
import { addDaysISO } from '@/core/calendar';
import {
  MIN_BETA_OBSERVATIONS,
  MIN_VOLATILITY_OBSERVATIONS,
  alignReturnsByDate,
  annualizedDownsideVolatility,
  annualizedVolatility,
  buildAdjustedPriceSeriesMap,
  classifyAssetClass,
  computeConcentration,
  computeDrawdown,
  computePortfolioRisk,
  concentrationLevel,
  indexDailyReturns,
  isCommodityFundAsset,
  pearsonCorrelation,
  priceDailyReturns,
  sampleBeta,
  sampleCovariance,
  sampleStdDev,
  sampleVariance,
  snapshotDailyReturns,
  betaLevel,
} from '@/core/financial/risk';
import { valuePortfolio, buildPriceLookup } from '@/core/financial/valuation';
import { replayLedger } from '@/core/financial/ledger';
import type { DailyPortfolioHistory, IndexData, LedgerDataset, MarketData } from '@/core/types';
import { PID, makeAsset, makeCash, makeIndex, makePrice, makeSnapshot, makeTx } from '../helpers';

function num(v: Dec | string): number {
  return Number(v.toString());
}

function snap(date: string, twr: string | null, extra: Partial<DailyPortfolioHistory> = {}): DailyPortfolioHistory {
  return makeSnapshot({ date, totalPortfolioValue: '1000000', twr, isPartial: false, ...extra });
}

/** تاریخ ISO با فاصلهٔ n روز از ۲۰۲۶-۰۱-۰۱ */
function day(n: number): string {
  return addDaysISO('2026-01-01', n);
}

describe('ریسک — آمار پایه', () => {
  it('میانگین، واریانس نمونه‌ای و انحراف معیار', () => {
    const xs = [Dec(2), Dec(4), Dec(4), Dec(4), Dec(5), Dec(5), Dec(7), Dec(9)];
    // میانگین = 5؛ واریانس جمعی = 4؛ واریانس نمونه‌ای = 32/7
    expect(sampleVariance(xs)!.toNumber()).toBeCloseTo(32 / 7, 12);
    expect(sampleStdDev(xs)!.toNumber()).toBeCloseTo(Math.sqrt(32 / 7), 12);
  });

  it('کوواریانس و همبستگی و بتا', () => {
    const market = [Dec('0.01'), Dec('-0.02'), Dec('0.015'), Dec('0.005'), Dec('-0.01')];
    // دارایی با بتای ۲: بازده = ۲ × بازده بازار
    const asset = market.map((m) => m.times(2));
    expect(sampleCovariance(asset, market)!.toNumber()).toBeCloseTo(2 * sampleVariance(market)!.toNumber(), 12);
    expect(sampleBeta(asset, market)!.toNumber()).toBeCloseTo(2, 12);
    expect(pearsonCorrelation(asset, market)!.toNumber()).toBeCloseTo(1, 12);
    // سری با واریانس صفر → null (نه تقسیم بر صفر)
    expect(pearsonCorrelation([Dec(1), Dec(1), Dec(1)], [Dec(1), Dec(2), Dec(3)])).toBeNull();
    expect(sampleBeta([Dec(1), Dec(2), Dec(3)], [Dec(1), Dec(1), Dec(1)])).toBeNull();
  });

  it('بتای منفی وقتی دارایی خلاف بازار حرکت می‌کند', () => {
    const market = [Dec('0.01'), Dec('-0.02'), Dec('0.015'), Dec('0.005')];
    const inverse = market.map((m) => m.negated());
    expect(sampleBeta(inverse, market)!.toNumber()).toBeCloseTo(-1, 12);
    expect(pearsonCorrelation(inverse, market)!.toNumber()).toBeCloseTo(-1, 12);
  });

  it('نوسان سالانه‌شده فقط با حجم نمونهٔ کافی محاسبه می‌شود (وگرنه null)', () => {
    const few = Array.from({ length: MIN_VOLATILITY_OBSERVATIONS - 1 }, () => Dec('0.01'));
    expect(annualizedVolatility(few)).toBeNull();
    const enough = Array.from({ length: MIN_VOLATILITY_OBSERVATIONS }, (_, i) => (i % 2 === 0 ? Dec('0.01') : Dec('-0.01')));
    const vol = annualizedVolatility(enough)!;
    const sd = sampleStdDev(enough)!;
    expect(vol.toNumber()).toBeCloseTo(sd.toNumber() * Math.sqrt(252), 10);
    expect(num(vol)).toBeGreaterThan(0.15);
  });

  it('نوسان پایین‌سوی سالانه‌شده فقط از بازده‌های منفی', () => {
    const returns = Array.from({ length: MIN_VOLATILITY_OBSERVATIONS }, (_, i) => (i % 2 === 0 ? Dec('0.01') : Dec('-0.02')));
    const down = annualizedDownsideVolatility(returns)!;
    // همهٔ منفی‌ها −۰٫۰۲ هستند → انحراف = ۰٫۰۲ × √۲۵۲
    expect(down.toNumber()).toBeCloseTo(0.02 * Math.sqrt(252), 10);
    // سری بدون بازده منفی → null
    expect(annualizedDownsideVolatility(Array.from({ length: 70 }, () => Dec('0.01')))).toBeNull();
    expect(annualizedDownsideVolatility(returns.slice(0, 10))).toBeNull();
  });
});

describe('ریسک — تمرکز و توزیع دارایی‌ها', () => {
  const A1 = makeAsset({ id: 'a1', symbol: 'فولاد', name: 'فولاد مبارکه', sector: 'فلزات اساسی', instrumentId: '1' });
  const A2 = makeAsset({ id: 'a2', symbol: 'وبملت', name: 'بانک ملت', sector: 'بانک‌ها', instrumentId: '2' });
  const A3 = makeAsset({ id: 'a3', symbol: 'وبصادر', name: 'بانک صادرات', sector: 'بانک‌ها', instrumentId: '3' });
  const A4 = makeAsset({ id: 'a4', symbol: 'عيار', name: 'صندوق طلای عیار', assetType: 'fund', market: 'صندوق های کالایی', sector: null, instrumentId: '4' });

  function makeValuation(transactions: ReturnType<typeof makeTx>[], prices: MarketData[], cash: string) {
    const dataset: LedgerDataset = {
      transactions,
      cashTransactions: [makeCash('c1', 'deposit', cash, '2026-01-01')],
      corporateActions: [],
    };
    const state = replayLedger(dataset);
    const assetsById = new Map([A1, A2, A3, A4].map((a) => [a.id, a]));
    const valuation = valuePortfolio(state, assetsById, buildPriceLookup(prices), { asOfDate: '2026-01-10', live: true });
    return { valuation, assetsById };
  }

  it('سهم هر دارایی، HHI، معادل تعداد مؤثر و وزن ۳ دارایی بزرگ', () => {
    // چهار دارایی با ارزش‌های ۲۵۰، ۲۵۰، ۲۵۰، ۲۵۰ میلیون و نقد ۰
    const txs = [
      makeTx('t1', 'a1', 'buy', '100', '1000000', '0', '2026-01-02'),
      makeTx('t2', 'a2', 'buy', '100', '1000000', '0', '2026-01-02'),
      makeTx('t3', 'a3', 'buy', '100', '1000000', '0', '2026-01-02'),
      makeTx('t4', 'a4', 'buy', '100', '1000000', '0', '2026-01-02'),
    ];
    const prices = [
      makePrice('a1', '2026-01-03', '2500000'),
      makePrice('a2', '2026-01-03', '2500000'),
      makePrice('a3', '2026-01-03', '2500000'),
      makePrice('a4', '2026-01-03', '2500000'),
    ];
    const { valuation, assetsById } = makeValuation(txs, prices, '400000000');
    const c = computeConcentration(valuation, assetsById);
    expect(c.holdings).toHaveLength(4);
    for (const h of c.holdings) expect(h.weight.toNumber()).toBeCloseTo(0.25, 12);
    expect(c.hhi!.toNumber()).toBeCloseTo(0.25, 12); // ۴ × (۰٫۲۵)²
    expect(c.effectiveHoldings!.toNumber()).toBeCloseTo(4, 12);
    expect(c.top3Weight!.toNumber()).toBeCloseTo(0.75, 12);
    expect(c.largestWeight!.toNumber()).toBeCloseTo(0.25, 12);
    expect(c.cashWeight.toNumber()).toBeCloseTo(0, 12);
    // صندوق کالایی از روی نام/بازار تشخیص داده می‌شود
    expect(c.holdings.find((h) => h.key === 'a4')!.assetClass).toBe('commodity_fund');
    expect(c.assetClassBreakdown.map((b) => b.assetClass)).toEqual(['stock', 'commodity_fund']);
    // تمرکز صنعت: بانک‌ها ۵۰٪، فلزات ۲۵٪، بدون صنعت ۲۵٪
    expect(c.sectorBreakdown[0].sector).toBe('بانک‌ها');
    expect(c.sectorBreakdown[0].weight.toNumber()).toBeCloseTo(0.5, 12);
    expect(c.sectorBreakdown.find((s) => s.sector === 'بدون صنعت ثبت‌شده')!.weight.toNumber()).toBeCloseTo(0.25, 12);
    expect(c.sectorBreakdown.reduce((acc, s) => acc + s.weight.toNumber(), 0)).toBeCloseTo(1, 12);
    expect(c.assetsWithoutSector).toBe(1);
  });

  it('پرتفوی متمرکز: یک دارایی ۸۰٪ و دو دارایی ۱۰٪ → HHI بالا و معادل مؤثر کمتر از ۲', () => {
    const txs = [
      makeTx('t1', 'a1', 'buy', '100', '1000000', '0', '2026-01-02'),
      makeTx('t2', 'a2', 'buy', '100', '1000000', '0', '2026-01-02'),
      makeTx('t3', 'a3', 'buy', '100', '1000000', '0', '2026-01-02'),
    ];
    const prices = [
      makePrice('a1', '2026-01-03', '8000000'),
      makePrice('a2', '2026-01-03', '1000000'),
      makePrice('a3', '2026-01-03', '1000000'),
    ];
    const { valuation, assetsById } = makeValuation(txs, prices, '300000000');
    const c = computeConcentration(valuation, assetsById);
    expect(c.largestWeight!.toNumber()).toBeCloseTo(0.8, 12);
    expect(c.hhi!.toNumber()).toBeCloseTo(0.64 + 0.01 + 0.01, 12);
    expect(c.effectiveHoldings!.toNumber()).toBeCloseTo(1 / 0.66, 12);
    expect(concentrationLevel(c.hhi).tone).toBe('loss');
  });

  it('کمتر از ۳ دارایی: HHI ساخته نمی‌شود و سهم نقد جدا گزارش می‌شود', () => {
    const txs = [makeTx('t1', 'a1', 'buy', '100', '1000000', '0', '2026-01-02')];
    const prices = [makePrice('a1', '2026-01-03', '1000000')];
    // نقد = ۱۰۰ میلیون − ۱۰۰ میلیون = ۰ → با واریز بیشتر نقد مثبت می‌شود
    const { valuation, assetsById } = makeValuation(txs, prices, '150000000');
    const c = computeConcentration(valuation, assetsById);
    expect(c.assetCount).toBe(1);
    expect(c.hhi).toBeNull();
    expect(c.effectiveHoldings).toBeNull();
    // سرمایهٔ اولیه ۱۵۰ میلیون، خرید ۱۰۰ میلیون → دارایی ۱۰۰ میلیون و نقد ۵۰ میلیون → سهم نقد یک‌سوم
    expect(c.cashWeight.toNumber()).toBeCloseTo(1 / 3, 12);
    expect(concentrationLevel(null).tone).toBe('neutral');
    expect(c.assetClassBreakdown.map((b) => b.assetClass)).toEqual(['stock', 'cash']);
  });

  it('تشخیص صندوق کالایی و کلاس‌های دارایی', () => {
    expect(isCommodityFundAsset(A4)).toBe(true);
    expect(isCommodityFundAsset(makeAsset({ id: 'x', symbol: 'اهرم', name: 'صندوق سهامی اهرمی', assetType: 'fund', instrumentId: 'x' }))).toBe(false);
    expect(classifyAssetClass(A1, Dec(100))).toBe('stock');
    expect(classifyAssetClass(A3, Dec(100))).toBe('stock');
    expect(classifyAssetClass(undefined, Dec(100))).toBe('stock');
    expect(betaLevel(null).tone).toBe('neutral');
    expect(betaLevel(Dec('0.5')).tone).toBe('gain');
    expect(betaLevel(Dec('1.5')).tone).toBe('loss');
  });
});

describe('ریسک — افت سرمایه (Drawdown)', () => {
  it('حداکثر افت، سقف، کف و بازیابی را درست محاسبه می‌کند', () => {
    // مسیر TWR تجمعی: 0% → +10% → 0% → −10% → +10% → +20%
    // مقادیر ضریب (1 + TWR): 1 → 1.1 → 1.0 → 0.9 → 1.1 → 1.2
    const twrs = ['0', '0.1', '0', '-0.1', '0.1', '0.2'];
    const dates = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-08'];
    const snaps = dates.map((d, i) => snap(d, twrs[i]));
    const dd = computeDrawdown(snaps);
    // بیشترین افت از 1.1 به 0.9 = −18.18٪
    expect(dd.maxDrawdown!.toNumber()).toBeCloseTo(0.9 / 1.1 - 1, 10);
    expect(dd.peakDate).toBe('2026-01-02');
    expect(dd.troughDate).toBe('2026-01-04');
    expect(dd.recoveryDate).toBe('2026-01-05');
    expect(dd.declineDays).toBe(2);
    expect(dd.recoveryDays).toBe(1);
    expect(dd.isUnderwater).toBe(false);
    expect(dd.currentDrawdown!.toNumber()).toBeCloseTo(0, 12);
    expect(dd.points).toHaveLength(6);
    expect(dd.points[3].drawdown.toNumber()).toBeCloseTo(0.9 / 1.1 - 1, 10);
  });

  it('افت بازیابی‌نشده: recoveryDate خالی و isUnderwater درست است', () => {
    // 1 → 1.2 → 0.9 → 1.0 (زیر سقف 1.2)
    const snaps = ['0', '0.2', '-0.25', '0'].map((t, i) => snap(`2026-02-0${i + 1}`, t));
    const dd = computeDrawdown(snaps);
    expect(dd.peakDate).toBe('2026-02-02');
    expect(dd.troughDate).toBe('2026-02-03');
    expect(dd.recoveryDate).toBeNull();
    expect(dd.recoveryDays).toBeNull();
    expect(dd.isUnderwater).toBe(true);
    expect(dd.currentDrawdown!.toNumber()).toBeCloseTo(1.0 / 1.2 - 1, 10);
    expect(dd.maxDrawdown!.toNumber()).toBeCloseTo(0.75 / 1.2 - 1, 10);
  });

  it('بدون افت: maxDrawdown صفر است؛ بدون دادهٔ کافی: null', () => {
    const rising = ['0', '0.05', '0.1'].map((t, i) => snap(`2026-03-0${i + 1}`, t));
    const dd = computeDrawdown(rising);
    expect(decToString(dd.maxDrawdown!)).toBe('0');
    expect(dd.troughDate).toBeNull();
    expect(dd.isUnderwater).toBe(false);
    expect(computeDrawdown([]).maxDrawdown).toBeNull();
    expect(computeDrawdown([snap('2026-03-01', '0')]).maxDrawdown).toBeNull();
    // Snapshotهای ناقص (بدون قیمت کامل) یا بدون TWR معتبر نادیده گرفته می‌شوند
    const onlyPartial = computeDrawdown([snap('2026-03-01', '0', { isPartial: true }), snap('2026-03-02', '0', { isPartial: true })]);
    expect(onlyPartial.maxDrawdown).toBeNull();
  });
});

describe('ریسک — بازده‌های روزانه، بتا و همبستگی پرتفو', () => {
  it('snapshotDailyReturns فقط روزهای کامل با بازده معتبر را برمی‌دارد', () => {
    const snaps = [
      snap('2026-01-03', '0', { dailyReturn: '0' }),
      snap('2026-01-04', '0.05', { dailyReturn: '0.05' }),
      snap('2026-01-05', '0.05', { dailyReturn: null }),
      snap('2026-01-06', '0.05', { dailyReturn: '0', isPartial: true }),
    ];
    const r = snapshotDailyReturns(snaps);
    expect(r.map((x) => x.date)).toEqual(['2026-01-03', '2026-01-04']);
  });

  it('بازده روزانهٔ قیمت و شاخص و هم‌ترازی بر اساس تاریخ مشترک', () => {
    const prices = [
      { date: '2026-01-02', value: Dec(100) },
      { date: '2026-01-03', value: Dec(110) },
      { date: '2026-01-04', value: Dec(99) },
    ];
    const r = priceDailyReturns(prices);
    expect(r).toHaveLength(2);
    expect(r[0].ret.toNumber()).toBeCloseTo(0.1, 12);
    expect(r[1].ret.toNumber()).toBeCloseTo(-0.1, 12);

    const idxRows: IndexData[] = [
      makeIndex('I', 'شاخص کل', '2026-01-02', '1000'),
      makeIndex('I', 'شاخص کل', '2026-01-03', '1050'),
      makeIndex('I', 'شاخص کل', '2026-01-05', '1100'),
    ];
    const m = indexDailyReturns(idxRows);
    expect(m).toHaveLength(2);
    const aligned = alignReturnsByDate(r, m);
    expect(aligned.dates).toEqual(['2026-01-03']);
    expect(aligned.a[0].toNumber()).toBeCloseTo(0.1, 12);
    expect(aligned.b[0].toNumber()).toBeCloseTo(0.05, 12);
  });

  it('بتای پرتفو نسبت به شاخص: پرتفوی با نوسان دوبرابر بازار → بتای ۲ و R² برابر ۱', () => {
    const days = 40;
    const marketRets: number[] = [];
    const snaps: DailyPortfolioHistory[] = [];
    const idxRows: IndexData[] = [];
    let idxVal = 1000;
    let twr = 0;
    for (let i = 0; i < days; i++) {
      const m = i % 2 === 0 ? 0.01 : -0.008;
      marketRets.push(m);
      idxVal *= 1 + m;
      idxRows.push(makeIndex('I', 'شاخص کل', day(i), String(idxVal)));
      if (i === 0) {
        snaps.push(snap(day(i), '0', { dailyReturn: '0' }));
      } else {
        const r = 2 * m;
        twr = (1 + twr) * (1 + r) - 1;
        snaps.push(snap(day(i), String(twr), { dailyReturn: String(r) }));
      }
    }
    const risk = computePortfolioRisk(
      { snapshots: snaps, marketRows: idxRows, adjustedPricesByAsset: {}, weights: [] },
      { marketName: 'شاخص کل' },
    );
    expect(risk.marketObservations).toBe(days - 1);
    expect(risk.hasEnoughMarketData).toBe(true);
    expect(risk.beta!.toNumber()).toBeCloseTo(2, 9);
    expect(risk.correlation!.toNumber()).toBeCloseTo(1, 9);
    expect(risk.rSquared!.toNumber()).toBeCloseTo(1, 9);
    // بازده بازار در روزهای مشترک (روز ۱ تا ۳۹): ۱۹ جفت (+۱٪ و −۰٫۸٪) و یک −۰٫۸٪ اضافه
    let expectedMarketFactor = 1;
    for (let i = 1; i < days; i++) expectedMarketFactor *= 1 + (i % 2 === 0 ? 0.01 : -0.008);
    const expectedMarket = expectedMarketFactor - 1;
    expect(risk.periodReturnMarket!.toNumber()).toBeCloseTo(expectedMarket, 9);
    // آلفای ساده = بازده پرتفو − بتا × بازده بازار
    expect(risk.alphaVsMarket!.toNumber()).toBeCloseTo(risk.periodReturn!.toNumber() - 2 * expectedMarket, 9);
    void marketRets;
  });

  it('دادهٔ کم برای بتا/نوسان: بتا و نوسان null برمی‌گردند نه عدد ساختگی', () => {
    const snaps = Array.from({ length: 10 }, (_, i) => snap(day(i), String(i * 0.01), { dailyReturn: '0.01' }));
    const idxRows = Array.from({ length: 10 }, (_, i) => makeIndex('I', 'شاخص کل', day(i), String(1000 + i * 5)));
    const risk = computePortfolioRisk({ snapshots: snaps, marketRows: idxRows, adjustedPricesByAsset: {}, weights: [] });
    expect(risk.marketObservations).toBeLessThan(MIN_BETA_OBSERVATIONS);
    expect(risk.hasEnoughMarketData).toBe(false);
    expect(risk.beta).toBeNull();
    expect(risk.correlation).toBeNull();
    expect(risk.alphaVsMarket).toBeNull();
    expect(risk.hasEnoughVolatilityData).toBe(false);
    expect(risk.annualizedVolatility).toBeNull();
    expect(risk.downsideVolatility).toBeNull();
    // اما میانگین بازده و تعداد نمونه گزارش می‌شود
    expect(risk.returnObservations).toBe(10);
    expect(risk.meanDailyReturn!.toNumber()).toBeCloseTo(0.01, 12);
    expect(risk.periodReturn!.toNumber()).toBeCloseTo(Math.pow(1.01, 10) - 1, 9);
  });

  it('ریسک هر دارایی: بتا و نوسان از قیمت تعدیل‌شده و وزن دارایی', () => {
    const days = 70;
    const prices: Array<{ date: string; value: Dec }> = [];
    const idxRows: IndexData[] = [];
    let p = 1000;
    let idxVal = 1000;
    prices.push({ date: day(0), value: Dec(p) });
    idxRows.push(makeIndex('I', 'شاخص کل', day(0), String(idxVal)));
    for (let i = 1; i < days; i++) {
      const m = i % 2 === 0 ? 0.02 : -0.01;
      idxVal *= 1 + m;
      p *= 1 + 1.5 * m;
      idxRows.push(makeIndex('I', 'شاخص کل', day(i), String(idxVal)));
      prices.push({ date: day(i), value: Dec(p) });
    }
    const risk = computePortfolioRisk({
      snapshots: [],
      marketRows: idxRows,
      adjustedPricesByAsset: { a1: prices },
      weights: [{ assetId: 'a1', symbol: 'فولاد', weight: Dec('0.7') }],
    });
    expect(risk.assets).toHaveLength(1);
    const row = risk.assets[0];
    expect(row.hasEnoughData).toBe(true);
    expect(row.observations).toBe(days - 1);
    expect(row.beta!.toNumber()).toBeCloseTo(1.5, 9);
    expect(row.correlation!.toNumber()).toBeCloseTo(1, 9);
    expect(row.volatility).not.toBeNull();
    expect(row.weight.toNumber()).toBeCloseTo(0.7, 12);
  });

  it('buildAdjustedPriceSeriesMap سری تعدیل‌شده را در بازه می‌سازد و رویداد شرکتی را اعمال می‌کند', () => {
    const rows: MarketData[] = [
      makePrice('a1', '2026-01-01', '1000'),
      makePrice('a1', '2026-01-02', '1100'),
      makePrice('a1', '2026-01-03', '500'), // پس از تجزیه ۲ به ۱
    ];
    const adjs = [{ id: 'a1:2026-01-02', assetId: 'a1', date: '2026-01-02', adjustedClosing: '550', rawClosing: '1100', updatedAt: '2026-01-03T00:00:00.000Z' }];
    const map = buildAdjustedPriceSeriesMap([{ id: 'a1' }, { id: 'a2' }], { a1: rows }, { a1: adjs }, '2026-01-01', '2026-01-03');
    expect(map.a1).toHaveLength(3);
    // قیمت‌های قبل از تجزیه با ضریب ۰٫۵ تعدیل شده‌اند: 500, 550, 500 → بازده روز اول صفر (نه −۵۰٪ ساختگی)
    expect(map.a1[0].value.toNumber()).toBe(500);
    expect(map.a1[1].value.toNumber()).toBe(550);
    expect(map.a1[2].value.toNumber()).toBe(500);
    expect(map.a2).toBeUndefined();
    // فیلتر بازه: فقط یک نقطه در بازه → برای محاسبهٔ بازده کافی نیست و حذف می‌شود
    const onlyRange = buildAdjustedPriceSeriesMap([{ id: 'a1' }], { a1: rows }, { a1: adjs }, '2026-01-02', '2026-01-02');
    expect(onlyRange.a1).toBeUndefined();
  });

  it('PID و replayLedger برای ساخت ارزش‌گذاری واقعی در تست‌ها استفاده می‌شوند', () => {
    expect(PID).toBe('p1');
  });
});
