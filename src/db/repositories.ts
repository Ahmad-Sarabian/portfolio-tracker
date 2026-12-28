import { db, createTables, newId } from './db';
import {
  getMarketStatusValue,
  loadLedgerDataset,
  rebuildSnapshotsTx,
  setMarketStatus,
  syncDerivedCashEntriesTx,
} from './sync';
import { isValidISODate, todayTehran } from '@/core/calendar';
import { DEFAULT_PORTFOLIO_ID } from '@/core/constants';
import { Dec } from '@/core/decimal';
import { normalizeNumericInput } from '@/core/formatting';
import { replayLedger } from '@/core/financial/ledger';
import {
  validateAssetDraft,
  validateCashDraft,
  validateCorporateActionDraft,
  validateDataset,
  validateTransactionDraft,
  type AssetDraft,
  type CashDraft,
  type CorporateActionDraft,
  type TransactionDraft,
  type ValidationContext,
} from '@/core/validation';
import { isComparableAsset } from '@/core/types';
import type {
  Asset,
  AssetType,
  CashTransaction,
  CorporateAction,
  CurrencyUnit,
  DailyPortfolioHistory,
  IndexData,
  LedgerDataset,
  MarketData,
  MarketStatus,
  Portfolio,
  PriceAdjustment,
  Transaction,
} from '@/core/types';

export interface MutationResult<T = undefined> {
  ok: boolean;
  value?: T;
  errors: string[];
  warnings: string[];
}

function fail<T>(errors: string[], warnings: string[] = []): MutationResult<T> {
  return { ok: false, errors, warnings };
}

function ok<T>(value: T, warnings: string[] = []): MutationResult<T> {
  return { ok: true, value, errors: [], warnings };
}

function friendlyError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/QuotaExceeded/i.test(msg)) return 'فضای ذخیره‌سازی مرورگر پر شده است؛ داده‌ای ذخیره نشد.';
  return `خطای غیرمنتظره در ذخیره‌سازی: ${msg} (داده‌های قبلی دست‌نخورده باقی ماند)`;
}

/* ------------------------------------------------------------------ */
/*                          Portfolio & settings                       */
/* ------------------------------------------------------------------ */

export async function ensureInitialized(): Promise<Portfolio> {
  return db.transaction('rw', db.portfolios, async () => {
    const existing = await db.portfolios.get(DEFAULT_PORTFOLIO_ID);
    if (existing) return existing;
    const now = new Date().toISOString();
    const portfolio: Portfolio = {
      id: DEFAULT_PORTFOLIO_ID,
      name: 'پرتفوی من',
      createdAt: now,
      updatedAt: now,
      currency: 'IRR',
      settings: { displayUnit: 'IRT' },
    };
    await db.portfolios.put(portfolio);
    return portfolio;
  });
}

