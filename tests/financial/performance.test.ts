import { describe, expect, it } from 'vitest';
import { Dec, ZERO } from '@/core/decimal';
import { buildXirrFlows, solveXirr } from '@/core/financial/xirr';
import { computeTwrSeries, twrOverRange, annualizeRatio, indexFromFactor } from '@/core/financial/twr';
import {
  adjustedCloseSeries,
  indexValueSeries,
  normalizeSeriesInRange,
  portfolioIndexSeries,
} from '@/core/financial/performance';
import { buildSnapshots, snapshotsEqual } from '@/core/financial/snapshot';
import { replayLedger } from '@/core/financial/ledger';
import { buildPriceLookup, valuePortfolio } from '@/core/financial/valuation';
import type { LedgerDataset, MarketData } from '@/core/types';
import { PID, makeAdj, makeAsset, makeCash, makeIndex, makePrice, makeSnapshot, makeTx } from '../helpers';

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('۱۰) TWR — بازده وزنی زمانی', () => {
  it('جریان ورود/خروج سرمایه بازده محسوب نمی‌شود', () => {
    const series = computeTwrSeries([
      { date: '2026-01-03', value: Dec(1000000), netFlow: Dec(1000000) },
      { date: '2026-01-04', value: Dec(1100000), netFlow: Dec(0) },
      { date: '2026-01-05', value: Dec(1650000), netFlow: Dec(500000) },
    ]);
    expect(series[0].twr?.toString()).toBe('0');
    // روز دوم: 1,100,000 / 1,000,000 = 1.1
    expect(series[1].twr?.toNumber()).toBeCloseTo(0.1, 12);
    // روز سوم (واریز در ابتدای روز): 1,650,000 / (1,100,000 + 500,000) − 1 = 3.125%
    expect(series[2].dailyReturn?.toNumber()).toBeCloseTo(0.03125, 12);
    expect(series[2].twr?.toNumber()).toBeCloseTo(1.1 * 1.03125 - 1, 12);
  });

  it('برداشت وجه به‌عنوان بازده منفی ثبت نمی‌شود', () => {
    const series = computeTwrSeries([
      { date: '2026-01-03', value: Dec(1000000), netFlow: Dec(1000000) },
      { date: '2026-01-04', value: Dec(600000), netFlow: Dec(-400000) }, // برداشت ۴۰۰ هزار در ابتدای روز، بازده صفر
      { date: '2026-01-05', value: Dec(660000), netFlow: Dec(0) },
    ]);
    expect(series[1].dailyReturn?.toString()).toBe('0');
    expect(series[2].twr?.toNumber()).toBeCloseTo(0.1, 12);
  });

  it('روز بدون تغییر ارزش و بدون جریان، بازده صفر دارد', () => {
    const series = computeTwrSeries([
      { date: '2026-01-03', value: Dec(1000), netFlow: Dec(1000) },
      { date: '2026-01-04', value: Dec(1000), netFlow: Dec(0) },
    ]);
    expect(series[1].dailyReturn?.toString()).toBe('0');
  });

  it('در صورت نقص داده (ارزش بدون ورود سرمایه)، بازده null است نه عدد اشتباه', () => {
    const series = computeTwrSeries([
      { date: '2026-01-03', value: Dec(1000000), netFlow: Dec(0) }, // سرمایه‌ای ثبت نشده
      { date: '2026-01-04', value: Dec(1100000), netFlow: Dec(0) },
    ]);
    expect(series[0].twr).toBeNull();
    expect(series[0].dailyReturn).toBeNull();
    expect(series[1].twr).toBeNull();
  });

  it('twrOverRange و سالانه‌سازی', () => {
    const series = computeTwrSeries([
      { date: '2026-01-03', value: Dec(1000), netFlow: Dec(1000) },
      { date: '2026-01-04', value: Dec(1100), netFlow: Dec(0) }, // +10%
      { date: '2026-01-06', value: Dec(1210), netFlow: Dec(0) }, // +10%
    ]);
    const all = twrOverRange(series, null, '2026-01-06');
    expect(all.twr?.toNumber()).toBeCloseTo(0.21, 12);
    const last = twrOverRange(series, '2026-01-04', '2026-01-06');
    expect(last.twr?.toNumber()).toBeCloseTo(0.1, 12);
    expect(last.days).toBe(2);
    const ann = annualizeRatio(Dec('0.21'), 3)!.toNumber();
    expect(ann / (Math.pow(1.21, 365 / 3) - 1)).toBeCloseTo(1, 9);
    expect(indexFromFactor(Dec('1.21'))?.toString()).toBe('121');
  });
});

