import { describe, expect, it } from 'vitest';
import { Dec, decToString } from '@/core/decimal';
import {
  buildCashFlowSeries,
  buildCashLedger,
  deriveCashEntries,
  replayLedger,
  verifyMaterializedCash,
  type LedgerState,
} from '@/core/financial/ledger';
import { buildPriceLookup, classifyFreshness, valuePortfolio } from '@/core/financial/valuation';
import { validateDataset, validateTransactionDraft, validateCashDraft, validateCorporateActionDraft } from '@/core/validation';
import type { Asset, LedgerDataset, MarketData } from '@/core/types';
import { PID, makeAsset, makeCa, makeCash, makePrice, makeTx } from '../helpers';

const A1 = makeAsset({ id: 'a1', symbol: 'فولاد', name: 'فولاد مبارکه', instrumentId: '46348559193224090' });
const A2 = makeAsset({ id: 'a2', symbol: 'اهرم', name: 'صندوق اهرم', assetType: 'fund', instrumentId: '17914401175772326' });
const A3 = makeAsset({ id: 'a3', symbol: 'خودرو', name: 'ایران خودرو', instrumentId: '65883838195688438' });
const assetsById = new Map<string, Asset>([A1, A2, A3].map((a) => [a.id, a]));

function ds(partial: Partial<LedgerDataset>): LedgerDataset {
  return { transactions: [], cashTransactions: [], corporateActions: [], ...partial };
}

function num(v: string | Dec): number {
  return Number(v.toString());
}

function valuation(state: LedgerState, prices: MarketData[], live = true, lastMarketDate: string | null = null) {
  return valuePortfolio(state, assetsById, buildPriceLookup(prices), {
    asOfDate: '2026-12-20',
    live,
    lastMarketDate,
  });
}

describe('موتور مالی — خرید', () => {
  it('۱) خرید یک دارایی: نقد کاهش، تعداد افزایش، میانگین بهای تمام‌شده با احتساب کارمزد', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '10000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '50000', '1000', '2026-01-02')],
    });
    const s = replayLedger(data);
    expect(s.issues).toEqual([]);
    const pos = s.positions.get('a1')!;
    expect(decToString(pos.quantity)).toBe('100');
    // 100×50000 + 1000 = 5,001,000
    expect(decToString(pos.costBasis)).toBe('5001000');
    expect(decToString(pos.avgCost)).toBe('50010'); // 5,001,000 ÷ 100
    // 10,000,000 − 5,001,000
    expect(decToString(s.cash)).toBe('4999000');
    expect(decToString(s.realizedPnL)).toBe('0');
    // گردش نقدی خودکار خرید: −(تعداد×قیمت + کارمزد)
    const derived = deriveCashEntries(data);
    expect(derived).toHaveLength(1);
    expect(derived[0]).toMatchObject({
      id: 'auto:tx:t1',
      transactionType: 'buy',
      amount: '-5001000',
      relatedTransactionId: 't1',
      date: '2026-01-02',
    });
  });

  it('۱ب) ارزش روز، سود تحقق‌نیافته و ارزش کل پرتفوی و اتحاد حسابداری', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '10000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '50000', '1000', '2026-01-02')],
    });
    const s = replayLedger(data);
    const v = valuation(s, [makePrice('a1', '2026-01-02', '55000')], true, '2026-01-02');
    expect(decToString(v.positions[0].marketValue)).toBe('5500000');
    expect(decToString(v.unrealizedPnL)).toBe('499000');
    expect(decToString(v.totalAssetValue)).toBe('5500000');
    expect(decToString(v.totalPortfolioValue)).toBe('10499000');
    expect(decToString(v.totalPnL)).toBe('499000');
    // اتحاد حسابداری: سود کل = ارزش کل − خالص سرمایهٔ ورودی
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
    expect(v.unpricedAssetIds).toEqual([]);
  });
});

