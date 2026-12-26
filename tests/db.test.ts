import 'fake-indexeddb/auto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import writeXlsxFile from 'write-excel-file/node';
import readXlsxFile, { readSheetNames } from 'read-excel-file/node';
import { db } from '@/db/db';
import {
  addAsset,
  addAssetToComparison,
  addCorporateAction,
  addManualCash,
  addTransaction,
  deleteTransaction,
  ensureInitialized,
  deleteCorporateAction,
  removeAssetFromComparison,
  saveManualPrice,
  saveMarketStatusOnly,
  setAssetInPortfolio,
  updateCorporateAction,
  updateDisplayUnit,
  updateTransaction,
} from '@/db/repositories';
import {
  EXCEL_SHEET_NAMES,
  buildExcelSheets,
  buildJsonBackup,
  collectAllDataForBackup,
  importBackup,
  parseExcelSheets,
  parseJsonBackup,
  replaceAllDataWithBackup,
  validateBackupData,
} from '@/db/backup';
import { DEFAULT_PORTFOLIO_ID } from '@/core/constants';
import { addDaysISO, todayTehran } from '@/core/calendar';
import { Dec } from '@/core/decimal';
import { replayLedger } from '@/core/financial/ledger';
import { buildPriceLookup, valuePortfolio } from '@/core/financial/valuation';
import { isComparableAsset, type Asset } from '@/core/types';
import type { BackupData } from '@/db/backup';

const TODAY = todayTehran();
const d = (offset: number) => addDaysISO(TODAY, offset);
const D0 = d(-20);
const D1 = d(-19);
const D2 = d(-18);
const D3 = d(-17);
const D4 = d(-16);

async function freshDb() {
  await ensureInitialized();
  await db.transaction('rw', [db.assets, db.transactions, db.cashTransactions, db.corporateActions, db.dailyHistory, db.marketData, db.indexData, db.priceAdjustments, db.meta], async () => {
    await db.assets.clear();
    await db.transactions.clear();
    await db.cashTransactions.clear();
    await db.corporateActions.clear();
    await db.dailyHistory.clear();
    await db.marketData.clear();
    await db.indexData.clear();
    await db.priceAdjustments.clear();
    await db.meta.clear();
  });
}

const FOOLAD_SEED = { instrumentId: '46348559193224090', symbol: 'فولاد', name: 'فولاد مبارکه اصفهان', assetType: 'stock' as const, market: 'بازار بورس' };
const AHROM_SEED = { instrumentId: '17914401175772326', symbol: 'اهرم', name: 'صندوق سهامی کاریزما- اهرمی', assetType: 'fund' as const, market: 'بازار بورس' };