describe('۱۱) XIRR — بازده وزنی پول', () => {
  it('جریان سادهٔ یک‌ساله: ۱۰۰۰ ورودی و ۱۱۰۰ خروجی → ۱۰٪', () => {
    const res = solveXirr([
      { date: '2025-01-01', amount: Dec(-1000) },
      { date: '2026-01-01', amount: Dec(1100) },
    ]);
    expect(res.status).toBe('ok');
    expect(res.rate?.toNumber()).toBeCloseTo(0.1, 10);
  });

  it('جریان‌های چندگانه: NPV در نرخ یافته‌شده صفر است', () => {
    const flows = [
      { date: '2025-01-01', amount: Dec(-1000) },
      { date: '2025-07-02', amount: Dec(500) },
      { date: '2026-01-01', amount: Dec(600) },
    ];
    const res = solveXirr(flows);
    expect(res.status).toBe('ok');
    const r = res.rate!;
    let npv = ZERO;
    for (const f of flows) {
      const days = (Date.UTC(...(f.date.split('-').map(Number) as [number, number, number])) - Date.UTC(2025, 0, 1)) / 86400000;
      const d = Dec(Math.round(days)).div(365);
      npv = npv.plus(Dec(f.amount).div(Dec(1).plus(r).pow(d)));
    }
    expect(npv.abs().toNumber()).toBeLessThan(1e-6);
    // با ورودی ۱۰۰۰ و خروجی ۵۰۰+۶۰۰ در سال، نرخ باید بیش از ۱۰٪ باشد
    expect(r.toNumber()).toBeGreaterThan(0.1);
  });

  it('مثال مستند Excel: XIRR پنج جریان نقدی ≈ ۰٫۳۷۳۳۶۲۵۳۵', () => {
    // مثال مستند Excel (XIRR): -10000 در 2008-01-01، +2750 در 2008-03-01، +4250 در 2008-10-30،
    // +3250 در 2009-02-15 و +2750 در 2009-04-01 → نتیجهٔ مستند ۰٫۳۷۳۳۶۲۵۳۵
    const flows = [
      { date: '2008-01-01', amount: Dec(-10000) },
      { date: '2008-03-01', amount: Dec(2750) },
      { date: '2008-10-30', amount: Dec(4250) },
      { date: '2009-02-15', amount: Dec(3250) },
      { date: '2009-04-01', amount: Dec(2750) },
    ];
    const res = solveXirr(flows);
    expect(res.status).toBe('ok');
    expect(res.rate!.toNumber()).toBeCloseTo(0.373362535, 6);
  });

  it('XIRR منفی (ضرر) نیز حل می‌شود', () => {
    const res = solveXirr([
      { date: '2025-01-01', amount: Dec(-1000) },
      { date: '2026-01-01', amount: Dec(800) },
    ]);
    expect(res.status).toBe('ok');
    expect(res.rate!.toNumber()).toBeCloseTo(-0.2, 9);
  });

  it('داده‌های ناکافی یا نامعتبر → وضعیت مشخص به‌جای عدد اشتباه', () => {
    expect(solveXirr([]).status).toBe('insufficient_data');
    expect(solveXirr([{ date: '2025-01-01', amount: Dec(-1000) }]).status).toBe('insufficient_data');
    expect(
      solveXirr([
        { date: '2025-01-01', amount: Dec(-1000) },
        { date: '2025-01-01', amount: Dec(1100) },
      ]).status,
    ).toBe('insufficient_data');
    expect(
      solveXirr([
        { date: '2025-01-01', amount: Dec(-1000) },
        { date: '2026-01-01', amount: Dec(-200) },
      ]).status,
    ).toBe('no_sign_change');
    const zero = solveXirr([
      { date: '2025-01-01', amount: Dec(0) },
      { date: '2026-01-01', amount: Dec(0) },
    ]);
    expect(zero.status).toBe('insufficient_data');
    expect(zero.rate).toBeNull();
  });

  it('buildXirrFlows: واریز = جریان منفی سرمایه‌گذار، برداشت = جریان مثبت، ارزش نهایی = مثبت', () => {
    const flows = buildXirrFlows(
      [
        { date: '2025-01-01', amount: '1000000' },
        { date: '2025-06-01', amount: '-200000' },
      ],
      { date: '2026-01-01', value: '1000000' },
    );
    expect(flows).toEqual([
      { date: '2025-01-01', amount: Dec(-1000000) },
      { date: '2025-06-01', amount: Dec(200000) },
      { date: '2026-01-01', amount: Dec(1000000) },
    ]);
    // پرتفوی بدون واریز و برداشت → داده ناکافی
    const noFlows = solveXirr(buildXirrFlows([], { date: '2026-01-01', value: '1000000' }));
    expect(noFlows.status).toBe('insufficient_data');
  });
});