describe('موتور مالی — خرید چندباره، فروش جزئی و کامل', () => {
  it('۲) خرید چندباره با قیمت‌های متفاوت و میانگین موزون متحرک', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '5', '2026-01-02'),
        makeTx('t2', 'a1', 'buy', '50', '1200', '3', '2026-01-03'),
      ],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    expect(decToString(pos.quantity)).toBe('150');
    expect(decToString(pos.costBasis)).toBe('160008');
    // 160008 / 150 = 1066.72
    expect(decToString(pos.avgCost)).toBe('1066.72');
    expect(decToString(s.cash)).toBe('839992');
  });

  it('۳) فروش بخشی: کاهش تعداد، افزایش نقد، سود تحقق‌یافته بر مبنای میانگین قبل از فروش و کسر کارمزد', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '5', '2026-01-02'),
        makeTx('t2', 'a1', 'buy', '50', '1200', '3', '2026-01-03'),
        makeTx('t3', 'a1', 'sell', '30', '1300', '2', '2026-01-04'),
      ],
    });
    const s = replayLedger(data);
    expect(s.issues).toEqual([]);
    const pos = s.positions.get('a1')!;
    // خالص دریافتی: 30×1300 − 2 = 38,998
    // بهای تمام‌شدهٔ ۳۰ واحد: 160008/150×30 = 32,001.6 → سود تحقق‌یافته = 6,996.4
    expect(decToString(pos.realizedPnL)).toBe('6996.4');
    expect(decToString(s.realizedPnL)).toBe('6996.4');
    expect(decToString(pos.quantity)).toBe('120');
    expect(decToString(pos.costBasis)).toBe('128006.4');
    expect(decToString(pos.avgCost)).toBe('1066.72');
    expect(decToString(s.cash)).toBe('878990');
    const derived = deriveCashEntries(data);
    const sellEntry = derived.find((d) => d.relatedTransactionId === 't3')!;
    expect(sellEntry.transactionType).toBe('sell');
    expect(sellEntry.amount).toBe('38998');
  });

  it('۴) فروش کامل: بستن موقعیت، انتقال باقیماندهٔ گردکردن به سود تحقق‌یافته و اتحاد حسابداری', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '3', '100', '1', '2026-01-02'), // cost = 301
        makeTx('t2', 'a1', 'sell', '3', '120', '1.5', '2026-01-03'), // proceeds = 358.5
      ],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    expect(decToString(pos.quantity)).toBe('0');
    expect(decToString(pos.costBasis)).toBe('0');
    expect(decToString(pos.avgCost)).toBe('0');
    // 358.5 − 301 = 57.5 (بدون باقیماندهٔ اعشاری 0.0000001)
    expect(decToString(s.realizedPnL)).toBe('57.5');
    expect(decToString(s.cash)).toBe('1000057.5');
    const v = valuation(s, [makePrice('a1', '2026-01-03', '999')], true, '2026-01-03');
    expect(v.positions).toHaveLength(0);
    expect(v.totalAssetValue.isZero()).toBe(true);
    expect(decToString(v.totalPortfolioValue)).toBe('1000057.5');
    expect(decToString(v.totalPnL)).toBe('57.5');
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
  });

  it('۶) کارمزد خرید به بهای تمام‌شده اضافه و کارمزد فروش از دریافتی کسر می‌شود؛ کارمزدها جمع زده می‌شوند', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '5000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '10', '10000', '45.45', '2026-01-02'), // 100,045.45
        makeTx('t2', 'a1', 'sell', '4', '11000', '19.36', '2026-01-03'), // proceeds 43,980.64
      ],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    expect(decToString(s.totalCommissions)).toBe('64.81');
    expect(decToString(pos.costBasis)).toBe('60027.27'); // 100,045.45 − 40,018.18 (بهای تمام‌شدهٔ ۴ واحد فروخته‌شده)
    // avg = 10004.545 ; sold 4 → cost 40018.18 ; realized = 43980.64 − 40018.18 = 3962.46
    expect(decToString(s.realizedPnL)).toBe('3962.46');
    expect(decToString(s.cash)).toBe(decToString(Dec('5000000').minus('100045.45').plus('43980.64')));
    // کارمزد صفر نیز مجاز است
    const s2 = replayLedger(ds({ cashTransactions: data.cashTransactions, transactions: [makeTx('t9', 'a1', 'buy', '1', '1000', '', '2026-01-02')] }));
    expect(decToString(s2.positions.get('a1')!.costBasis)).toBe('1000');
  });

  it('۵) واریز و برداشت وجه فقط از طریق گردش نقدی و بدون تأثیر بر سود', () => {
    const data = ds({
      cashTransactions: [
        makeCash('c1', 'initial_balance', '500000', '2026-01-01'),
        makeCash('c2', 'deposit', '700000', '2026-01-05'),
        makeCash('c3', 'withdrawal', '-200000', '2026-01-10'),
      ],
    });
    const s = replayLedger(data);
    expect(decToString(s.cash)).toBe('1000000');
    expect(decToString(s.externalFlows.reduce((a, f) => a.plus(f.amount), Dec(0)))).toBe('1000000');
    expect(decToString(s.realizedPnL)).toBe('0');
    expect(decToString(s.dividendsReceived)).toBe('0');
  });

  it('۸) سود تحقق‌نیافته پس از فروش جزئی روی موجودی باقی‌مانده محاسبه می‌شود', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '2000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02'),
        makeTx('t2', 'a1', 'buy', '100', '2000', '0', '2026-01-03'), // avg 1500
        makeTx('t3', 'a1', 'sell', '50', '1800', '0', '2026-01-04'), // realized 15,000
      ],
    });
    const s = replayLedger(data);
    const v = valuation(s, [makePrice('a1', '2026-01-04', '2200')], true, '2026-01-04');
    const pos = v.positions[0];
    // 150 × 2200 = 330,000 ; cost = 150 × 1500 = 225,000 → unrealized 105,000
    expect(decToString(pos.marketValue)).toBe('330000');
    expect(decToString(v.unrealizedPnL)).toBe('105000');
    expect(decToString(v.realizedPnL)).toBe('15000');
    expect(decToString(v.totalPnL)).toBe('120000');
    // نقد: 2,000,000 − 100,000 − 200,000 + 90,000 = 1,790,000 ; کل = 1,790,000 + 330,000 = 2,120,000 = 2,000,000 + 120,000
    expect(decToString(v.totalPortfolioValue)).toBe('2120000');
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
  });

  it('۹) ارزش کل پرتفوی چنددارایی = مجموع ارزش روز دارایی‌ها + موجودی نقد', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '5000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02'),
        makeTx('t2', 'a2', 'buy', '200', '500', '0', '2026-01-02'),
      ],
    });
    const s = replayLedger(data);
    const v = valuation(
      s,
      [makePrice('a1', '2026-01-03', '1200'), makePrice('a2', '2026-01-03', '450')],
      true,
      '2026-01-03',
    );
    // a1: 120,000 ; a2: 90,000 ; cash: 4,800,000
    expect(decToString(v.totalAssetValue)).toBe('210000');
    expect(decToString(v.cashBalance)).toBe('4800000');
    expect(decToString(v.totalPortfolioValue)).toBe('5010000');
    expect(decToString(v.unrealizedPnL)).toBe('10000'); // (20,000) + (−10,000)
    expect(v.positions[0].symbol).toBe('فولاد'); // مرتب‌سازی بر اساس ارزش روز
    expect(num(v.positions[0].weight)).toBeCloseTo(120000 / 5010000, 10);
  });
});