describe('لایهٔ دیتابیس و سرویس‌ها (IndexedDB با Dexie)', () => {
  beforeEach(async () => {
    await freshDb();
    await updateDisplayUnit(DEFAULT_PORTFOLIO_ID, 'IRT');
  });

  it('راه‌اندازی اولیه: پرتفوی پیش‌فرض، واحد پول نمایشی و ذخیرهٔ ماندگار تنظیمات', async () => {
    const p = await ensureInitialized();
    expect(p.id).toBe(DEFAULT_PORTFOLIO_ID);
    expect(p.currency).toBe('IRR');
    const r = await updateDisplayUnit(DEFAULT_PORTFOLIO_ID, 'IRR');
    expect(r.ok).toBe(true);
    expect((await db.portfolios.get(DEFAULT_PORTFOLIO_ID))?.settings.displayUnit).toBe('IRR');
  });

  it('چرخهٔ خرید، ویرایش، فروش و حذف با گردش نقدی خودکارِ سازگار و بدون تکرار', async () => {
    const assetRes = await addAsset(FOOLAD_SEED, { inPortfolio: true });
    expect(assetRes.ok).toBe(true);
    const asset = assetRes.value!;

    expect((await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '10000000', date: D0 })).ok).toBe(true);
    const buyRes = await addTransaction({
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      transactionType: 'buy',
      quantity: '100',
      price: '50000',
      commission: '1000',
      transactionDate: D1,
    });
    expect(buyRes.ok).toBe(true);
    const buy = buyRes.value!;

    // گردش نقدی خودکار خرید باید دقیقاً یک بار ساخته شود
    let cashRows = await db.cashTransactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray();
    expect(cashRows).toHaveLength(2);
    const autoBuy = cashRows.find((c) => c.relatedTransactionId === buy.id)!;
    expect(autoBuy.id).toBe(`auto:tx:${buy.id}`);
    expect(autoBuy.amount).toBe('-5001000');
    expect(autoBuy.transactionType).toBe('buy');

    // ویرایش خرید: همان گردش خودکار به‌روزرسانی می‌شود، ردیف جدیدی ساخته نمی‌شود
    const editRes = await updateTransaction(buy.id, {
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      transactionType: 'buy',
      quantity: '120',
      price: '50000',
      commission: '1000',
      transactionDate: D1,
    });
    expect(editRes.ok).toBe(true);
    cashRows = await db.cashTransactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray();
    expect(cashRows).toHaveLength(2);
    expect(cashRows.find((c) => c.relatedTransactionId === buy.id)!.amount).toBe('-6001000');

    // فروش بیش از موجودی رد می‌شود و چیزی ذخیره نمی‌شود
    const oversell = await addTransaction({
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      transactionType: 'sell',
      quantity: '121',
      price: '56000',
      commission: '500',
      transactionDate: D2,
    });
    expect(oversell.ok).toBe(false);
    expect(oversell.errors.join(' ')).toContain('بیش از موجودی');
    expect(await db.transactions.count()).toBe(1);

    // فروش معتبر
    const sellRes = await addTransaction({
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      transactionType: 'sell',
      quantity: '50',
      price: '56000',
      commission: '500',
      transactionDate: D2,
    });
    expect(sellRes.ok).toBe(true);
    cashRows = await db.cashTransactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray();
    expect(cashRows).toHaveLength(3);
    const autoSell = cashRows.find((c) => c.relatedTransactionId === sellRes.value!.id)!;
    // خالص دریافتی: 50×56000 − 500 = 2,799,500
    expect(autoSell.amount).toBe('2799500');
    expect(autoSell.transactionType).toBe('sell');

    // حذف خرید به‌دلیل وابستگی فروش بعدی مجاز نیست
    const badDelete = await deleteTransaction(buy.id);
    expect(badDelete.ok).toBe(false);
    expect(await db.transactions.count()).toBe(2);

    // حذف فروش مجاز است و گردش نقدی خودکار آن نیز حذف می‌شود
    const delSell = await deleteTransaction(sellRes.value!.id);
    expect(delSell.ok).toBe(true);
    cashRows = await db.cashTransactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray();
    expect(cashRows).toHaveLength(2);
    const data = {
      transactions: await db.transactions.toArray(),
      cashTransactions: cashRows,
      corporateActions: await db.corporateActions.toArray(),
    };
    const state = replayLedger(data);
    expect(state.issues).toEqual([]);
    expect(state.cash.toFixed()).toBe('3999000');
    expect(state.positions.get(asset.id)!.quantity.toFixed()).toBe('120');
  });

  it('قیمت دستی، Snapshot روزانه و بازمحاسبهٔ تاریخ‌های متأثر پس از اصلاح معاملهٔ گذشته', async () => {
    const asset = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '5000000', date: D0 });
    const buy = (
      await addTransaction({
        portfolioId: DEFAULT_PORTFOLIO_ID,
        assetId: asset.id,
        transactionType: 'buy',
        quantity: '100',
        price: '40000',
        commission: '0',
        transactionDate: D1,
      })
    ).value!;
    // بدون قیمت، Snapshot ناقص است
    await saveManualPrice(asset.id, D1, '41000');
    let snaps = await db.dailyHistory.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).sortBy('date');
    // تقویم معاملاتی از تاریخ‌های MarketData ساخته می‌شود: D1
    expect(snaps.map((s) => s.date)).toEqual([D1]);
    // نقد ۵٬۰۰۰٬۰۰۰ − ۴٬۰۰۰٬۰۰۰ = ۱٬۰۰۰٬۰۰۰ + ارزش ۴٬۱۰۰٬۰۰۰ = ۵٬۱۰۰٬۰۰۰ → بازده ۲٪
    expect(snaps[0].totalPortfolioValue).toBe('5100000');
    expect(snaps[0].twr).toBe('0.02');
    void D3;
    void D4;

    // روز بعد با قیمت بالاتر
    await saveManualPrice(asset.id, D2, '43000');
    snaps = await db.dailyHistory.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).sortBy('date');
    expect(snaps.map((s) => s.date)).toEqual([D1, D2]);
    expect(snaps[1].totalPortfolioValue).toBe('5300000'); // 1,000,000 + 100×43,000
    const createdAtBefore = snaps[0].createdAt;

    // اصلاح قیمت خرید گذشته (D1): Snapshotها از D1 به بعد بازمحاسبه می‌شوند
    const edit = await updateTransaction(buy.id, {
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      transactionType: 'buy',
      quantity: '100',
      price: '41000',
      commission: '0',
      transactionDate: D1,
    });
    expect(edit.ok).toBe(true);
    snaps = await db.dailyHistory.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).sortBy('date');
    // نقد 5,000,000 − 4,100,000 = 900,000 + 4,100,000 = 5,000,000 → بازده صفر
    expect(snaps[0].totalPortfolioValue).toBe('5000000');
    expect(snaps[0].twr).toBe('0');
    expect(snaps[1].totalPortfolioValue).toBe('5200000'); // 900,000 + 4,300,000
    expect(snaps[1].twr).toBe('0.04');
    expect(snaps[0].createdAt).toBe(createdAtBefore); // رکورد قبلی بازاستفاده شده است
    expect(snaps.every((s) => !s.dirty)).toBe(true);
    expect(await db.dailyHistory.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).count()).toBe(2);
  });

  it('ارزش‌گذاری جاری از قیمت ذخیره‌شده و پرچم قیمت دستی/قدیمی', async () => {
    const asset = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '1000000', date: D0 });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: asset.id, transactionType: 'buy', quantity: '10', price: '10000', commission: '0', transactionDate: D1 });
    await saveManualPrice(asset.id, D2, '12000');
    const rows = await db.marketData.toArray();
    const assets = await db.assets.toArray();
    const state = replayLedger({
      transactions: await db.transactions.toArray(),
      cashTransactions: await db.cashTransactions.toArray(),
      corporateActions: [],
    });
    const v = valuePortfolio(state, new Map(assets.map((a) => [a.id, a])), buildPriceLookup(rows), { asOfDate: TODAY, live: true, lastMarketDate: D2 });
    expect(v.totalPortfolioValue.toFixed()).toBe('1020000');
    expect(v.unrealizedPnL.toFixed()).toBe('20000');
    expect(v.positions[0].freshness).toBe('manual');
  });

  it('رویداد شرکتی سود نقدی: گردش نقدی خودکار یک‌بار و بازمحاسبهٔ تاریخچه', async () => {
    const asset = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '1000000', date: D0 });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: asset.id, transactionType: 'buy', quantity: '100', price: '9000', commission: '0', transactionDate: D1 });
    const ca = await addCorporateAction({
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      actionType: 'cash_dividend',
      date: D2,
      dividendPerShare: '500',
    });
    expect(ca.ok).toBe(true);
    const linked = (await db.cashTransactions.toArray()).filter((c) => c.relatedCorporateActionId === ca.value!.id);
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({ id: `auto:ca:${ca.value!.id}`, transactionType: 'dividend', amount: '50000' });
    // ویرایش رویداد → همان گردش به‌روزرسانی می‌شود
    const edit = await updateCorporateAction(ca.value!.id, {
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId: asset.id,
      actionType: 'cash_dividend',
      date: D2,
      dividendPerShare: '600',
    });
    expect(edit.ok).toBe(true);
    const linked2 = (await db.cashTransactions.toArray()).filter((c) => c.relatedCorporateActionId === ca.value!.id);
    expect(linked2).toHaveLength(1);
    expect(linked2[0].amount).toBe('60000');
    // حذف رویداد → گردش خودکار آن نیز حذف می‌شود
    const del = await deleteCorporateAction(ca.value!.id);
    expect(del.ok).toBe(true);
    expect((await db.cashTransactions.toArray()).filter((c) => c.relatedCorporateActionId)).toHaveLength(0);
  });
});