describe('مقایسهٔ عملکرد با مبنای یکسان ۱۰۰', () => {
  it('نرمال‌سازی شاخص با لنگر در ابتدای بازه', () => {
    const pts = [
      { date: '2026-01-01', value: Dec(1000) },
      { date: '2026-01-10', value: Dec(1050) },
      { date: '2026-01-20', value: Dec(1200) },
      { date: '2026-02-01', value: Dec(1300) },
    ];
    const out = normalizeSeriesInRange(pts, '2026-01-15', '2026-02-01');
    expect(out).toHaveLength(3);
    expect(out[0].date).toBe('2026-01-15');
    expect(out[0].value.toString()).toBe('100');
    // مرجع: 1050 (آخرین قیمت تا ۱۵ ژانویه)
    expect(out[1].value.toNumber()).toBeCloseTo((1200 / 1050) * 100, 10);
    expect(out[2].value.toNumber()).toBeCloseTo((1300 / 1050) * 100, 10);
    // اگر داده‌ای تا تاریخ لنگر نباشد، سری خالی است (نه مقدار ساختگی)
    expect(normalizeSeriesInRange(pts, '2025-12-01', '2026-02-01')).toEqual([]);
  });

  it('شاخص TWR پرتفوی: واریز و برداشت وجه سری را تغییر نمی‌دهد', () => {
    const snapshots = [
      makeSnapshot({ date: '2026-01-03', totalPortfolioValue: '100', netFlow: '100' }),
      makeSnapshot({ date: '2026-01-04', totalPortfolioValue: '110', netFlow: '0' }),
      makeSnapshot({ date: '2026-01-05', totalPortfolioValue: '660', netFlow: '500' }),
      makeSnapshot({ date: '2026-01-06', totalPortfolioValue: '660', netFlow: '-60' }), // برداشت ۶۰ در ابتدای روز، بازده صفر
    ];
    const idx = portfolioIndexSeries(snapshots, null, '2026-01-06');
    expect(idx[0].value.toString()).toBe('100');
    expect(idx[1].value.toNumber()).toBeCloseTo(110, 10);
    // روز سوم: واریز ۵۰۰ در ابتدای روز → 660 / (110 + 500) = 1.081967 → شاخص 110 × 1.081967 = 119.01639
    expect(idx[2].value.toNumber()).toBeCloseTo(110 * (660 / 610), 10);
    // روز چهارم: برداشت ۶۰ در ابتدای روز → 660 / (660 − 60) = 1.1 → بازده +۱۰٪ (برداشت بازده نیست)
    expect(idx[3].value.toNumber()).toBeCloseTo(110 * (660 / 610) * 1.1, 10);

    // بازهٔ ۱ روز آخر با لنگر ۲۰۲۶-۰۱-۰۵
    const ranged = portfolioIndexSeries(snapshots, '2026-01-05', '2026-01-06');
    expect(ranged[0]).toMatchObject({ date: '2026-01-05' });
    expect(ranged[0].value.toString()).toBe('100');
    expect(ranged[1].value.toNumber()).toBeCloseTo(110, 10);
  });

  it('سری نماد مقایسه با تعدیل قیمت رویدادهای شرکتی', () => {
    const raw: MarketData[] = [
      makePrice('x', '2026-07-30', '2604'),
      makePrice('x', '2026-08-02', '2604'),
      makePrice('x', '2026-08-03', '2604'), // آخرین روز قبل از اعمال تعدیل
      makePrice('x', '2026-08-05', '2549'), // روز بعد از تعدیل (خام)
      makePrice('x', '2026-08-06', '2600'),
    ];
    const adjusted = adjustedCloseSeries(raw, [makeAdj('x', '2026-08-03', '2549', '2604')]);
    const map = new Map(adjusted.map((p) => [p.date, p.value.toNumber()]));
    expect(map.get('2026-07-30')).toBeCloseTo(2549, 6);
    expect(map.get('2026-08-03')).toBeCloseTo(2549, 6);
    expect(map.get('2026-08-05')).toBeCloseTo(2549, 6);
    expect(map.get('2026-08-06')).toBeCloseTo(2600, 6);
    // بدون تعدیل، بازده روز ۳→۵ افت مصنوعی ۲٪ نشان می‌داد
    const norm = normalizeSeriesInRange(adjusted, '2026-08-02', '2026-08-06');
    expect(norm[norm.length - 1].value.toNumber()).toBeCloseTo((2600 / 2549) * 100, 8);
  });

  it('indexValueSeries داده‌های شاخص را مرتب و آماده می‌کند', () => {
    const rows = [makeIndex('i', 'شاخص کل', '2026-01-03', '200'), makeIndex('i', 'شاخص کل', '2026-01-02', '100')];
    const s = indexValueSeries(rows);
    expect(s.map((p) => p.date)).toEqual(['2026-01-02', '2026-01-03']);
    expect(s[1].value.toString()).toBe('200');
  });
});