describe('موتور مالی — ورودی‌ها و اعتبارسنجی', () => {
  it('فروش بیشتر از موجودی رد می‌شود (oversell)', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-01-02'),
        makeTx('t2', 'a1', 'sell', '11', '1100', '0', '2026-01-03'),
      ],
    });
    const s = replayLedger(data);
    expect(s.issues.some((i) => i.code === 'oversell')).toBe(true);
    // فروش نامعتبر اعمال نمی‌شود؛ موقعیت دست‌نخورده می‌ماند
    expect(decToString(s.positions.get('a1')!.quantity)).toBe('10');
  });

  it('اعتبارسنجی پیش از ثبت: تعداد صحیح مثبت، قیمت مثبت، کارمزد نامنفی، تاریخ غیرآینده', () => {
    const ctx = { assetsById, today: '2026-12-20' };
    const base = {
      portfolioId: PID,
      assetId: 'a1',
      transactionType: 'buy' as const,
      quantity: '10',
      price: '1000',
      commission: '5',
      transactionDate: '2026-12-01',
    };
    expect(validateTransactionDraft(base, ctx).ok).toBe(true);
    expect(validateTransactionDraft({ ...base, quantity: '10.5' }, ctx).ok).toBe(false);
    expect(validateTransactionDraft({ ...base, quantity: '0' }, ctx).ok).toBe(false);
    expect(validateTransactionDraft({ ...base, price: '-1' }, ctx).ok).toBe(false);
    expect(validateTransactionDraft({ ...base, commission: '-2' }, ctx).ok).toBe(false);
    expect(validateTransactionDraft({ ...base, transactionDate: '2026-12-21' }, ctx).ok).toBe(false);
    // ارقام فارسی و جداکننده‌ها پذیرفته می‌شوند
    const fa = validateTransactionDraft({ ...base, quantity: '۱۰', price: '۱٬۲۰۰', commission: '۰' }, ctx);
    expect(fa.ok).toBe(true);
    expect(fa.normalized?.price).toBe('1200');
    // فروش بیش از موجودی در اعتبارسنجی نیز رد می‌شود
    const ctx2 = {
      ...ctx,
      existing: { transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-12-01')], cashTransactions: [], corporateActions: [] },
    };
    const oversell = validateTransactionDraft({ ...base, transactionType: 'sell', quantity: '11', id: 't2' }, ctx2);
    expect(oversell.ok).toBe(false);
    expect(oversell.errors.join(' ')).toContain('بیش از موجودی');
  });

  it('اعتبارسنجی برداشت: موجودی نقد کافی لازم است', () => {
    const existing = ds({
      cashTransactions: [makeCash('c1', 'deposit', '100000', '2026-01-01')],
    });
    const ctx = { assetsById, today: '2026-12-20', existing };
    expect(validateCashDraft({ portfolioId: PID, transactionType: 'withdrawal', amount: '100000', date: '2026-01-05' }, ctx).ok).toBe(true);
    const tooMuch = validateCashDraft({ portfolioId: PID, transactionType: 'withdrawal', amount: '150000', date: '2026-01-05' }, ctx);
    expect(tooMuch.ok).toBe(false);
    expect(tooMuch.errors.join(' ')).toContain('کافی نیست');
    // واریز منفی مجاز نیست
    expect(validateCashDraft({ portfolioId: PID, transactionType: 'deposit', amount: '-5', date: '2026-01-05' }, ctx).ok).toBe(false);
    // موجودی اولیه می‌تواند منفی باشد
    const negInit = validateCashDraft({ portfolioId: PID, transactionType: 'initial_balance', amount: '-5000', date: '2026-01-01' }, ctx);
    expect(negInit.ok).toBe(true);
    expect(negInit.normalized?.amount).toBe('-5000');
  });

  it('گردش نقدی خودکار برای یک معامله دوباره ثبت نمی‌شود', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '5', '2026-01-02')],
    });
    const derived = deriveCashEntries(data);
    // ذخیرهٔ نسخهٔ مشتق‌شده در جدول CashTransactions نباید در Replay دوباره شمرده شود
    const stored = derived.map((d) => ({
      ...d,
      relatedCorporateActionId: d.relatedCorporateActionId,
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
    }));
    const withMaterialized = ds({ transactions: data.transactions, cashTransactions: [...data.cashTransactions, ...stored] });
    const s = replayLedger(withMaterialized);
    expect(decToString(s.cash)).toBe('989995');
    expect(s.issues).toEqual([]);
    expect(verifyMaterializedCash(withMaterialized)).toEqual([]);
    // گردش تکراری دستی برای همان معامله (شناسهٔ متفاوت با همان relatedTransactionId) تشخیص داده می‌شود
    const duplicate = ds({
      transactions: data.transactions,
      cashTransactions: [...data.cashTransactions, ...stored, { ...stored[0], id: 'manual-dup' }],
    });
    expect(verifyMaterializedCash(duplicate).length).toBeGreaterThan(0);
  });
});

