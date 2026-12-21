import type Decimal from 'decimal.js';
import { Dec } from './decimal';
import { normalizeNumericInput } from './formatting';
import { isValidISODate } from './calendar';
import type {
  Asset,
  CorporateAction,
  CorporateActionType,
  LedgerDataset,
  ManualCashType,
  Transaction,
  TransactionType,
} from './types';
import { MANUAL_CASH_TYPES } from './constants';
import { replayLedger, type LedgerIssue } from './financial/ledger';

/**
 * اعتبارسنجی ورودی‌ها و یکپارچگی دفتر کل.
 * همهٔ قواعد به‌صورت تابع خالص (بدون وابستگی به UI یا دیتابیس) پیاده شده‌اند تا قبل از هر نوشتن در دیتابیس
 * اجرا شوند و از ثبت ناقص یا تکراری جلوگیری کنند.
 */

export interface ValidationOutcome {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface TransactionDraft {
  id?: string;
  portfolioId: string;
  assetId: string;
  transactionType: TransactionType;
  quantity: string;
  price: string;
  commission: string;
  transactionDate: string;
  description?: string;
}

export interface CashDraft {
  id?: string;
  portfolioId: string;
  transactionType: ManualCashType;
  /** مبلغ: برای واریز/برداشت/سود نقدی قدر مطلق مثبت؛ برای موجودی اولیه علامت‌دار */
  amount: string;
  date: string;
  description?: string;
}

export interface CorporateActionDraft {
  id?: string;
  portfolioId: string;
  assetId: string;
  actionType: CorporateActionType;
  date: string;
  ratio?: string | null;
  dividendPerShare?: string | null;
  subscriptionPrice?: string | null;
  newAssetId?: string | null;
  newSymbol?: string | null;
  newName?: string | null;
  newInstrumentId?: string | null;
  description?: string;
}

export interface ValidationContext {
  assetsById: Map<string, Asset>;
  today: string;
  existing?: LedgerDataset;
}

function tryPositive(raw: string | undefined | null): Decimal | null {
  if (raw === undefined || raw === null) return null;
  const cleaned = normalizeNumericInput(raw);
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  try {
    const d = Dec(cleaned);
    if (!d.isFinite()) return null;
    return d;
  } catch {
    return null;
  }
}

function hasAtMostDecimals(d: Decimal, dp: number): boolean {
  const s = d.toFixed();
  if (!s.includes('.')) return true;
  return s.split('.')[1].length <= dp;
}

function describeIssue(issue: LedgerIssue, assetsById: Map<string, Asset>): string {
  const symbol = issue.assetId ? assetsById.get(issue.assetId)?.symbol ?? '' : '';
  const where = [issue.date, symbol].filter(Boolean).join(' — ');
  switch (issue.code) {
    case 'oversell':
      return `${where ? `[${where}] ` : ''}${issue.message}`;
    case 'invalid_transaction':
      return `${where ? `[${where}] ` : ''}معامله نامعتبر است: ${issue.message}`;
    case 'invalid_corporate_action':
      return `${where ? `[${where}] ` : ''}رویداد شرکتی نامعتبر است: ${issue.message}`;
    case 'invalid_cash_transaction':
      return `${where ? `[${where}] ` : ''}گردش نقدی نامعتبر است: ${issue.message}`;
    case 'invalid_symbol_change':
      return `${where ? `[${where}] ` : ''}${issue.message}`;
    default:
      return `${where ? `[${where}] ` : ''}${issue.message}`;
  }
}

/** اعتبارسنجی کل مجموعهٔ رویدادها با بازپخش دفتر کل */
export function validateDataset(dataset: LedgerDataset, assetsById: Map<string, Asset>): ValidationOutcome {
  const state = replayLedger(dataset);
  const errors = state.issues.map((i) => describeIssue(i, assetsById));
  return { ok: errors.length === 0, errors, warnings: [] };
}

function withCandidateTransaction(ctx: ValidationContext, draft: TransactionDraft, normalized: Transaction): LedgerDataset {
  const base = ctx.existing ?? { transactions: [], cashTransactions: [], corporateActions: [] };
  const transactions = base.transactions.filter((t) => t.id !== normalized.id).concat([normalized]);
  return { transactions, cashTransactions: base.cashTransactions, corporateActions: base.corporateActions };
}

export function validateTransactionDraft(draft: TransactionDraft, ctx: ValidationContext): ValidationOutcome & { normalized?: Transaction } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const asset = ctx.assetsById.get(draft.assetId);
  if (!asset) errors.push('نماد انتخاب‌شده در فهرست دارایی‌ها یافت نشد.');
  else if (!asset.inPortfolio) errors.push('این نماد فقط برای مقایسه افزوده شده و در پرتفوی نیست.');