describe('تاریخچهٔ روزانه (Snapshot) — ساخت، تعطیلات و بازمحاسبه پس از تغییر', () => {
  const A1 = makeAsset({ id: 'a1', symbol: 'فولاد' });
  const tradingDates = ['2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06'];
  // تقویم معاملاتی داده‌شده ۵ روز است؛ ۷ ژانویه (روز تعطیل) در تقویم نیست و قیمت آن نیز نباید Snapshot بسازد.
  const baseDataset: LedgerDataset = {
    cashTransactions: [
      makeCash('c1', 'deposit', '100000', '2026-01-02'),
      makeCash('c2', 'deposit', '50000', '2026-01-06'),
    ],
    transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-01-03')],
    corporateActions: [],
  };
  const prices: MarketData[] = [
    makePrice('a1', '2026-01-03', '1000'),
    makePrice('a1', '2026-01-04', '1100'),
    makePrice('a1', '2026-01-06', '1200'),
    makePrice('a1', '2026-01-07', '1300'),
  ];

  it('برای هر روز معاملاتی یک Snapshot و برای روز تعطیل هیچ Snapshot تکراری/مصنوعی ساخته نمی‌شود', () => {
    const res = buildSnapshots({
      portfolioId: PID,
      dataset: baseDataset,
      assets: [A1],
      marketData: prices,
      tradingDates,
      today: '2026-01-10',
      now: '2026-01-10T00:00:00.000Z',
    });
    // ۷ ژانویه در تقویم معاملاتی نیست → فقط ۵ Snapshot برای ۵ روز معاملاتی ساخته می‌شود
    expect(res.snapshots.map((s) => s.date)).toEqual(tradingDates);
    const byDate = new Map(res.snapshots.map((s) => [s.date, s]));

    // روز اول (۲ ژانویه): فقط واریز ۱۰۰,۰۰۰ وجه
    const d0 = byDate.get('2026-01-02')!;
    expect(d0.totalPortfolioValue).toBe('100000');
    expect(d0.positions).toHaveLength(0);
    expect(d0.netFlow).toBe('100000');
    expect(d0.twr).toBe('0');

    // روز دوم: خرید ۱۰ سهم @ ۱۰۰۰ → نقد ۹۰,۰۰۰ + ارزش ۱۰,۰۰۰ = ۱۰۰,۰۰۰
    const d1 = byDate.get('2026-01-03')!;
    expect(d1.totalAssetValue).toBe('10000');
    expect(d1.cashBalance).toBe('90000');
    expect(d1.totalPortfolioValue).toBe('100000');
    expect(d1.netFlow).toBe('0');
    expect(d1.twr).toBe('0');
    expect(d1.positions).toHaveLength(1);
    expect(d1.positions[0]).toMatchObject({ assetId: 'a1', symbol: 'فولاد', quantity: '10', price: '1000', priceDate: '2026-01-03', value: '10000' });

    // روز دوم: ارزش ۱۱,۰۰۰ + نقد ۹۰,۰۰۰ = ۱۰۱,۰۰۰ → بازده +۱٪
    const d2 = byDate.get('2026-01-04')!;
    expect(d2.totalPortfolioValue).toBe('101000');
    expect(Dec(d2.dailyReturn!).toNumber()).toBeCloseTo(0.01, 12);
    expect(Dec(d2.twr!).toNumber()).toBeCloseTo(0.01, 12);

    // روز سوم (۲۰۲۶-۰۱-۰۵): قیمت جدیدی ندارد → کرری‌فوروارد ۱۱۰۰؛ ارزش ۱۰۱,۰۰۰، جریان ۰ → بازده صفر
    const d3 = byDate.get('2026-01-05')!;
    expect(d3.totalPortfolioValue).toBe('101000');
    expect(d3.positions[0].priceDate).toBe('2026-01-04');
    expect(d3.twr).toBe('0.01');

    // روز چهارم: واریز ۵۰,۰۰۰ + رشد قیمت به ۱۲۰۰ (ارزش سهام ۱۲,۰۰۰)
    // r = V_t / (V_{t−1} + F) − 1 = (90,000 + 50,000 + 12,000) / (101,000 + 50,000) − 1 = 152,000/151,000 − 1
    const d4 = byDate.get('2026-01-06')!;
    expect(d4.totalPortfolioValue).toBe('152000');
    expect(d4.netFlow).toBe('50000');
    expect(d4.cashBalance).toBe('140000');
    expect(d4.unrealizedPnL).toBe('2000');
    expect(Dec(d4.dailyReturn!).toNumber()).toBeCloseTo(152000 / 151000 - 1, 12);
    const expectedTwr = 1.01 * (152000 / 151000) - 1;
    expect(Dec(d4.twr!).toNumber()).toBeCloseTo(expectedTwr, 12);
    expect(Dec(d4.totalPnL!).toNumber()).toBeCloseTo(152000 - 150000, 9);
  });

  it('تغییر معاملهٔ گذشته فقط تاریخ‌های متأثر را تغییر می‌دهد و Snapshotهای قبلی دست‌نخورده می‌مانند', () => {
    const first = buildSnapshots({
      portfolioId: PID,
      dataset: baseDataset,
      assets: [A1],
      marketData: prices,
      tradingDates,
      today: '2026-01-10',
      now: '2026-01-10T00:00:00.000Z',
    });
    // اصلاح قیمت خرید (با حفظ تاریخ ۲۰۲۶-۰۱-۰۳) از ۱۰۰۰ به ۱۲۰۰
    const editedTx = makeTx('t1', 'a1', 'buy', '10', '1200', '0', '2026-01-03', '2026-01-03T00:00:00.000Z');
    const second = buildSnapshots({
      portfolioId: PID,
      dataset: { ...baseDataset, transactions: [editedTx] },
      assets: [A1],
      marketData: prices,
      tradingDates,
      today: '2026-01-10',
      existing: first.snapshots,
      now: '2026-01-11T00:00:00.000Z',
    });
    const a = new Map(first.snapshots.map((s) => [s.date, s]));
    const b = new Map(second.snapshots.map((s) => [s.date, s]));
    // ۲ ژانویه قبل از تاریخ معاملهٔ اصلاح‌شده است → بدون تغییر و بازاستفاده از همان رکورد
    expect(a.get('2026-01-02')!.totalPortfolioValue).toBe('100000');
    expect(b.get('2026-01-02')!.totalPortfolioValue).toBe('100000');
    expect(a.get('2026-01-02')!.updatedAt).toBe(b.get('2026-01-02')!.updatedAt);
    // از ۳ ژانویه به بعد ارزش تغییر می‌کند: نقد ۱۰۰,۰۰۰ − ۱۲,۰۰۰ = ۸۸,۰۰۰ + ارزش ۱۰,۰۰۰ = ۹۸,۰۰۰ → بازده ۲٪−
    expect(snapshotsEqual(a.get('2026-01-03')!, b.get('2026-01-03')!)).toBe(false);
    expect(b.get('2026-01-03')!.totalPortfolioValue).toBe('98000');
    expect(b.get('2026-01-03')!.twr).toBe('-0.02');
    // ۴ ژانویه: نقد ۸۸,۰۰۰ + ارزش ۱۱,۰۰۰ = ۹۹,۰۰۰ → بازده روز ۱٫۰۲٪+ و TWR تجمعی ۱٪−
    expect(b.get('2026-01-04')!.totalPortfolioValue).toBe('99000');
    expect(b.get('2026-01-04')!.twr).toBe('-0.01');
    // createdAt رکوردهای قبلی حفظ می‌شود
    expect(b.get('2026-01-04')!.createdAt).toBe(a.get('2026-01-04')!.createdAt);
    expect(b.get('2026-01-04')!.updatedAt).toBe('2026-01-11T00:00:00.000Z');
    expect(second.snapshots.every((s) => !s.dirty)).toBe(true);
  });

  it('دارایی بدون قیمت در Snapshot با پرچم partial ثبت می‌شود', () => {
    const res = buildSnapshots({
      portfolioId: PID,
      dataset: baseDataset,
      assets: [A1],
      marketData: [],
      tradingDates,
      today: '2026-01-10',
    });
    // روز اول (فقط وجه نقد) بازده معتبر صفر دارد
    expect(res.snapshots[0].isPartial).toBe(false);
    expect(res.snapshots[0].twr).toBe('0');
    // از روز دوم که دارایی بدون قیمت در پرتفوی است، Snapshot ناقص و زنجیرهٔ بازده نامعتبر می‌شود
    const day2 = res.snapshots[1];
    expect(day2.isPartial).toBe(true);
    expect(day2.unpricedAssetIds).toEqual(['a1']);
    expect(day2.positions[0].price).toBeNull();
    expect(day2.totalAssetValue).toBe('0');
    expect(day2.twr).toBeNull();
    expect(res.snapshots[2].twr).toBeNull();
  });

  it('اتحاد حسابداری در Snapshotها: سود کل = ارزش کل − خالص جریان خارجی تجمعی', () => {
    const res = buildSnapshots({
      portfolioId: PID,
      dataset: baseDataset,
      assets: [A1],
      marketData: prices,
      tradingDates,
      today: '2026-01-10',
    });
    let cumulativeFlow = ZERO;
    for (const s of res.snapshots) {
      cumulativeFlow = cumulativeFlow.plus(Dec(s.netFlow));
      expect(Dec(s.totalPortfolioValue).minus(cumulativeFlow).toNumber()).toBeCloseTo(Dec(s.totalPnL).toNumber(), 6);
    }
  });

  it('قیمت ارزش‌گذاری هیچ‌گاه از تاریخ Snapshot جلوتر نیست', () => {
    const lookup = buildPriceLookup(prices);
    const v = valuePortfolio(replayLedger(baseDataset), new Map([[A1.id, A1]]), lookup, { asOfDate: '2026-01-05', live: false });
    expect(v.positions[0].price?.toString()).toBe('1100');
    expect(v.positions[0].priceDate).toBe('2026-01-04');
  });
});