describe('موتور مالی — رویدادهای شرکتی', () => {
  it('۱۲) دریافت سود نقدی: افزایش نقد و درآمد یک‌بار (نه در سود تحقق‌یافته، نه به‌عنوان جریان خارجی)', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02')],
      corporateActions: [makeCa('ca1', 'a1', 'cash_dividend', '2026-03-01', { dividendPerShare: '200' })],
    });
    const s = replayLedger(data);
    expect(s.issues).toEqual([]);
    // 100 سهم × 200 ریال = 20,000
    expect(decToString(s.dividendsReceived)).toBe('20000');
    expect(decToString(s.realizedPnL)).toBe('0');
    expect(decToString(s.cash)).toBe('920000'); // 1,000,000 − 100,000 + 20,000
    const derived = deriveCashEntries(data);
    expect(derived).toHaveLength(2);
    const div = derived.find((d) => d.transactionType === 'dividend')!;
    expect(div).toMatchObject({ id: 'auto:ca:ca1', amount: '20000', relatedCorporateActionId: 'ca1', date: '2026-03-01' });
    // سود کل شامل سود نقدی فقط یک بار
    const v = valuation(s, [makePrice('a1', '2026-03-01', '1000')], true, '2026-03-01');
    expect(decToString(v.totalPnL)).toBe('20000');
    expect(decToString(v.totalPortfolioValue)).toBe('1020000');
    expect(decToString(v.netInvested)).toBe('1000000');
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
  });

  it('۱۲ب) سود نقدی دستی نیز در درآمد سرمایه‌گذاری شمرده می‌شود اما جریان خارجی نیست', () => {
    const data = ds({
      cashTransactions: [
        makeCash('c1', 'deposit', '100000', '2026-01-01'),
        makeCash('c2', 'dividend', '5000', '2026-02-01'),
      ],
    });
    const s = replayLedger(data);
    expect(decToString(s.dividendsReceived)).toBe('5000');
    expect(decToString(s.cash)).toBe('105000');
    expect(s.externalFlows).toHaveLength(1);
  });

  it('۱۳) افزایش سرمایه رایگان (از محل تجدید ارزیابی/اندوخته): تعداد بیشتر، بهای تمام‌شدهٔ کل ثابت', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02')],
      corporateActions: [makeCa('ca1', 'a1', 'capital_increase', '2026-02-01', { ratio: '0.5', subscriptionPrice: '0' })],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    expect(decToString(pos.quantity)).toBe('150');
    expect(decToString(pos.costBasis)).toBe('100000');
    expect(decToString(pos.avgCost)).toBe(decToString(Dec(100000).div(150)));
    expect(decToString(s.cash)).toBe('900000');
  });

  it('۱۳ب) افزایش سرمایه با پرداخت وجه: کسر از نقد، افزودن به بهای تمام‌شده و گردش نقدی خودکار', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02')],
      corporateActions: [makeCa('ca1', 'a1', 'capital_increase', '2026-02-01', { ratio: '0.3', subscriptionPrice: '500' })],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    // ۳۰ سهم جدید × ۵۰۰ = ۱۵٬۰۰۰ پرداختی
    expect(decToString(pos.quantity)).toBe('130');
    expect(decToString(pos.costBasis)).toBe('115000');
    expect(decToString(s.cash)).toBe('885000');
    const derived = deriveCashEntries(data);
    const pay = derived.find((d) => d.transactionType === 'capital_increase_payment')!;
    expect(pay).toMatchObject({ id: 'auto:ca:ca1', amount: '-15000', relatedCorporateActionId: 'ca1' });
    // پرداخت افزایش سرمایه جریان خارجی نیست
    expect(s.externalFlows).toHaveLength(1);
    const v = valuation(s, [makePrice('a1', '2026-02-01', '1000')], true, '2026-02-01');
    expect(decToString(v.totalAssetValue)).toBe('130000');
    expect(decToString(v.totalPortfolioValue)).toBe('1015000');
    expect(decToString(v.unrealizedPnL)).toBe('15000');
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
  });

  it('۱۳ج) سهام جایزه: افزایش تعداد بدون تغییر بهای تمام‌شده و بدون اثر بر نقد', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02')],
      corporateActions: [makeCa('ca1', 'a1', 'bonus_shares', '2026-02-01', { ratio: '0.2' })],
    });
    const s = replayLedger(data);
    const pos = s.positions.get('a1')!;
    expect(decToString(pos.quantity)).toBe('120');
    expect(decToString(pos.costBasis)).toBe('100000');
    expect(decToString(pos.avgCost)).toBe(decToString(Dec(100000).div(120)));
    expect(decToString(s.cash)).toBe('900000');
    expect(deriveCashEntries(data)).toHaveLength(1); // فقط گردش خرید
  });

  it('۱۳د) تجزیه و تجمیع سهام: تغییر تعداد با ضریب و تعدیل معکوس میانگین بهای تمام‌شده', () => {
    const buy = makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02');
    const split = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [buy],
      corporateActions: [makeCa('ca1', 'a1', 'stock_split', '2026-02-01', { ratio: '2' })],
    });
    const s1 = replayLedger(split);
    expect(decToString(s1.positions.get('a1')!.quantity)).toBe('200');
    expect(decToString(s1.positions.get('a1')!.avgCost)).toBe('500');
    expect(decToString(s1.positions.get('a1')!.costBasis)).toBe('100000');

    const consolidate = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [buy],
      corporateActions: [makeCa('ca2', 'a1', 'stock_split', '2026-02-01', { ratio: '0.1' })],
    });
    const s2 = replayLedger(consolidate);
    expect(decToString(s2.positions.get('a1')!.quantity)).toBe('10');
    expect(decToString(s2.positions.get('a1')!.avgCost)).toBe('10000');
    expect(decToString(s2.positions.get('a1')!.costBasis)).toBe('100000');

    // سود تحقق‌نیافته پس از تجزیه تغییر نمی‌کند اگر قیمت به همان نسبت نصف شود
    const v = valuation(s1, [makePrice('a1', '2026-02-01', '500')], true, '2026-02-01');
    expect(decToString(v.unrealizedPnL)).toBe('0');
  });

  it('۱۳هـ) تغییر نماد: انتقال موقعیت و بهای تمام‌شده به دارایی جدید و محاسبهٔ درست سود فروش بعدی', () => {
    const newAsset = makeAsset({ id: 'a1new', symbol: 'فولاد۲', instrumentId: '111111' });
    const map = new Map(assetsById);
    map.set(newAsset.id, newAsset);
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000000', '2026-01-01')],
      transactions: [
        makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02'),
        makeTx('t2', 'a1new', 'sell', '40', '1500', '0', '2026-03-01'),
      ],
      corporateActions: [makeCa('ca1', 'a1', 'symbol_change', '2026-02-01', { newAssetId: 'a1new', newSymbol: 'فولاد۲' })],
    });
    const s = replayLedger(data);
    expect(s.issues).toEqual([]);
    expect(s.positions.has('a1')).toBe(false);
    const pos = s.positions.get('a1new')!;
    expect(decToString(pos.quantity)).toBe('60');
    expect(decToString(pos.realizedPnL)).toBe('20000'); // 40×(1500−1000)
    const v = valuePortfolio(s, map, buildPriceLookup([makePrice('a1new', '2026-03-01', '1500')]), {
      asOfDate: '2026-03-01',
      live: true,
      lastMarketDate: '2026-03-01',
    });
    expect(decToString(v.totalPortfolioValue)).toBe('1050000'); // نقد 960,000 + سهام 90,000
    expect(decToString(v.unrealizedPnL)).toBe('30000');
    expect(decToString(v.totalPnL)).toBe('50000');
  });

  it('رویداد شرکتی در روزی که دارایی در پرتفوی نیست بدون اثر است و خطا نمی‌دهد', () => {
    const data = ds({
      corporateActions: [makeCa('ca1', 'a1', 'cash_dividend', '2026-02-01', { dividendPerShare: '100' })],
    });
    const s = replayLedger(data);
    expect(s.issues).toEqual([]);
    expect(decToString(s.dividendsReceived)).toBe('0');
    expect(deriveCashEntries(data)).toEqual([]);
  });

  it('اعتبارسنجی رویداد شرکتی: نسبت مثبت، ضریب ≠ ۱ و سود هر سهم مثبت', () => {
    const ctx = { assetsById, today: '2026-12-20' };
    const base = { portfolioId: PID, assetId: 'a1', date: '2026-06-01' };
    expect(validateCorporateActionDraft({ ...base, actionType: 'bonus_shares', ratio: '0.2' }, ctx).ok).toBe(true);
    expect(validateCorporateActionDraft({ ...base, actionType: 'bonus_shares', ratio: '0' }, ctx).ok).toBe(false);
    expect(validateCorporateActionDraft({ ...base, actionType: 'stock_split', ratio: '1' }, ctx).ok).toBe(false);
    expect(validateCorporateActionDraft({ ...base, actionType: 'cash_dividend', dividendPerShare: '-5' }, ctx).ok).toBe(false);
    expect(validateCorporateActionDraft({ ...base, actionType: 'capital_increase', ratio: '0.3', subscriptionPrice: '200' }, ctx).ok).toBe(true);
    expect(validateCorporateActionDraft({ ...base, actionType: 'symbol_change' }, ctx).ok).toBe(false);
    expect(validateCorporateActionDraft({ ...base, actionType: 'symbol_change', newAssetId: 'a3' }, ctx).ok).toBe(true);
  });
});