describe('۱۴) خروجی و ورودی اطلاعات (Excel و JSON)', () => {
  beforeEach(async () => {
    await freshDb();
    await updateDisplayUnit(DEFAULT_PORTFOLIO_ID, 'IRT');
  });

  async function seedPortfolio() {
    const a1 = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    const a2 = (await addAsset(AHROM_SEED, { inPortfolio: true })).value!;
    // نماد مقایسه‌ای
    const bench = await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false });
    expect(bench.ok).toBe(true);
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'initial_balance', amount: '50000000', date: D0 });
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '2500000.5', date: d(-15) });
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'withdrawal', amount: '1000000', date: d(-10) });
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'dividend', amount: '75000', date: d(-8) });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: a1.id, transactionType: 'buy', quantity: '150', price: '40000', commission: '6000', transactionDate: D1, description: 'خرید اول' });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: a1.id, transactionType: 'sell', quantity: '40', price: '45000', commission: '360', transactionDate: D2, description: 'فروش بخشی' });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: a2.id, transactionType: 'buy', quantity: '200', price: '120000', commission: '4800', transactionDate: D2 });
    await addCorporateAction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: a1.id, actionType: 'cash_dividend', date: D3, dividendPerShare: '1500', description: 'سود مجمع' });
    await addCorporateAction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: a1.id, actionType: 'bonus_shares', date: D3, ratio: '0.1' });
    await saveManualPrice(a1.id, D1, '40500');
    await saveManualPrice(a1.id, D2, '46000');
    await saveManualPrice(a1.id, D3, '44000');
    await saveManualPrice(a2.id, D2, '125000');
    await saveManualPrice(a2.id, D3, '119000');
  }

  it('خروجی Excel هفت شیت دارد، گردش کامل آن (نوشتن → خواندن → اعتبارسنجی) دقیق است و مقادیر اعشاری حفظ می‌شوند', async () => {
    await seedPortfolio();
    const original = await collectAllDataForBackup();
    const tables = buildExcelSheets(original);
    expect(tables.map((t) => t.name)).toEqual([...EXCEL_SHEET_NAMES]);

    const dir = mkdtempSync(join(tmpdir(), 'ragir-xlsx-'));
    const filePath = join(dir, 'backup.xlsx');
    try {
      const cells = tables.map((t) =>
        t.rows.map((row, i) => (i === 0 ? row.map((v) => ({ value: v ?? '', fontWeight: 'bold' as const })) : row.map((v) => (v === null ? null : { value: v, type: String })))),
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await writeXlsxFile(cells as any, { sheets: tables.map((t) => t.name), filePath, rightToLeft: true } as any);

      const names = await readSheetNames(filePath);
      expect(names).toEqual([...EXCEL_SHEET_NAMES]);
      const sheetRows: Record<string, unknown[][]> = {};
      for (const n of names) sheetRows[n] = (await readXlsxFile(filePath, { sheet: n })) as unknown[][];

      // مقادیر اعشاری به‌صورت متن ذخیره شده‌اند (بدون گرد شدن IEEE)
      const cashSheet = sheetRows['Cash Transactions'];
      const depositRow = (cashSheet.slice(1) as unknown[][]).find((r) => r[3] === '2500000.5');
      expect(depositRow?.[3]).toBe('2500000.5');

      const parsed = parseExcelSheets(sheetRows);
      expect(parsed.errors).toEqual([]);
      expect(parsed.ok).toBe(true);
      const restored = parsed.data!;
      expect(restored.transactions).toHaveLength(3);
      expect(restored.cashTransactions).toHaveLength(original.cashTransactions.length);
      expect(restored.corporateActions).toHaveLength(2);
      expect(restored.dailyHistory.map((s) => s.date)).toEqual(original.dailyHistory.map((s) => s.date));
      expect(restored.marketData).toHaveLength(original.marketData.length);

      // جایگزینی در دیتابیس خالی: دادهٔ بازیابی‌شده باید با اصل یکسان باشد
      await replaceAllDataWithBackup(restored);
      const after = await collectAllDataForBackup();
      const sortById = <T extends { id: string }>(arr: T[]) => [...arr].sort((a, b) => a.id.localeCompare(b.id));
      expect(sortById(after.assets)).toEqual(sortById(original.assets));
      expect(sortById(after.transactions)).toEqual(sortById(original.transactions));
      expect(sortById(after.cashTransactions)).toEqual(sortById(original.cashTransactions));
      expect(sortById(after.corporateActions)).toEqual(sortById(original.corporateActions));
      expect(sortById(after.dailyHistory)).toEqual(sortById(original.dailyHistory));
      expect(sortById(after.marketData)).toEqual(sortById(original.marketData));
      expect(after.portfolios).toEqual(original.portfolios);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('پشتیبان کامل JSON: گردش دقیق شامل شاخص‌ها، تعدیل‌ها و فراداده', async () => {
    await seedPortfolio();
    await db.indexData.put({ id: 'idx:2026-01-01', code: '32097828799138957', name: 'شاخص کل', date: '2024-01-01', value: '100000', source: 'tsetmc', updatedAt: '2024-01-01T12:00:00.000Z' });
    await saveMarketStatusOnly({ lastMarketDate: D3, fetchedAt: new Date().toISOString(), source: 'TSETMC', lastError: null, indexStatus: {} });
    const original = await collectAllDataForBackup();
    const json = buildJsonBackup(original, '2026-01-01T00:00:00.000Z');
    const parsed = parseJsonBackup(json);
    expect(parsed.ok).toBe(true);
    expect(parsed.data!.indexData).toHaveLength(1);
    expect(parsed.data!.meta.some((m) => m.key === 'marketStatus')).toBe(true);
    await replaceAllDataWithBackup(parsed.data!);
    const after = await collectAllDataForBackup();
    expect(after).toEqual(original);
  });

  it('ورودی نامعتبر پذیرفته نمی‌شود و در صورت خطا اطلاعات قبلی از بین نمی‌روند', async () => {
    await seedPortfolio();
    const before = await collectAllDataForBackup();
    const tables = buildExcelSheets(before);
    const toSheetRows = (): Record<string, unknown[][]> => Object.fromEntries(tables.map((t) => [t.name, t.rows.map((r) => [...r] as unknown[])]));

    // ۱) شیت گم‌شده
    const missing = toSheetRows();
    delete missing['Corporate Actions'];
    const p1 = parseExcelSheets(missing);
    expect(p1.ok).toBe(false);
    expect(p1.errors.join(' ')).toContain('Corporate Actions');

    // ۲) شناسهٔ تکراری در معاملات
    const dup = toSheetRows();
    dup['Transactions'].push([...(dup['Transactions'][1] as unknown[])]);
    const p2 = parseExcelSheets(dup);
    expect(p2.ok).toBe(false);
    expect(p2.errors.join(' ')).toContain('تکراری');

    // ۳) حذف گردش نقدی خودکار یک معامله → عدم هم‌خوانی دفتر کل
    const missingCash = toSheetRows();
    const autoRow = (missingCash['Cash Transactions'].slice(1) as unknown[][]).findIndex((r) => r[6]); // relatedTransactionId
    missingCash['Cash Transactions'].splice(autoRow + 1, 1);
    const p3 = parseExcelSheets(missingCash);
    expect(p3.ok).toBe(false);
    expect(p3.errors.join(' ')).toMatch(/گردش نقدی/);

    // ۴) فروش بیشتر از موجودی (با دست‌کاری تعداد فروش)
    const oversell = toSheetRows();
    const sellRow = (oversell['Transactions'] as unknown[][]).find((r) => r[3] === 'sell')!;
    sellRow[4] = '9999';
    const p4 = parseExcelSheets(oversell);
    expect(p4.ok).toBe(false);
    expect(p4.errors.join(' ')).toContain('بیش از موجودی');

    // ۵) مقدار مالی نامعتبر
    const badNumber = toSheetRows();
    (badNumber['Transactions'].slice(1) as unknown[][]).find((r) => r[3] === 'sell')![5] = 'abc';
    const p5 = parseExcelSheets(badNumber);
    expect(p5.ok).toBe(false);

    // هیچ ورودی نامعتبری نباید چیزی تغییر دهد
    expect(validateBackupData(before).ok).toBe(true);
    const badImport = await importBackup({ ...before, transactions: [...before.transactions, before.transactions[0]] });
    expect(badImport.ok).toBe(false);
    const after = await collectAllDataForBackup();
    expect(after.transactions).toEqual(before.transactions);
    expect(after.cashTransactions).toEqual(before.cashTransactions);
    expect(after.dailyHistory).toEqual(before.dailyHistory);
  });

  it('جایگزینی، اطلاعات فعلی را با پشتیبان عوض می‌کند و رکورد تکراری باقی نمی‌گذارد', async () => {
    await seedPortfolio();
    const backupA = await collectAllDataForBackup();
    // پرتفوی جدید با یک دارایی دیگر
    await freshDb();
    await addAsset({ instrumentId: '111', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: true });
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '100', date: D0 });
    expect((await db.assets.toArray()).length).toBe(1);
    expect((await db.transactions.count())).toBe(0);

    const res = await importBackup(backupA);
    expect(res.ok).toBe(true);
    expect(await db.assets.count()).toBe(backupA.assets.length);
    expect(await db.transactions.count()).toBe(backupA.transactions.length);
    // ورود دوبارهٔ همان فایل: Idempotent و بدون تکرار
    const res2 = await importBackup(backupA);
    expect(res2.ok).toBe(true);
    expect(await db.transactions.count()).toBe(backupA.transactions.length);
    expect(await db.cashTransactions.count()).toBe(backupA.cashTransactions.length);
    const txIds = (await db.transactions.toArray()).map((t) => t.id);
    expect(new Set(txIds).size).toBe(txIds.length);
  });

  it('اعتبارسنجی داده‌های ناسازگار JSON (اتحادهای Snapshot و فروش بیش از موجودی)', () => {
    const base: BackupData = {
      portfolios: [{ id: DEFAULT_PORTFOLIO_ID, name: 'پرتفوی من', createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z', currency: 'IRR', settings: { displayUnit: 'IRT' } }],
      assets: [
        {
          id: 'a1',
          symbol: 'فولاد',
          name: 'فولاد',
          assetType: 'stock',
          market: 'بازار بورس',
          instrumentId: '46348559193224090',
          lastPrice: null,
          lastPriceDate: null,
          inPortfolio: true,
          isin: null,
          sector: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
        } as Asset,
      ],
      transactions: [],
      cashTransactions: [],
      corporateActions: [],
      dailyHistory: [],
      marketData: [],
      indexData: [],
      priceAdjustments: [],
      meta: [],
    };
    expect(validateBackupData(base).ok).toBe(true);
    const badHistory = {
      ...base,
      dailyHistory: [
        {
          id: 'p:2024-01-02',
          portfolioId: DEFAULT_PORTFOLIO_ID,
          date: '2024-01-02',
          totalAssetValue: '100',
          cashBalance: '50',
          totalPortfolioValue: '999', // نامنطبق
          realizedPnL: '0',
          unrealizedPnL: '0',
          totalPnL: '0',
          dividendsReceived: '0',
          twr: '0',
          dailyReturn: '0',
          netFlow: '0',
          positions: [],
          unpricedAssetIds: [],
          isPartial: false,
          marketDataTimestamp: null,
          dirty: false,
          createdAt: '2024-01-02T00:00:00.000Z',
          updatedAt: '2024-01-02T00:00:00.000Z',
        },
      ],
    };
    expect(validateBackupData(badHistory).ok).toBe(false);
    const negCash = { ...base, cashTransactions: [{ id: 'c1', portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '-5', date: '2024-01-02', description: '', relatedTransactionId: null, relatedCorporateActionId: null, createdAt: '2024-01-02T00:00:00.000Z', updatedAt: '2024-01-02T00:00:00.000Z' }] };
    expect(validateBackupData(negCash as BackupData).ok).toBe(false);
    expect(Dec('1').plus('2').toFixed()).toBe('3');
  });
});

describe('۱۵) مقایسهٔ عملکرد با نماد داخل پرتفوی', () => {
  beforeEach(async () => {
    await freshDb();
    await updateDisplayUnit(DEFAULT_PORTFOLIO_ID, 'IRT');
  });

  it('نماد داخل پرتفوی با درخواست افزودن به مقایسه، بدون حذف یا تغییر پرتفوی، قابل مقایسه می‌شود', async () => {
    const created = await addAsset(FOOLAD_SEED, { inPortfolio: true });
    expect(created.ok).toBe(true);
    const asset = created.value!;
    expect(asset.inPortfolio).toBe(true);
    expect(asset.inComparison).toBe(false);
    expect(isComparableAsset(asset)).toBe(false);

    const res = await addAsset(FOOLAD_SEED, { inPortfolio: false });
    expect(res.ok).toBe(true);
    expect(res.value!.id).toBe(asset.id);
    expect(res.value!.inPortfolio).toBe(true);
    expect(res.value!.inComparison).toBe(true);
    expect(isComparableAsset(res.value!)).toBe(true);
    // هشدار اطلاع‌رسانی دارد و نماد تکراری ساخته نمی‌شود
    expect(res.warnings.join(' ')).toContain('به فهرست مقایسه');
    expect(await db.assets.count()).toBe(1);

    // درخواست دوبارهٔ افزودن به مقایسه: بدون تغییر و بدون خطا
    const again = await addAsset(FOOLAD_SEED, { inPortfolio: false });
    expect(again.ok).toBe(true);
    expect(again.value!.inComparison).toBe(true);
    expect(await db.assets.count()).toBe(1);

    // ثبت معامله و قیمت دستی همچنان برای این نماد (چون در پرتفوی است) مجاز است
    const cash = await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '10000000', date: D0 });
    expect(cash.ok).toBe(true);
    const buy = await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: asset.id, transactionType: 'buy', quantity: '100', price: '50000', commission: '1000', transactionDate: D1 });
    expect(buy.ok).toBe(true);
    expect((await saveManualPrice(asset.id, D1, '51000')).ok).toBe(true);
  });

  it('نماد فقط-مقایسه با انتقال به پرتفوی از فهرست مقایسه خارج می‌شود', async () => {
    const bench = await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false });
    expect(bench.ok).toBe(true);
    expect(bench.value!.inPortfolio).toBe(false);
    expect(bench.value!.inComparison).toBe(true);
    expect(isComparableAsset(bench.value!)).toBe(true);

    // درخواست دوباره در حالت فقط-مقایسه: همان نماد، بدون تغییر
    const again = await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false });
    expect(again.ok).toBe(true);
    expect(again.value!.id).toBe(bench.value!.id);
    expect(await db.assets.count()).toBe(1);

    // انتقال به پرتفوی: از مقایسه خارج می‌شود چون inComparison=false
    const moved = await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: true });
    expect(moved.ok).toBe(true);
    expect(moved.value!.inPortfolio).toBe(true);
    expect(moved.value!.inComparison).toBe(false);
    expect(isComparableAsset(moved.value!)).toBe(false);
  });

  it('توابع addAssetToComparison و removeAssetFromComparison فقط پرچم مقایسه را تغییر می‌دهند', async () => {
    const asset = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    await addManualCash({ portfolioId: DEFAULT_PORTFOLIO_ID, transactionType: 'deposit', amount: '10000000', date: D0 });
    await addTransaction({ portfolioId: DEFAULT_PORTFOLIO_ID, assetId: asset.id, transactionType: 'buy', quantity: '10', price: '50000', commission: '10', transactionDate: D1 });

    const added = await addAssetToComparison(asset.id);
    expect(added.ok).toBe(true);
    expect(added.value!.inPortfolio).toBe(true);
    expect(added.value!.inComparison).toBe(true);
    expect(isComparableAsset(added.value!)).toBe(true);

    const removed = await removeAssetFromComparison(asset.id);
    expect(removed.ok).toBe(true);
    expect(removed.value!.inPortfolio).toBe(true);
    expect(removed.value!.inComparison).toBe(false);
    expect(isComparableAsset(removed.value!)).toBe(false);

    // نماد و معاملات آن حذف نشده‌اند
    expect(await db.assets.count()).toBe(1);
    expect(await db.transactions.where('assetId').equals(asset.id).count()).toBe(1);

    // دارایی ناموجود
    expect((await addAssetToComparison('missing')).ok).toBe(false);
    expect((await removeAssetFromComparison('missing')).ok).toBe(false);

    // نماد فقط-مقایسه پس از حذف از مقایسه در دیتابیس می‌ماند چون هنوز inPortfolio=false است؛ حذف آن با deleteAssetIfUnused انجام می‌شود
    const bench = (await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false })).value!;
    const b = await removeAssetFromComparison(bench.id);
    expect(b.ok).toBe(true);
    expect(b.value!.inComparison).toBe(false);
    expect(isComparableAsset(b.value!)).toBe(true);
  });

  it('setAssetInPortfolio وضعیت مقایسه را با وضعیت پرتفوی هم‌راستا می‌کند', async () => {
    const bench = (await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false })).value!;
    const moved = await setAssetInPortfolio(bench.id, true);
    expect(moved.ok).toBe(true);
    expect(moved.value!.inPortfolio).toBe(true);
    expect(moved.value!.inComparison).toBe(false);
    const back = await setAssetInPortfolio(bench.id, false);
    expect(back.ok).toBe(true);
    expect(back.value!.inPortfolio).toBe(false);
    expect(back.value!.inComparison).toBe(true);
  });

  it('پرچم inComparison در پشتیبان Excel و JSON حفظ می‌شود و فایل‌های Excel قدیمی بدون این ستون هم خوانده می‌شوند', async () => {
    const inPf = (await addAsset(FOOLAD_SEED, { inPortfolio: true })).value!;
    await addAssetToComparison(inPf.id);
    const bench = (await addAsset({ instrumentId: '65883838195688438', symbol: 'خودرو', name: 'ایران خودرو', assetType: 'stock', market: 'بازار بورس' }, { inPortfolio: false })).value!;

    // JSON
    const json = buildJsonBackup(await collectAllDataForBackup(), '2026-01-01T00:00:00.000Z');
    const fromJson = parseJsonBackup(json);
    expect(fromJson.ok).toBe(true);
    expect(fromJson.data!.assets.find((a) => a.id === inPf.id)!.inComparison).toBe(true);
    expect(isComparableAsset(fromJson.data!.assets.find((a) => a.id === inPf.id)!)).toBe(true);

    // Excel: ستون inComparison نوشته و بازخوانی می‌شود
    const tables = buildExcelSheets(await collectAllDataForBackup());
    const assetsTable = tables.find((t) => t.name === 'Assets')!;
    const header = assetsTable.rows[0] as string[];
    expect(header[header.length - 1]).toBe('inComparison');
    const toSheetRows = (): Record<string, unknown[][]> => Object.fromEntries(tables.map((t) => [t.name, t.rows.map((r) => [...r] as unknown[])]));
    const parsed = parseExcelSheets(toSheetRows());
    expect(parsed.errors).toEqual([]);
    expect(parsed.ok).toBe(true);
    const parsedInPf = parsed.data!.assets.find((a) => a.id === inPf.id)!;
    expect(parsedInPf.inPortfolio).toBe(true);
    expect(parsedInPf.inComparison).toBe(true);
    expect(parsed.data!.assets.find((a) => a.id === bench.id)!.inComparison).toBe(true);

    // شبیه‌سازی فایل Excel قدیمی (بدون ستون inComparison): باید بدون خطا خوانده شود
    const oldRows = toSheetRows();
    const oldAssets = oldRows['Assets'] as unknown[][];
    oldRows['Assets'] = oldAssets.map((row) => row.slice(0, -1));
    expect((oldAssets[0] as string[]).includes('inComparison')).toBe(true);
    expect((oldRows['Assets'][0] as string[]).includes('inComparison')).toBe(false);
    const parsedOld = parseExcelSheets(oldRows);
    expect(parsedOld.ok).toBe(true);
    expect(parsedOld.errors).toEqual([]);
    const oldInPf = parsedOld.data!.assets.find((a) => a.id === inPf.id)!;
    expect(oldInPf.inPortfolio).toBe(true);
    expect(oldInPf.inComparison).toBe(false);
    expect(isComparableAsset(oldInPf)).toBe(false);
    // نماد فقط-مقایسه در فایل قدیمی همچنان قابل مقایسه است
    const oldBench = parsedOld.data!.assets.find((a) => a.id === bench.id)!;
    expect(oldBench.inPortfolio).toBe(false);
    expect(isComparableAsset(oldBench)).toBe(true);
  });
});