export async function updateDisplayUnit(portfolioId: string, unit: CurrencyUnit): Promise<MutationResult<Portfolio>> {
  if (unit !== 'IRR' && unit !== 'IRT') return fail(['واحد پول نمایشی نامعتبر است.']);
  try {
    return await db.transaction('rw', db.portfolios, async () => {
      const p = await db.portfolios.get(portfolioId);
      if (!p) return fail<Portfolio>(['پرتفوی یافت نشد.']);
      const next: Portfolio = { ...p, settings: { ...p.settings, displayUnit: unit }, updatedAt: new Date().toISOString() };
      await db.portfolios.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function updatePortfolioName(portfolioId: string, name: string): Promise<MutationResult<Portfolio>> {
  const trimmed = name.trim();
  if (!trimmed) return fail(['نام پرتفوی نمی‌تواند خالی باشد.']);
  if (trimmed.length > 60) return fail(['نام پرتفوی حداکثر ۶۰ نویسه می‌تواند باشد.']);
  try {
    return await db.transaction('rw', db.portfolios, async () => {
      const p = await db.portfolios.get(portfolioId);
      if (!p) return fail<Portfolio>(['پرتفوی یافت نشد.']);
      const next: Portfolio = { ...p, name: trimmed, updatedAt: new Date().toISOString() };
      await db.portfolios.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/* ------------------------------------------------------------------ */
/*                               Assets                                */
/* ------------------------------------------------------------------ */

export interface AssetSeed {
  instrumentId: string;
  symbol: string;
  name: string;
  assetType: AssetType;
  market: string;
  isin?: string | null;
  sector?: string | null;
}

/** افزودن دارایی (از جست‌وجوی TSETMC) به پرتفوی یا فهرست مقایسه */
export async function addAsset(seed: AssetSeed, opts: { inPortfolio: boolean }): Promise<MutationResult<Asset>> {
  try {
    return await db.transaction('rw', db.assets, async () => {
      const all = await db.assets.toArray();
      const now = new Date().toISOString();
      const existing = all.find((a) => a.instrumentId === seed.instrumentId);
      if (existing) {
        if (opts.inPortfolio && !existing.inPortfolio) {
          const next: Asset = { ...existing, inPortfolio: true, inComparison: false, updatedAt: now };
          await db.assets.put(next);
          return ok(next, ['این نماد از قبل در فهرست مقایسه بود و به پرتفوی منتقل شد.']);
        }
        if (!opts.inPortfolio && existing.inPortfolio) {
          // نماد داخل پرتفوی را می‌توان به فهرست مقایسه نیز افزود؛ نماد و معاملاتش دست‌نخورده می‌مانند.
          if (isComparableAsset(existing)) return ok(existing, ['این نماد از قبل هم در پرتفوی و هم در فهرست مقایسه وجود دارد.']);
          const next: Asset = { ...existing, inComparison: true, updatedAt: now };
          await db.assets.put(next);
          return ok(next, ['این نماد در پرتفوی شماست و به فهرست مقایسه نیز افزوده شد.']);
        }
        return ok(existing, ['این نماد از قبل در فهرست دارایی‌ها وجود دارد.']);
      }
      const draft: AssetDraft = {
        symbol: seed.symbol.trim(),
        name: seed.name.trim(),
        assetType: seed.assetType,
        market: seed.market.trim(),
        instrumentId: seed.instrumentId.trim(),
      };
      const v = validateAssetDraft(draft, all);
      if (!v.ok) return fail<Asset>(v.errors);
      const asset: Asset = {
        id: newId('as'),
        ...draft,
        lastPrice: null,
        lastPriceDate: null,
        inPortfolio: opts.inPortfolio,
        inComparison: !opts.inPortfolio,
        isin: seed.isin ?? null,
        sector: seed.sector ?? null,
        createdAt: now,
        updatedAt: now,
      };
      await db.assets.put(asset);
      return ok(asset);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function setAssetInPortfolio(assetId: string, inPortfolio: boolean): Promise<MutationResult<Asset>> {
  try {
    return await db.transaction('rw', db.assets, async () => {
      const a = await db.assets.get(assetId);
      if (!a) return fail<Asset>(['دارایی یافت نشد.']);
      const next = { ...a, inPortfolio, inComparison: !inPortfolio, updatedAt: new Date().toISOString() };
      await db.assets.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/** افزودن یک دارایی موجود (معمولاً نماد داخل پرتفوی) به فهرست مقایسهٔ عملکرد بدون تغییر در پرتفوی */
export async function addAssetToComparison(assetId: string): Promise<MutationResult<Asset>> {
  try {
    return await db.transaction('rw', db.assets, async () => {
      const a = await db.assets.get(assetId);
      if (!a) return fail<Asset>(['دارایی یافت نشد.']);
      if (isComparableAsset(a)) return ok(a);
      const next: Asset = { ...a, inComparison: true, updatedAt: new Date().toISOString() };
      await db.assets.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/** حذف دارایی از فهرست مقایسه؛ اگر نماد داخل پرتفوی باشد فقط از مقایسه کنار می‌رود و حذف نمی‌شود */
export async function removeAssetFromComparison(assetId: string): Promise<MutationResult<Asset>> {
  try {
    return await db.transaction('rw', db.assets, async () => {
      const a = await db.assets.get(assetId);
      if (!a) return fail<Asset>(['دارایی یافت نشد.']);
      const next: Asset = { ...a, inComparison: false, updatedAt: new Date().toISOString() };
      await db.assets.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/** ذخیرهٔ اطلاعات تکمیلی مرجع نماد (صنعت و ISIN) که از TSETMC دریافت می‌شود */
export async function updateAssetProfile(
  assetId: string,
  profile: { sector?: string | null; isin?: string | null },
): Promise<MutationResult<Asset>> {
  try {
    return await db.transaction('rw', db.assets, async () => {
      const a = await db.assets.get(assetId);
      if (!a) return fail<Asset>(['دارایی یافت نشد.']);
      const sector = profile.sector?.trim() || a.sector;
      const isin = profile.isin?.trim() || a.isin;
      if (sector === a.sector && isin === a.isin) return ok(a);
      const next: Asset = { ...a, sector, isin, updatedAt: new Date().toISOString() };
      await db.assets.put(next);
      return ok(next);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/** حذف دارایی فقط وقتی هیچ معامله یا رویداد شرکتی به آن ارجاع نداده است */
export async function deleteAssetIfUnused(assetId: string): Promise<MutationResult<undefined>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const [txs, cas] = await Promise.all([
        db.transactions.where('assetId').equals(assetId).count(),
        db.corporateActions.where('assetId').equals(assetId).count(),
      ]);
      if (txs > 0 || cas > 0) {
        return fail<undefined>(['این نماد معامله یا رویداد شرکتی ثبت‌شده دارد و قابل حذف نیست؛ ابتدا معاملات آن را حذف یا ویرایش کنید.']);
      }
      const allCas = await db.corporateActions.toArray();
      if (allCas.some((c) => c.newAssetId === assetId)) {
        return fail<undefined>(['این نماد مقصد یک رویداد «تغییر نماد» است و قابل حذف نیست.']);
      }
      const asset = await db.assets.get(assetId);
      if (!asset) return fail<undefined>(['دارایی یافت نشد.']);
      await db.marketData.where('assetId').equals(assetId).delete();
      await db.priceAdjustments.where('assetId').equals(assetId).delete();
      await db.assets.delete(assetId);
      await rebuildSnapshotsTx(DEFAULT_PORTFOLIO_ID);
      return ok(undefined);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/* ------------------------------------------------------------------ */
/*                            Transactions                             */
/* ------------------------------------------------------------------ */

export async function addTransaction(draft: TransactionDraft): Promise<MutationResult<Transaction>> {
  const id = newId('tx');
  return saveTransaction({ ...draft, id }, null);
}

export async function updateTransaction(id: string, draft: TransactionDraft): Promise<MutationResult<Transaction>> {
  return saveTransaction({ ...draft, id }, id);
}

async function saveTransaction(draft: TransactionDraft, existingId: string | null): Promise<MutationResult<Transaction>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const dataset = await loadLedgerDataset(draft.portfolioId);
      const assets = await db.assets.toArray();
      const ctx: ValidationContext = { assetsById: new Map(assets.map((a) => [a.id, a])), today: todayTehran(), existing: dataset };
      let oldDate: string | null = null;
      if (existingId) {
        const old = dataset.transactions.find((t) => t.id === existingId);
        if (!old) return fail<Transaction>(['معامله برای ویرایش یافت نشد.']);
        oldDate = old.transactionDate;
      }
      const res = validateTransactionDraft(draft, ctx);
      if (!res.ok || !res.normalized) return fail<Transaction>(res.errors, res.warnings);
      await db.transactions.put(res.normalized);
      await syncDerivedCashEntriesTx(draft.portfolioId);
      const dirtyFrom = oldDate && oldDate < res.normalized.transactionDate ? oldDate : res.normalized.transactionDate;
      await rebuildSnapshotsTx(draft.portfolioId, { dirtyFrom });
      return ok(res.normalized, res.warnings);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function deleteTransaction(id: string): Promise<MutationResult<undefined>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const tx = await db.transactions.get(id);
      if (!tx) return fail<undefined>(['معامله یافت نشد.']);
      const dataset = await loadLedgerDataset(tx.portfolioId);
      const assets = await db.assets.toArray();
      const assetsById = new Map(assets.map((a) => [a.id, a]));
      const candidate: LedgerDataset = { ...dataset, transactions: dataset.transactions.filter((t) => t.id !== id) };
      const check = validateDataset(candidate, assetsById);
      if (!check.ok) {
        return fail<undefined>([
          'حذف این معامله باعث نامعتبر شدن معاملات بعدی می‌شود (فروش بیشتر از موجودی). ابتدا معاملات وابسته را ویرایش یا حذف کنید:',
          ...check.errors,
        ]);
      }
      await db.transactions.delete(id);
      await syncDerivedCashEntriesTx(tx.portfolioId);
      await rebuildSnapshotsTx(tx.portfolioId, { dirtyFrom: tx.transactionDate });
      return ok(undefined);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/* ------------------------------------------------------------------ */
/*                           Manual cash                               */
/* ------------------------------------------------------------------ */

export async function addManualCash(draft: CashDraft): Promise<MutationResult<CashTransaction>> {
  return saveManualCash({ ...draft, id: newId('cash') }, null);
}

export async function updateManualCash(id: string, draft: CashDraft): Promise<MutationResult<CashTransaction>> {
  return saveManualCash({ ...draft, id }, id);
}

async function saveManualCash(draft: CashDraft, existingId: string | null): Promise<MutationResult<CashTransaction>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const dataset = await loadLedgerDataset(draft.portfolioId);
      const assets = await db.assets.toArray();
      const existing = existingId ? dataset.cashTransactions.find((c) => c.id === existingId) : null;
      if (existingId) {
        if (!existing) return fail<CashTransaction>(['گردش نقدی برای ویرایش یافت نشد.']);
        if (existing.relatedTransactionId || existing.relatedCorporateActionId) {
          return fail<CashTransaction>([
            'این گردش نقدی به‌صورت خودکار از یک معامله یا رویداد شرکتی ساخته شده و فقط از همان طریق قابل ویرایش است.',
          ]);
        }
      }
      const ctx: ValidationContext = { assetsById: new Map(assets.map((a) => [a.id, a])), today: todayTehran(), existing: dataset };
      const res = validateCashDraft({ ...draft, id: draft.id ?? '' }, ctx);
      if (!res.ok || !res.normalized) return fail<CashTransaction>(res.errors, res.warnings);
      // بررسی همهٔ برداشت‌های بعدی پس از این تغییر
      const candidate: LedgerDataset = {
        ...dataset,
        cashTransactions: dataset.cashTransactions.filter((c) => c.id !== res.normalized!.id).concat([
          {
            ...res.normalized,
            createdAt: existing?.createdAt ?? res.normalized!.createdAt,
            updatedAt: new Date().toISOString(),
          },
        ]),
      };
      const fundingErrors = checkWithdrawalsFunded(candidate);
      if (fundingErrors.length > 0) return fail<CashTransaction>(fundingErrors, res.warnings);

      const stored: CashTransaction = {
        ...res.normalized,
        createdAt: existing?.createdAt ?? res.normalized.createdAt,
      };
      await db.cashTransactions.put(stored);
      const dirtyFrom = existing && existing.date < stored.date ? existing.date : stored.date;
      await rebuildSnapshotsTx(draft.portfolioId, { dirtyFrom });
      return ok(stored, res.warnings);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function deleteManualCash(id: string): Promise<MutationResult<undefined>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const ct = await db.cashTransactions.get(id);
      if (!ct) return fail<undefined>(['گردش نقدی یافت نشد.']);
      if (ct.relatedTransactionId || ct.relatedCorporateActionId) {
        return fail<undefined>([
          'این گردش نقدی به‌صورت خودکار از یک معامله یا رویداد شرکتی ساخته شده و فقط با حذف/ویرایش همان معامله یا رویداد حذف می‌شود.',
        ]);
      }
      const dataset = await loadLedgerDataset(ct.portfolioId);
      const candidate: LedgerDataset = { ...dataset, cashTransactions: dataset.cashTransactions.filter((c) => c.id !== id) };
      const fundingErrors = checkWithdrawalsFunded(candidate);
      if (fundingErrors.length > 0) return fail<undefined>(fundingErrors);
      await db.cashTransactions.delete(id);
      await rebuildSnapshotsTx(ct.portfolioId, { dirtyFrom: ct.date });
      return ok(undefined);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

function checkWithdrawalsFunded(dataset: LedgerDataset): string[] {
  const errors: string[] = [];
  const withdrawDates = Array.from(
    new Set(
      dataset.cashTransactions
        .filter((c) => c.transactionType === 'withdrawal' && !c.relatedTransactionId && !c.relatedCorporateActionId)
        .map((c) => c.date),
    ),
  ).sort();
  for (const d of withdrawDates) {
    const bal = replayLedger(dataset, { throughDate: d }).cash;
    if (bal.lessThan(0)) {
      errors.push(`با این تغییر، موجودی نقد در تاریخ ${d} برای برداشت کافی نخواهد بود.`);
      break;
    }
  }
  return errors;
}

/* ------------------------------------------------------------------ */
/*                         Corporate actions                           */
/* ------------------------------------------------------------------ */

export async function addCorporateAction(draft: CorporateActionDraft): Promise<MutationResult<CorporateAction>> {
  return saveCorporateAction({ ...draft, id: newId('ca') }, null);
}

export async function updateCorporateAction(id: string, draft: CorporateActionDraft): Promise<MutationResult<CorporateAction>> {
  return saveCorporateAction({ ...draft, id }, id);
}

async function saveCorporateAction(draft: CorporateActionDraft, existingId: string | null): Promise<MutationResult<CorporateAction>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const dataset = await loadLedgerDataset(draft.portfolioId);
      const assets = await db.assets.toArray();
      const ctx: ValidationContext = { assetsById: new Map(assets.map((a) => [a.id, a])), today: todayTehran(), existing: dataset };
      let oldDate: string | null = null;
      if (existingId) {
        const old = dataset.corporateActions.find((c) => c.id === existingId);
        if (!old) return fail<CorporateAction>(['رویداد شرکتی برای ویرایش یافت نشد.']);
        oldDate = old.date;
      }
      const res = validateCorporateActionDraft(draft, ctx);
      if (!res.ok || !res.normalized) return fail<CorporateAction>(res.errors, res.warnings);
      await db.corporateActions.put(res.normalized);
      await syncDerivedCashEntriesTx(draft.portfolioId);
      const dirtyFrom = oldDate && oldDate < res.normalized.date ? oldDate : res.normalized.date;
      await rebuildSnapshotsTx(draft.portfolioId, { dirtyFrom });
      return ok(res.normalized, res.warnings);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function deleteCorporateAction(id: string): Promise<MutationResult<undefined>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const ca = await db.corporateActions.get(id);
      if (!ca) return fail<undefined>(['رویداد شرکتی یافت نشد.']);
      const dataset = await loadLedgerDataset(ca.portfolioId);
      const assets = await db.assets.toArray();
      const candidate: LedgerDataset = {
        ...dataset,
        corporateActions: dataset.corporateActions.filter((c) => c.id !== id),
      };
      const check = validateDataset(candidate, new Map(assets.map((a) => [a.id, a])));
      if (!check.ok) {
        return fail<undefined>([
          'حذف این رویداد باعث نامعتبر شدن معاملات بعدی می‌شود. ابتدا معاملات وابسته را ویرایش یا حذف کنید:',
          ...check.errors,
        ]);
      }
      await db.corporateActions.delete(id);
      await syncDerivedCashEntriesTx(ca.portfolioId);
      await rebuildSnapshotsTx(ca.portfolioId, { dirtyFrom: ca.date });
      return ok(undefined);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/* ------------------------------------------------------------------ */
/*                            Market data                              */
/* ------------------------------------------------------------------ */

export async function saveManualPrice(
  assetId: string,
  date: string,
  closingPriceRaw: string,
  lastPriceRaw?: string,
): Promise<MutationResult<MarketData>> {
  const errors: string[] = [];
  if (!isValidISODate(date)) errors.push('تاریخ قیمت نامعتبر است.');
  else if (date > todayTehran()) errors.push('تاریخ قیمت نمی‌تواند در آینده باشد.');
  let closing: string;
  try {
    const c = normalizeNumericInput(closingPriceRaw);
    const d = Dec(c);
    if (!d.isFinite() || d.lessThanOrEqualTo(0)) throw new Error('bad');
    closing = d.toFixed();
  } catch {
    errors.push('قیمت پایانی باید عددی مثبت باشد (به ریال).');
    closing = '';
  }
  let last: string = closing;
  if (lastPriceRaw !== undefined && lastPriceRaw.trim() !== '') {
    try {
      const l = normalizeNumericInput(lastPriceRaw);
      const d = Dec(l);
      if (!d.isFinite() || d.lessThanOrEqualTo(0)) throw new Error('bad');
      last = d.toFixed();
    } catch {
      errors.push('آخرین قیمت معامله باید عددی مثبت باشد (به ریال).');
    }
  }
  if (errors.length > 0) return fail(errors);
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const asset = await db.assets.get(assetId);
      if (!asset) return fail<MarketData>(['دارایی یافت نشد.']);
      if (!asset.inPortfolio) return fail<MarketData>(['ثبت قیمت دستی فقط برای دارایی‌های پرتفوی مجاز است.']);
      const now = new Date().toISOString();
      const row: MarketData = {
        id: `${assetId}:${date}`,
        assetId,
        date,
        closingPrice: closing,
        lastPrice: last,
        nav: null,
        source: 'manual',
        updatedAt: now,
      };
      await db.marketData.put(row);
      await db.assets.put({ ...asset, lastPrice: last, lastPriceDate: date, updatedAt: now });
      await rebuildSnapshotsTx(DEFAULT_PORTFOLIO_ID);
      return ok(row);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export interface MarketRefreshPayload {
  quotes: Array<{ assetId: string; date: string; closingPrice: string; lastPrice: string | null; nav: string | null }>;
  historyRows: Array<{ assetId: string; date: string; closingPrice: string; lastPrice: string | null; nav: string | null }>;
  indexRows: Array<{ code: string; name: string; date: string; value: string }>;
  adjustments: Array<{ assetId: string; date: string; adjustedClosing: string; rawClosing: string }>;
  /** فهرست دارایی‌هایی که تعدیل‌های قبلی‌شان پیش از درج داده‌های جدید پاک می‌شود */
  adjustmentsReplacedAssets?: string[];
  /** assetId → آخرین تاریخی که تاریخچهٔ روزانهٔ آن از TSETMC دریافت شده است */
  historyStatus?: Record<string, string>;
  status: MarketStatus;
  portfolioId?: string;
}

/** ذخیرهٔ داده‌های دریافتی از TSETMC و بازمحاسبهٔ تاریخچه */
export async function applyMarketRefresh(payload: MarketRefreshPayload): Promise<MutationResult<{ savedRows: number }>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const now = new Date().toISOString();
      const rowMap = new Map<string, MarketData>();
      for (const q of payload.quotes) {
        rowMap.set(`${q.assetId}:${q.date}`, {
          id: `${q.assetId}:${q.date}`,
          assetId: q.assetId,
          date: q.date,
          closingPrice: q.closingPrice,
          lastPrice: q.lastPrice,
          nav: q.nav,
          source: 'tsetmc',
          updatedAt: now,
        });
      }
      for (const h of payload.historyRows) {
        const key = `${h.assetId}:${h.date}`;
        if (rowMap.has(key)) continue; // قیمت لحظه‌ای/امروز اولویت دارد
        rowMap.set(key, {
          id: key,
          assetId: h.assetId,
          date: h.date,
          closingPrice: h.closingPrice,
          lastPrice: h.lastPrice,
          nav: h.nav,
          source: 'tsetmc',
          updatedAt: now,
        });
      }
      if (rowMap.size > 0) await db.marketData.bulkPut(Array.from(rowMap.values()));

      for (const q of payload.quotes) {
        const asset = await db.assets.get(q.assetId);
        if (!asset) continue;
        await db.assets.put({ ...asset, lastPrice: q.lastPrice ?? q.closingPrice, lastPriceDate: q.date, updatedAt: now });
      }

      if (payload.indexRows.length > 0) {
        const idxRows: IndexData[] = payload.indexRows.map((r) => ({
          id: `${r.code}:${r.date}`,
          code: r.code,
          name: r.name,
          date: r.date,
          value: r.value,
          source: 'tsetmc',
          updatedAt: now,
        }));
        await db.indexData.bulkPut(idxRows);
      }

      for (const assetId of payload.adjustmentsReplacedAssets ?? []) {
        await db.priceAdjustments.where('assetId').equals(assetId).delete();
      }
      if (payload.adjustments.length > 0) {
        const adjRows: PriceAdjustment[] = payload.adjustments.map((a) => ({
          id: `${a.assetId}:${a.date}`,
          assetId: a.assetId,
          date: a.date,
          adjustedClosing: a.adjustedClosing,
          rawClosing: a.rawClosing,
          updatedAt: now,
        }));
        await db.priceAdjustments.bulkPut(adjRows);
      }

      if (payload.historyStatus && Object.keys(payload.historyStatus).length > 0) {
        const prevRow = await db.meta.get('historyStatus');
        const prev = (prevRow?.value as Record<string, string> | undefined) ?? {};
        await db.meta.put({ key: 'historyStatus', value: { ...prev, ...payload.historyStatus } });
      }

      await setMarketStatus(payload.status);
      const portfolioId = payload.portfolioId ?? DEFAULT_PORTFOLIO_ID;
      await rebuildSnapshotsTx(portfolioId);
      return ok({ savedRows: rowMap.size });
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

/** ذخیرهٔ قیمت‌های واردشده از فایل بازار (CSV) */
export async function importMarketPricesFromFile(
  prices: Array<{ assetId: string; date: string; closingPrice: string; lastPrice: string | null }>,
): Promise<MutationResult<{ count: number }>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const now = new Date().toISOString();
      const rows: MarketData[] = [];
      let latestByAsset = new Map<string, { date: string; closingPrice: string; lastPrice: string | null }>();
      for (const p of prices) {
        rows.push({
          id: `${p.assetId}:${p.date}`,
          assetId: p.assetId,
          date: p.date,
          closingPrice: p.closingPrice,
          lastPrice: p.lastPrice,
          nav: null,
          source: 'file',
          updatedAt: now,
        });
        const prev = latestByAsset.get(p.assetId);
        if (!prev || p.date > prev.date) latestByAsset.set(p.assetId, p);
      }
      // حذف تکراری‌ها بر اساس شناسه
      const unique = new Map(rows.map((r) => [r.id, r]));
      await db.marketData.bulkPut(Array.from(unique.values()));
      for (const [assetId, latest] of latestByAsset) {
        const asset = await db.assets.get(assetId);
        if (!asset) continue;
        if (asset.lastPriceDate && asset.lastPriceDate > latest.date) continue;
        await db.assets.put({
          ...asset,
          lastPrice: latest.lastPrice ?? latest.closingPrice,
          lastPriceDate: latest.date,
          updatedAt: now,
        });
      }
      await rebuildSnapshotsTx(DEFAULT_PORTFOLIO_ID);
      return ok({ count: unique.size });
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function saveMarketStatusOnly(status: MarketStatus): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    await setMarketStatus(status);
  });
}

export async function getMarketStatus(): Promise<MarketStatus> {
  const s = await getMarketStatusValue();
  return (
    s ?? {
      lastMarketDate: null,
      fetchedAt: null,
      source: 'TSETMC',
      lastError: null,
      indexStatus: {},
    }
  );
}

export async function getLatestPricesByAsset(): Promise<Map<string, MarketData>> {
  const assets = await db.assets.toArray();
  const out = new Map<string, MarketData>();
  await Promise.all(
    assets.map(async (a) => {
      const row = await db.marketData
        .where('[assetId+date]')
        .between([a.id, ''], [a.id, '\uffff'])
        .last();
      if (row) out.set(a.id, row);
    }),
  );
  return out;
}

/* ------------------------------------------------------------------ */
/*                       History maintenance ops                       */
/* ------------------------------------------------------------------ */

export async function recomputeHistory(portfolioId: string = DEFAULT_PORTFOLIO_ID): Promise<MutationResult<{ changed: number; lastDate: string | null }>> {
  try {
    return await db.transaction('rw', createTables('ledger'), async () => {
      const r = await rebuildSnapshotsTx(portfolioId, { dirtyFrom: '0000-01-01' });
      return ok({ changed: r.changedCount, lastDate: r.lastDate });
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function getDirtySnapshotCount(portfolioId: string = DEFAULT_PORTFOLIO_ID): Promise<number> {
  const rows = await db.dailyHistory.where('portfolioId').equals(portfolioId).toArray();
  return rows.filter((s) => s.dirty).length;
}

/* ------------------------------------------------------------------ */
/*                         Local data deletion                         */
/* ------------------------------------------------------------------ */

export async function clearAllLocalData(): Promise<MutationResult<Portfolio>> {
  try {
    return await db.transaction('rw', createTables('all'), async () => {
      const tables = createTables('all');
      for (const t of tables) {
        await t.clear();
      }
      const now = new Date().toISOString();
      const portfolio: Portfolio = {
        id: DEFAULT_PORTFOLIO_ID,
        name: 'پرتفوی من',
        createdAt: now,
        updatedAt: now,
        currency: 'IRR',
        settings: { displayUnit: 'IRT' },
      };
      await db.portfolios.put(portfolio);
      return ok(portfolio);
    });
  } catch (e) {
    return fail([friendlyError(e)]);
  }
}

export async function getTableCounts(): Promise<Record<string, number>> {
  const tables: Array<[string, () => Promise<number>]> = [
    ['portfolios', () => db.portfolios.count()],
    ['assets', () => db.assets.count()],
    ['transactions', () => db.transactions.count()],
    ['cashTransactions', () => db.cashTransactions.count()],
    ['corporateActions', () => db.corporateActions.count()],
    ['dailyHistory', () => db.dailyHistory.count()],
    ['marketData', () => db.marketData.count()],
    ['indexData', () => db.indexData.count()],
    ['priceAdjustments', () => db.priceAdjustments.count()],
  ];
  const entries = await Promise.all(tables.map(async ([name, fn]) => [name, await fn()] as const));
  return Object.fromEntries(entries);
}

export type { DailyPortfolioHistory };