describe('موتور مالی — اصلاح و حذف معاملهٔ گذشته', () => {
  it('۱۴) اصلاح قیمت خرید گذشته: بهای تمام‌شده، سود تحقق‌یافته و نقد بازمحاسبه می‌شوند', () => {
    const txBuy = makeTx('t1', 'a1', 'buy', '100', '1000', '10', '2026-01-02');
    const txSell = makeTx('t2', 'a1', 'sell', '50', '1200', '5', '2026-01-05');
    const cash = [makeCash('c1', 'deposit', '1000000', '2026-01-01')];
    const before = replayLedger({ transactions: [txBuy, txSell], cashTransactions: cash, corporateActions: [] });
    expect(decToString(before.realizedPnL)).toBe('9990'); // 59,995 − 50×(1000+0.1)=50,005 → 9,990

    const edited = { ...txBuy, price: '900', updatedAt: '2026-01-10T00:00:00.000Z' };
    const after = replayLedger({ transactions: [edited, txSell], cashTransactions: cash, corporateActions: [] });
    // cost = 90,000 + 10 = 90,010 → avg 900.1 → 50 units = 45,005 → realized = 59,995 − 45,005 = 14,990
    expect(decToString(after.realizedPnL)).toBe('14990');
    expect(decToString(after.positions.get('a1')!.costBasis)).toBe('45005');
    expect(decToString(after.cash)).toBe(decToString(Dec('1000000').minus('90010').plus('59995')));
    // نقد: 1,000,000 − 90,010 + 59,995 = 969,985 ; ارزش روز با قیمت 1200: 60,000 → 1,029,985 = 1,000,000 + 29,990
    const v = valuation(after, [makePrice('a1', '2026-01-10', '1200')], true, '2026-01-10');
    expect(decToString(v.totalPortfolioValue)).toBe('1029985');
    // سود تحقق‌یافته ۱۴٬۹۹۰ + تحقق‌نیافته (۶۰٬۰۰۰ − ۴۵٬۰۰۵) = ۲۹٬۹۸۵
    expect(decToString(v.totalPnL)).toBe('29985');
    expect(v.totalPortfolioValue.minus(v.netInvested).equals(v.totalPnL)).toBe(true);
  });

  it('۱۵) حذف معامله: حذف فروش موقعیت را برمی‌گرداند؛ حذف خریدِ پشتوانهٔ فروش بعدی نامعتبر است', () => {
    const txBuy = makeTx('t1', 'a1', 'buy', '100', '1000', '0', '2026-01-02');
    const txSell = makeTx('t2', 'a1', 'sell', '60', '1200', '0', '2026-01-05');
    const cash = [makeCash('c1', 'deposit', '1000000', '2026-01-01')];
    const full = { transactions: [txBuy, txSell], cashTransactions: cash, corporateActions: [] };

    // حذف فروش
    const withoutSell = { ...full, transactions: [txBuy] };
    expect(validateDataset(withoutSell, assetsById).ok).toBe(true);
    const s1 = replayLedger(withoutSell);
    expect(decToString(s1.positions.get('a1')!.quantity)).toBe('100');
    expect(decToString(s1.realizedPnL)).toBe('0');
    expect(decToString(s1.cash)).toBe('900000');

    // حذف خرید: فروش ۶۰ واحدی بدون موجودی → نامعتبر
    const withoutBuy = { ...full, transactions: [txSell] };
    const check = validateDataset(withoutBuy, assetsById);
    expect(check.ok).toBe(false);
    expect(check.errors.join(' ')).toContain('بیش از موجودی');
  });
});