  if (draft.transactionType !== 'buy' && draft.transactionType !== 'sell') errors.push('نوع معامله نامعتبر است.');

  if (!isValidISODate(draft.transactionDate)) errors.push('تاریخ معامله نامعتبر است.');
  else if (draft.transactionDate > ctx.today) errors.push('تاریخ معامله نمی‌تواند در آینده باشد.');

  const qty = tryPositive(draft.quantity);
  const price = tryPositive(draft.price);
  const commRaw = normalizeNumericInput(draft.commission || '0');
  const comm = commRaw === '' ? Dec(0) : tryPositive(commRaw);

  if (qty === null || qty.lessThanOrEqualTo(0)) errors.push('تعداد باید عددی مثبت باشد.');
  else if (!qty.isInteger()) errors.push('تعداد سهم/واحد باید عدد صحیح باشد.');
  else if (!hasAtMostDecimals(qty, 0)) errors.push('تعداد باید عدد صحیح باشد.');

  if (price === null || price.lessThanOrEqualTo(0)) errors.push('قیمت هر واحد باید عددی مثبت باشد.');
  else if (!hasAtMostDecimals(price, 2)) errors.push('قیمت هر واحد حداکثر دو رقم اعشار می‌تواند داشته باشد.');

  if (comm === null || comm.lessThan(0)) errors.push('کارمزد نمی‌تواند منفی یا نامعتبر باشد.');
  else if (!hasAtMostDecimals(comm, 2)) errors.push('کارمزد حداکثر دو رقم اعشار می‌تواند داشته باشد.');

  if ((draft.description ?? '').length > 500) errors.push('توضیحات حداکثر ۵۰۰ نویسه می‌تواند باشد.');

  if (errors.length > 0 || qty === null || price === null || comm === null) {
    return { ok: false, errors, warnings };
  }