describe('ارزش‌گذاری — قیمت‌های قدیمی و ناموجود', () => {
  it('دارایی بدون قیمت با پرچم «بدون قیمت» و بدون مقدار ساختگی', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '100000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-01-02')],
    });
    const s = replayLedger(data);
    const v = valuation(s, [], true, '2026-01-02');
    expect(v.unpricedAssetIds).toEqual(['a1']);
    expect(v.positions[0].isPriced).toBe(false);
    expect(v.positions[0].price).toBeNull();
    expect(decToString(v.positions[0].marketValue)).toBe('0');
    expect(decToString(v.totalAssetValue)).toBe('0');
    expect(decToString(v.totalPortfolioValue)).toBe('90000');
    expect(decToString(v.unrealizedPnL)).toBe('0');
  });

  it('تشخیص تازگی قیمت: به‌روز، قدیمی، دستی و نامشخص', () => {
    expect(classifyFreshness('2026-12-19', 'tsetmc', '2026-12-19')).toBe('fresh');
    expect(classifyFreshness('2026-12-18', 'tsetmc', '2026-12-19')).toBe('stale');
    expect(classifyFreshness('2026-12-19', 'manual', '2026-12-19')).toBe('manual');
    expect(classifyFreshness('2026-12-19', 'tsetmc', null)).toBe('unknown');
    expect(classifyFreshness(null, null, '2026-12-19')).toBe('none');

    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '100000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-01-02')],
    });
    const s = replayLedger(data);
    const stale = valuation(s, [makePrice('a1', '2026-12-18', '1100')], true, '2026-12-19');
    expect(stale.stalePriceAssetIds).toEqual(['a1']);
    expect(stale.positions[0].freshness).toBe('stale');
  });

  it('ارزش‌گذاری تاریخی از آخرین قیمت پایانی موجود تا آن روز استفاده می‌کند (کرری‌فوروارد)', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '100000', '2026-01-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '10', '1000', '0', '2026-01-02')],
    });
    const s = replayLedger(data);
    const prices = [makePrice('a1', '2026-01-02', '1000'), makePrice('a1', '2026-01-05', '1100'), makePrice('a1', '2026-01-06', '1200')];
    const lookup = buildPriceLookup(prices);
    const v = valuePortfolio(s, assetsById, lookup, { asOfDate: '2026-01-04', live: false });
    expect(decToString(v.positions[0].price!)).toBe('1000');
    expect(v.positions[0].priceDate).toBe('2026-01-02');
    expect(v.unpricedAssetIds).toEqual([]);
  });
});

describe('دفتر نقدی — ماندهٔ نقد پس از هر گردش و سری ورود/خروج وجه', () => {
  function cashScenario(): LedgerDataset {
    return ds({
      cashTransactions: [
        makeCash('c1', 'deposit', '100000', '2026-01-01'),
        makeCash('c2', 'dividend', '1000', '2026-01-04'),
        makeCash('c3', 'withdrawal', '-20000', '2026-01-05'),
      ],
      transactions: [
        makeTx('t1', 'a1', 'buy', '10', '1000', '50', '2026-01-02'),
        makeTx('t2', 'a1', 'sell', '5', '1200', '30', '2026-01-03'),
      ],
      corporateActions: [
        makeCa('ca1', 'a1', 'cash_dividend', '2026-01-06', { dividendPerShare: '100' }),
        makeCa('ca2', 'a1', 'capital_increase', '2026-01-07', { ratio: '1', subscriptionPrice: '100' }),
      ],
    });
  }

  it('ماندهٔ نقد پس از هر گردش دستی و خودکار دقیقاً مطابق دفتر کل است', () => {
    const data = cashScenario();
    const rows = buildCashLedger(data);
    const byId = new Map(rows.map((r) => [r.id, r]));

    expect(rows.map((r) => r.id)).toEqual(['c1', 'auto:tx:t1', 'auto:tx:t2', 'c2', 'c3', 'auto:ca:ca1', 'auto:ca:ca2']);
    expect(rows.map((r) => decToString(r.balanceAfter))).toEqual([
      '100000', // واریز
      '89950', // خرید ۱۰ × ۱۰۰۰ + ۵۰ کارمزد
      '95920', // فروش ۵ × ۱۲۰۰ − ۳۰ کارمزد
      '96920', // دریافت سود نقدی
      '76920', // برداشت
      '77420', // سود نقدی مجمع: ۵ سهم × ۱۰۰
      '76920', // پرداخت افزایش سرمایه: ۵ سهم جدید × ۱۰۰
    ]);

    // ماندهٔ گردش آخر برابر موجودی نقد نهایی موتور است
    expect(decToString(rows[rows.length - 1].balanceAfter)).toBe(decToString(replayLedger(data).cash));
    // جمع مبالغ علامت‌دار همهٔ ردیف‌ها = موجودی نقد نهایی
    expect(decToString(rows.reduce((acc, r) => acc.plus(r.amount), Dec(0)))).toBe('76920');

    // شناسه‌های ردیف‌های خودکار همان شناسه‌های قطعی گردش‌های مشتق‌شده است
    expect(new Set(deriveCashEntries(data).map((d) => d.id))).toEqual(new Set(rows.filter((r) => r.source !== 'manual').map((r) => r.id)));

    expect(byId.get('c1')?.source).toBe('manual');
    expect(byId.get('auto:tx:t1')?.source).toBe('transaction');
    expect(byId.get('auto:tx:t1')?.transactionType).toBe('buy');
    expect(decToString(byId.get('auto:tx:t1')!.amount)).toBe('-10050');
    expect(byId.get('auto:tx:t2')?.transactionType).toBe('sell');
    expect(decToString(byId.get('auto:tx:t2')!.amount)).toBe('5970');
    expect(byId.get('auto:ca:ca1')?.source).toBe('corporate_action');
    expect(byId.get('auto:ca:ca1')?.transactionType).toBe('dividend');
    expect(byId.get('auto:ca:ca2')?.transactionType).toBe('capital_increase_payment');
    expect(decToString(byId.get('auto:ca:ca2')!.amount)).toBe('-500');
  });

  it('سری نمودار ورود/خروج وجه: بدون خرید و فروش، تجمیع روزانه با ورود، خروج و خالص درست', () => {
    const series = buildCashFlowSeries(buildCashLedger(cashScenario()));
    expect(series.map((d) => d.date)).toEqual(['2026-01-01', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07']);
    expect(series.map((d) => decToString(d.inflow))).toEqual(['100000', '1000', '0', '500', '0']);
    expect(series.map((d) => decToString(d.outflow))).toEqual(['0', '0', '20000', '0', '500']);
    expect(series.map((d) => decToString(d.net))).toEqual(['100000', '1000', '-20000', '500', '-500']);
  });

  it('ورود و خروج هم‌روز تجمیع می‌شوند و خرید/فروش همان روز در نمودار لحاظ نمی‌شود', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '10000', '2026-02-01'), makeCash('c2', 'withdrawal', '-4000', '2026-02-01')],
      transactions: [makeTx('t1', 'a1', 'buy', '5', '100', '0', '2026-02-01')],
    });
    const rows = buildCashLedger(data);
    expect(rows.map((r) => r.includeInFlowChart)).toEqual([false, true, true]); // ترتیب دفتر کل: معامله، سپس گردش‌های دستی
    const series = buildCashFlowSeries(rows);
    expect(series).toHaveLength(1);
    expect(decToString(series[0].inflow)).toBe('10000');
    expect(decToString(series[0].outflow)).toBe('4000');
    expect(decToString(series[0].net)).toBe('6000');
    expect(decToString(replayLedger(data).cash)).toBe('5500'); // خرید ۵۰۰ از نقد کسر شده است
  });

  it('ترتیب اعمال در یک روز: ابتدا رویداد شرکتی، سپس معامله، سپس گردش دستی', () => {
    const data = ds({
      cashTransactions: [makeCash('c0', 'deposit', '20000', '2026-01-29'), makeCash('c1', 'deposit', '10000', '2026-02-01')],
      transactions: [
        makeTx('t0', 'a1', 'buy', '5', '900', '0', '2026-01-30'),
        makeTx('t1', 'a1', 'buy', '5', '1000', '0', '2026-02-01'),
      ],
      corporateActions: [makeCa('ca1', 'a1', 'cash_dividend', '2026-02-01', { dividendPerShare: '200' })],
    });
    // سود نقدی ۵ سهم موجود (خرید ۳۰ ژانویه) × ۲۰۰ = ۱۰۰۰
    const rows = buildCashLedger(data);
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(decToString(byId.get('c0')!.balanceAfter)).toBe('20000'); // واریز ۲۹ ژانویه
    expect(decToString(byId.get('auto:tx:t0')!.balanceAfter)).toBe('15500'); // خرید ۵ × ۹۰۰
    expect(decToString(byId.get('auto:ca:ca1')!.balanceAfter)).toBe('16500'); // سود نقدی اول: +۱۰۰۰
    expect(decToString(byId.get('auto:tx:t1')!.balanceAfter)).toBe('11500'); // خرید: −۵۰۰۰
    expect(decToString(byId.get('c1')!.balanceAfter)).toBe('21500'); // واریز: +۱۰۰۰۰
    expect(decToString(replayLedger(data).cash)).toBe('21500');
  });

  it('گردش دستی نامعتبر (مبلغ با علامت اشتباه یا صفر) در دفتر نقدی ردیف یا مانده ایجاد نمی‌کند', () => {
    const data = ds({
      cashTransactions: [makeCash('c1', 'deposit', '1000', '2026-03-01'), makeCash('bad1', 'deposit', '-500', '2026-03-02'), makeCash('bad2', 'withdrawal', '500', '2026-03-03'), makeCash('c0', 'initial_balance', '0', '2026-03-04')],
    });
    const rows = buildCashLedger(data);
    expect(rows.map((r) => r.id)).toEqual(['c1']);
    expect(decToString(rows[0].balanceAfter)).toBe('1000');
  });
});