  const now = new Date().toISOString();
  const existing = ctx.existing?.transactions.find((t) => t.id === draft.id);
  const normalized: Transaction = {
    id: draft.id ?? '',
    portfolioId: draft.portfolioId,
    assetId: draft.assetId,
    transactionType: draft.transactionType,
    quantity: qty.toFixed(),
    price: price.toFixed(),
    commission: comm.toFixed(),
    transactionDate: draft.transactionDate,
    description: (draft.description ?? '').trim(),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const candidate = withCandidateTransaction(ctx, draft, normalized);
  const state = replayLedger(candidate);
  const issues = state.issues.filter((i) => i.entityId === normalized.id || i.code === 'oversell');
  if (issues.length > 0) {
    return {
      ok: false,
      errors: issues.map((i) => describeIssue(i, ctx.assetsById)),
      warnings,
    };
  }

  if (draft.transactionType === 'sell' && asset) {
    // بررسی: آیا با این تغییر، فروش‌های بعدی همچنان معتبر می‌مانند؟ (موتور oversell را در هر جای زنجیره گزارش می‌کند)
    // اعتبارسنجی افت موجودی نقد در فروش انجام نمی‌شود؛ موجودی نقد منفی فقط هشدار است.
  }
  if (state.cash.lessThan(0)) {
    warnings.push('با ثبت این معامله موجودی نقد منفی می‌شود؛ واریز وجه را فراموش نکنید.');
  }

  return { ok: true, errors: [], warnings, normalized };
}

export function validateCashDraft(draft: CashDraft, ctx: ValidationContext): ValidationOutcome & { normalized?: CashTransaction_ } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!MANUAL_CASH_TYPES.includes(draft.transactionType)) {
    errors.push('نوع گردش نقدی دستی نامعتبر است.');
  }
  if (!isValidISODate(draft.date)) errors.push('تاریخ نامعتبر است.');
  else if (draft.date > ctx.today) errors.push('تاریخ نمی‌تواند در آینده باشد.');

  const amount = tryPositive(draft.amount);
  if (amount === null) errors.push('مبلغ را به‌صورت عددی وارد کنید.');
  else if (amount.isZero() && draft.transactionType !== 'initial_balance') errors.push('مبلغ باید بزرگ‌تر از صفر باشد.');
  else if (draft.transactionType !== 'initial_balance' && amount.lessThan(0)) errors.push('مبلغ باید مثبت باشد.');
  else if (!hasAtMostDecimals(amount.abs(), 2)) errors.push('مبلغ حداکثر دو رقم اعشار می‌تواند داشته باشد.');

  if ((draft.description ?? '').length > 500) errors.push('توضیحات حداکثر ۵۰۰ نویسه می‌تواند باشد.');

  if (errors.length > 0 || amount === null) return { ok: false, errors, warnings };

  let signed: Decimal;
  if (draft.transactionType === 'withdrawal') signed = amount.abs().negated();
  else if (draft.transactionType === 'initial_balance') signed = amount;
  else signed = amount.abs();

  if (draft.transactionType === 'initial_balance' && signed.isZero()) {
    errors.push('مبلغ موجودی اولیه نباید صفر باشد.');
    return { ok: false, errors, warnings };
  }

  const now = new Date().toISOString();
  const base = ctx.existing ?? { transactions: [], cashTransactions: [], corporateActions: [] };
  const id = draft.id ?? '';
  const existingCt = base.cashTransactions.find((c) => c.id === id);
  const normalized: CashTransaction_ = {
    id,
    portfolioId: draft.portfolioId,
    transactionType: draft.transactionType,
    amount: signed.toFixed(),
    date: draft.date,
    description: (draft.description ?? '').trim(),
    relatedTransactionId: null,
    relatedCorporateActionId: null,
    createdAt: existingCt?.createdAt ?? now,
    updatedAt: now,
  };
  const cashTransactions = base.cashTransactions.filter((c) => c.id !== id).concat([normalized]);
  const candidate: LedgerDataset = { transactions: base.transactions, cashTransactions, corporateActions: base.corporateActions };

  // همهٔ برداشت‌ها باید موجودی نقد کافی در پایان روز خود داشته باشند
  const withdrawDates = candidate.cashTransactions
    .filter((c) => c.transactionType === 'withdrawal' && !c.relatedTransactionId && !c.relatedCorporateActionId)
    .map((c) => c.date)
    .sort();
  for (const d of withdrawDates) {
    const bal = replayLedger(candidate, { throughDate: d }).cash;
    if (bal.lessThan(0)) {
      errors.push(`موجودی نقد در تاریخ ${d} برای این برداشت کافی نیست (کسری: ${bal.abs().toFixed()} ریال).`);
      break;
    }
  }

  if (errors.length > 0) return { ok: false, errors, warnings };
  if (replayLedger(candidate).cash.lessThan(0)) {
    warnings.push('موجودی نقد پرتفوی منفی است؛ واریز وجه ثبت کنید.');
  }
  return { ok: true, errors: [], warnings, normalized };
}

type CashTransaction_ = LedgerDataset['cashTransactions'][number];

export function validateCorporateActionDraft(
  draft: CorporateActionDraft,
  ctx: ValidationContext,
): ValidationOutcome & { normalized?: CorporateAction } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const asset = ctx.assetsById.get(draft.assetId);
  if (!asset) errors.push('نماد انتخاب‌شده یافت نشد.');
  else if (!asset.inPortfolio) errors.push('این نماد فقط برای مقایسه افزوده شده و در پرتفوی نیست.');
  if (!isValidISODate(draft.date)) errors.push('تاریخ رویداد نامعتبر است.');
  else if (draft.date > ctx.today) errors.push('تاریخ رویداد نمی‌تواند در آینده باشد.');
  if ((draft.description ?? '').length > 500) errors.push('توضیحات حداکثر ۵۰۰ نویسه می‌تواند باشد.');

  let ratio: Decimal | null = null;
  let dps: Decimal | null = null;
  let subPrice: Decimal | null = null;

  switch (draft.actionType) {
    case 'bonus_shares': {
      ratio = tryPositive(draft.ratio);
      if (ratio === null || ratio.lessThanOrEqualTo(0)) errors.push('نسبت سهام جایزه (به ازای هر سهم موجود) باید عددی مثبت باشد؛ مثلاً ۰٫۲ برای ۲۰٪.');
      else if (!hasAtMostDecimals(ratio, 6)) errors.push('نسبت حداکثر ۶ رقم اعشار می‌تواند داشته باشد.');
      break;
    }
    case 'capital_increase': {
      ratio = tryPositive(draft.ratio);
      if (ratio === null || ratio.lessThanOrEqualTo(0)) errors.push('نسبت افزایش سرمایه (سهم جدید به ازای هر سهم موجود) باید عددی مثبت باشد؛ مثلاً ۰٫۳ برای ۳۰٪.');
      else if (!hasAtMostDecimals(ratio, 6)) errors.push('نسبت حداکثر ۶ رقم اعشار می‌تواند داشته باشد.');
      const sp = (draft.subscriptionPrice ?? '').trim();
      subPrice = sp === '' ? Dec(0) : tryPositive(sp);
      if (subPrice === null || subPrice.lessThan(0)) errors.push('مبلغ پرداختی به ازای هر سهم جدید نامعتبر است (برای افزایش سرمایهٔ رایگان خالی یا صفر بگذارید).');
      break;
    }
    case 'stock_split': {
      ratio = tryPositive(draft.ratio);
      if (ratio === null || ratio.lessThanOrEqualTo(0)) errors.push('ضریب تجزیه/تجمیع باید عددی مثبت باشد (تجزیه بزرگ‌تر از ۱، تجمیع کوچک‌تر از ۱).');
      else if (ratio.equals(1)) errors.push('ضریب تجزیه/تجمیع نباید ۱ باشد.');
      else if (!hasAtMostDecimals(ratio, 6)) errors.push('ضریب حداکثر ۶ رقم اعشار می‌تواند داشته باشد.');
      break;
    }
    case 'cash_dividend': {
      dps = tryPositive(draft.dividendPerShare);
      if (dps === null || dps.lessThanOrEqualTo(0)) errors.push('مبلغ سود نقدی به ازای هر سهم باید عددی مثبت باشد.');
      else if (!hasAtMostDecimals(dps, 2)) errors.push('مبلغ سود نقدی حداکثر دو رقم اعشار می‌تواند داشته باشد.');
      break;
    }
    case 'symbol_change': {
      if (!draft.newAssetId) errors.push('نماد جدید مشخص نشده است.');
      else if (draft.newAssetId === draft.assetId) errors.push('نماد جدید با نماد فعلی یکسان است.');
      else if (!ctx.assetsById.has(draft.newAssetId)) errors.push('دارایی نماد جدید یافت نشد.');
      break;
    }
    default:
      errors.push('نوع رویداد شرکتی نامعتبر است.');
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  const now = new Date().toISOString();
  const base = ctx.existing ?? { transactions: [], cashTransactions: [], corporateActions: [] };
  const existingCa = base.corporateActions.find((c) => c.id === draft.id);
  const newAsset = draft.actionType === 'symbol_change' && draft.newAssetId ? ctx.assetsById.get(draft.newAssetId) : null;
  const normalized: CorporateAction = {
    id: draft.id ?? '',
    portfolioId: draft.portfolioId,
    assetId: draft.assetId,
    actionType: draft.actionType,
    date: draft.date,
    ratio: ratio === null ? null : ratio.toFixed(),
    dividendPerShare: dps === null ? null : dps.toFixed(),
    subscriptionPrice: draft.actionType === 'capital_increase' ? (subPrice ?? Dec(0)).toFixed() : null,
    newAssetId: draft.actionType === 'symbol_change' ? draft.newAssetId ?? null : null,
    newSymbol: newAsset?.symbol ?? draft.newSymbol ?? null,
    newName: newAsset?.name ?? draft.newName ?? null,
    newInstrumentId: newAsset?.instrumentId ?? draft.newInstrumentId ?? null,
    description: (draft.description ?? '').trim(),
    createdAt: existingCa?.createdAt ?? now,
    updatedAt: now,
  };

  const corporateActions = base.corporateActions.filter((c) => c.id !== normalized.id).concat([normalized]);
  const candidate: LedgerDataset = { transactions: base.transactions, cashTransactions: base.cashTransactions, corporateActions };

  const state = replayLedger(candidate);
  const issues = state.issues.filter((i) => i.code !== 'invalid_transaction');
  if (issues.length > 0) {
    return { ok: false, errors: issues.map((i) => describeIssue(i, ctx.assetsById)), warnings };
  }

  // هشدار: در تاریخ اعمال، دارایی در پرتفوی وجود ندارد
  const before = replayLedger(candidate, { throughDate: prevDay(normalized.date) });
  const pos = before.positions.get(normalized.assetId);
  if ((normalized.actionType !== 'symbol_change') && (!pos || pos.quantity.isZero())) {
    warnings.push('در تاریخ اعمال، دارایی با این نماد در پرتفوی وجود ندارد؛ رویداد ثبت می‌شود اما اثر مالی ندارد.');
  }
  if (normalized.actionType === 'symbol_change' && normalized.newAssetId) {
    const laterOnNew = base.transactions.filter((t) => t.assetId === normalized.newAssetId && t.transactionDate < normalized.date);
    if (laterOnNew.length > 0) {
      warnings.push('برای نماد جدید، معامله‌ای پیش از تاریخ تغییر نماد ثبت شده است؛ ترتیب رویدادها را بازبینی کنید.');
    }
  }
  if (state.cash.lessThan(0)) warnings.push('موجودی نقد پرتفوی منفی است.');

  return { ok: true, errors: [], warnings, normalized };
}

function prevDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export interface AssetDraft {
  symbol: string;
  name: string;
  assetType: Asset['assetType'];
  market: string;
  instrumentId: string;
}

export function validateAssetDraft(draft: AssetDraft, existingAssets: Asset[]): ValidationOutcome {
  const errors: string[] = [];
  if (!draft.symbol.trim()) errors.push('نماد الزامی است.');
  if (!draft.name.trim()) errors.push('نام دارایی الزامی است.');
  if (draft.assetType !== 'stock' && draft.assetType !== 'fund') errors.push('نوع دارایی نامعتبر است.');
  if (!/^\d+$/.test(draft.instrumentId)) errors.push('شناسهٔ ابزار (instrumentId) باید عددی باشد.');
  if (existingAssets.some((a) => a.instrumentId === draft.instrumentId)) errors.push('این نماد قبلاً به فهرست دارایی‌ها افزوده شده است.');
  return { ok: errors.length === 0, errors, warnings: [] };
}
