import { db, createTables } from './db';
import { isValidISODate, todayTehran } from '@/core/calendar';
import { Dec, isDecimalString } from '@/core/decimal';
import { ASSET_TYPE_LABELS, CASH_TYPE_LABELS, CA_TYPE_LABELS, MANUAL_CASH_TYPES } from '@/core/constants';
import { isManualCashTransaction, replayLedger, verifyMaterializedCash } from '@/core/financial/ledger';
import type {
  Asset,
  AssetType,
  CashTransaction,
  CashTransactionType,
  CorporateAction,
  CorporateActionType,
  DailyPortfolioHistory,
  IndexData,
  MarketData,
  MetaRow,
  Portfolio,
  PriceAdjustment,
  SnapshotPosition,
  Transaction,
} from '@/core/types';

/**
 * پشتیبان‌گیری و بازیابی اطلاعات.
 *  - خروجی Excel: هفت شیت Portfolio, Assets, Transactions, Cash Transactions, Daily History, Market Data, Corporate Actions
 *    همهٔ مقادیر اعشاری به‌صورت «متن» نوشته می‌شوند تا دقت مالی هنگام گردش در Excel حفظ شود.
 *  - خروجی JSON: نسخهٔ کامل و دقیق (شامل شاخص‌ها، تعدیل‌ها و فراداده) برای پشتیبان‌گیری/انتقال.
 *  - ورود: نخست ساختار و صحت همهٔ داده‌ها (کلیدها، ارجاع‌ها، یکپارچگی دفتر کل، نبود رکورد تکراری) بررسی می‌شود؛
 *    تا وقتی همه‌چیز معتبر نباشد هیچ داده‌ای تغییر نمی‌کند و جایگزینی به‌صورت اتمیک انجام می‌شود.
 */

export interface BackupData {
  portfolios: Portfolio[];
  assets: Asset[];
  transactions: Transaction[];
  cashTransactions: CashTransaction[];
  corporateActions: CorporateAction[];
  dailyHistory: DailyPortfolioHistory[];
  marketData: MarketData[];
  indexData: IndexData[];
  priceAdjustments: PriceAdjustment[];
  meta: MetaRow[];
}

export type Cell = string | null;

export interface SheetTable {
  name: string;
  rows: Cell[][];
}

export const EXCEL_SHEET_NAMES = [
  'Portfolio',
  'Assets',
  'Transactions',
  'Cash Transactions',
  'Daily History',
  'Market Data',
  'Corporate Actions',
] as const;

const PORTFOLIO_COLS = ['id', 'name', 'createdAt', 'updatedAt', 'currency', 'displayUnit'];
const ASSET_COLS = [
  'id',
  'symbol',
  'name',
  'assetType',
  'market',
  'instrumentId',
  'lastPrice',
  'lastPriceDate',
  'inPortfolio',
  'isin',
  'sector',
  'createdAt',
  'updatedAt',
  'inComparison',
];
const TX_COLS = [
  'id',
  'portfolioId',
  'assetId',
  'transactionType',
  'quantity',
  'price',
  'commission',
  'transactionDate',
  'description',
  'createdAt',
  'updatedAt',
];
const CASH_COLS = [
  'id',
  'portfolioId',
  'transactionType',
  'amount',
  'date',
  'description',
  'relatedTransactionId',
  'relatedCorporateActionId',
  'createdAt',
  'updatedAt',
];
const HISTORY_COLS = [
  'id',
  'portfolioId',
  'date',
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
  'positionsJson',
  'unpricedAssetIds',
  'isPartial',
  'marketDataTimestamp',
  'createdAt',
  'updatedAt',
];
const MARKET_COLS = ['id', 'assetId', 'date', 'closingPrice', 'lastPrice', 'nav', 'source', 'updatedAt'];
const CA_COLS = [
  'id',
  'portfolioId',
  'assetId',
  'actionType',
  'date',
  'ratio',
  'dividendPerShare',
  'subscriptionPrice',
  'newAssetId',
  'newSymbol',
  'newName',
  'newInstrumentId',
  'description',
  'createdAt',
  'updatedAt',
];

function byKey<T>(arr: T[], key: (t: T) => string): T[] {
  return [...arr].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** ساخت جدول‌های هفت‌گانهٔ Excel از دادهٔ پشتیبان */
export function buildExcelSheets(data: BackupData): SheetTable[] {
  const portfolios: Cell[][] = [
    PORTFOLIO_COLS,
    ...byKey(data.portfolios, (p) => p.id).map((p) => [p.id, p.name, p.createdAt, p.updatedAt, p.currency, p.settings?.displayUnit ?? 'IRT']),
  ];
  const assets: Cell[][] = [
    ASSET_COLS,
    ...byKey(data.assets, (a) => a.symbol).map((a) => [
      a.id,
      a.symbol,
      a.name,
      a.assetType,
      a.market,
      a.instrumentId,
      a.lastPrice,
      a.lastPriceDate,
      a.inPortfolio ? 'true' : 'false',
      a.isin,
      a.sector,
      a.createdAt,
      a.updatedAt,
      a.inComparison ? 'true' : 'false',
    ]),
  ];
  const transactions: Cell[][] = [
    TX_COLS,
    ...byKey(data.transactions, (t) => `${t.transactionDate}|${t.createdAt}|${t.id}`).map((t) => [
      t.id,
      t.portfolioId,
      t.assetId,
      t.transactionType,
      t.quantity,
      t.price,
      t.commission,
      t.transactionDate,
      t.description,
      t.createdAt,
      t.updatedAt,
    ]),
  ];
  const cash: Cell[][] = [
    CASH_COLS,
    ...byKey(data.cashTransactions, (c) => `${c.date}|${c.createdAt}|${c.id}`).map((c) => [
      c.id,
      c.portfolioId,
      c.transactionType,
      c.amount,
      c.date,
      c.description,
      c.relatedTransactionId,
      c.relatedCorporateActionId,
      c.createdAt,
      c.updatedAt,
    ]),
  ];
  const history: Cell[][] = [
    HISTORY_COLS,
    ...byKey(data.dailyHistory, (h) => `${h.portfolioId}|${h.date}`).map((h) => [
      h.id,
      h.portfolioId,
      h.date,
      h.totalAssetValue,
      h.cashBalance,
      h.totalPortfolioValue,
      h.realizedPnL,
      h.unrealizedPnL,
      h.totalPnL,
      h.dividendsReceived,
      h.twr,
      h.dailyReturn,
      h.netFlow,
      JSON.stringify(h.positions),
      h.unpricedAssetIds.join(','),
      h.isPartial ? 'true' : 'false',
      h.marketDataTimestamp,
      h.createdAt,
      h.updatedAt,
    ]),
  ];
  const market: Cell[][] = [
    MARKET_COLS,
    ...byKey(data.marketData, (m) => `${m.assetId}|${m.date}`).map((m) => [
      m.id,
      m.assetId,
      m.date,
      m.closingPrice,
      m.lastPrice,
      m.nav,
      m.source,
      m.updatedAt,
    ]),
  ];
  const cas: Cell[][] = [
    CA_COLS,
    ...byKey(data.corporateActions, (c) => `${c.date}|${c.createdAt}|${c.id}`).map((c) => [
      c.id,
      c.portfolioId,
      c.assetId,
      c.actionType,
      c.date,
      c.ratio,
      c.dividendPerShare,
      c.subscriptionPrice,
      c.newAssetId,
      c.newSymbol,
      c.newName,
      c.newInstrumentId,
      c.description,
      c.createdAt,
      c.updatedAt,
    ]),
  ];
  return [
    { name: 'Portfolio', rows: portfolios },
    { name: 'Assets', rows: assets },
    { name: 'Transactions', rows: transactions },
    { name: 'Cash Transactions', rows: cash },
    { name: 'Daily History', rows: history },
    { name: 'Market Data', rows: market },
    { name: 'Corporate Actions', rows: cas },
  ];
}

/* ------------------------------------------------------------------ */
/*                       خواندن و اعتبارسنجی Excel                    */
/* ------------------------------------------------------------------ */

export interface BackupValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats?: Record<string, number>;
}

function cellToString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    const t = v.trim();
    return t === '' ? null : t;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function recordsFromSheet(
  rows: unknown[][],
  cols: string[],
  sheetLabel: string,
  errs: string[],
  /** ستون‌هایی که نبودن‌شان در فایل‌های قدیمی‌تر خطا نیست و مقدارشان null در نظر گرفته می‌شود */
  optionalCols: string[] = [],
): Array<Record<string, Cell>> {
  if (!Array.isArray(rows) || rows.length === 0) {
    errs.push(`شیت «${sheetLabel}» خالی است.`);
    return [];
  }
  const header = (rows[0] ?? []).map((c) => (cellToString(c) ?? '').toLowerCase());
  const idx: Record<string, number> = {};
  const missing: string[] = [];
  for (const c of cols) {
    const i = header.indexOf(c.toLowerCase());
    if (i < 0 && !optionalCols.includes(c)) missing.push(c);
    else idx[c] = i;
  }
  if (missing.length > 0) {
    errs.push(`شیت «${sheetLabel}» ستون‌های لازم را ندارد: ${missing.join('، ')}`);
    return [];
  }
  const out: Array<Record<string, Cell>> = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    if (row.every((c) => cellToString(c) === null)) continue;
    const rec: Record<string, Cell> = {};
    for (const c of cols) rec[c] = idx[c] >= 0 ? cellToString(row[idx[c]]) : null;
    rec.__row = String(r + 1);
    out.push(rec);
  }
  return out;
}

function isoDateOrNull(raw: string | null): string | null {
  if (!raw) return null;
  if (isValidISODate(raw)) return raw;
  // تاریخ‌های میلادی با اسلش نیز پذیرفته می‌شوند
  const m = raw.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return isValidISODate(iso) ? iso : null;
  }
  return null;
}

function tsOrNull(raw: string | null): string | null {
  if (!raw) return null;
  const iso = isoDateOrNull(raw);
  if (iso && raw.length === 10) return `${iso}T00:00:00.000Z`;
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString();
}

function boolOrNull(raw: string | null): boolean | null {
  if (raw === null) return null;
  const v = raw.toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return null;
}

/** تحلیل شیت‌های Excel (ردیف‌های خام هر شیت) به دادهٔ ساخت‌یافته و اعتبارسنجی کامل */
export function parseExcelSheets(sheetRows: Record<string, unknown[][]>): BackupValidation & { data?: BackupData } {
  const errs: string[] = [];
  const warnings: string[] = [];

  for (const name of EXCEL_SHEET_NAMES) {
    if (!sheetRows[name]) {
      errs.push(`شیت «${name}» در فایل وجود ندارد.`);
    }
  }
  if (errs.length > 0) return { ok: false, errors: errs, warnings };

  const portfolios: Portfolio[] = [];
  for (const r of recordsFromSheet(sheetRows['Portfolio'], PORTFOLIO_COLS, 'Portfolio', errs)) {
    const row = `Portfolio، سطر ${r.__row}`;
    const id = r.id;
    const name = r.name;
    if (!id) errs.push(`${row}: شناسه (id) الزامی است.`);
    if (!name) errs.push(`${row}: نام پرتفوی الزامی است.`);
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) errs.push(`${row}: createdAt نامعتبر است.`);
    if (!updatedAt) errs.push(`${row}: updatedAt نامعتبر است.`);
    if (r.currency && r.currency !== 'IRR') errs.push(`${row}: واحد ذخیره‌سازی باید IRR باشد.`);
    const unit = r.displayUnit === 'IRR' || r.displayUnit === 'IRT' ? r.displayUnit : r.displayUnit ? null : 'IRT';
    if (unit === null) errs.push(`${row}: واحد نمایشی نامعتبر است (IRR یا IRT).`);
    if (id && name && createdAt && updatedAt && unit !== null) {
      portfolios.push({
        id,
        name,
        createdAt,
        updatedAt,
        currency: 'IRR',
        settings: { displayUnit: unit },
      });
    }
  }

  const assets: Asset[] = [];
  for (const r of recordsFromSheet(sheetRows['Assets'], ASSET_COLS, 'Assets', errs, ['inComparison'])) {
    const row = `Assets، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.symbol) bad.push('symbol الزامی است');
    if (!r.name) bad.push('name الزامی است');
    if (!r.market) bad.push('market الزامی است');
    if (!r.instrumentId || !/^\d+$/.test(r.instrumentId)) bad.push('instrumentId باید عددی باشد');
    if (!r.assetType || !(r.assetType in ASSET_TYPE_LABELS)) bad.push('assetType باید stock یا fund باشد');
    if (r.lastPrice !== null && (!isDecimalString(r.lastPrice) || Dec(r.lastPrice).lessThan(0))) bad.push('lastPrice نامعتبر است');
    const lastPriceDate = r.lastPriceDate ? isoDateOrNull(r.lastPriceDate) : null;
    if (r.lastPriceDate !== null && !lastPriceDate) bad.push('lastPriceDate نامعتبر است');
    const inPortfolio = r.inPortfolio === null ? true : boolOrNull(r.inPortfolio);
    if (inPortfolio === null) bad.push('inPortfolio باید true یا false باشد');
    const inComparison = r.inComparison === null ? false : boolOrNull(r.inComparison);
    if (inComparison === null) bad.push('inComparison باید true یا false باشد');
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) bad.push('createdAt نامعتبر است');
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    assets.push({
      id: r.id!,
      symbol: r.symbol!,
      name: r.name!,
      assetType: r.assetType as AssetType,
      market: r.market!,
      instrumentId: r.instrumentId!,
      lastPrice: r.lastPrice,
      lastPriceDate,
      inPortfolio: inPortfolio!,
      inComparison: inComparison!,
      isin: r.isin,
      sector: r.sector,
      createdAt: createdAt!,
      updatedAt: updatedAt!,
    });
  }

  const transactions: Transaction[] = [];
  for (const r of recordsFromSheet(sheetRows['Transactions'], TX_COLS, 'Transactions', errs)) {
    const row = `Transactions، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.portfolioId) bad.push('portfolioId الزامی است');
    if (!r.assetId) bad.push('assetId الزامی است');
    if (r.transactionType !== 'buy' && r.transactionType !== 'sell') bad.push('transactionType باید buy یا sell باشد');
    if (!r.quantity || !isDecimalString(r.quantity) || Dec(r.quantity).lessThanOrEqualTo(0) || !Dec(r.quantity).isInteger()) {
      bad.push('quantity باید عدد صحیح مثبت باشد');
    }
    if (!r.price || !isDecimalString(r.price) || Dec(r.price).lessThanOrEqualTo(0)) bad.push('price باید عددی مثبت باشد');
    const commission = r.commission === null ? '0' : r.commission;
    if (!isDecimalString(commission) || Dec(commission).lessThan(0)) bad.push('commission نامعتبر است');
    const transactionDate = isoDateOrNull(r.transactionDate);
    if (!transactionDate) bad.push('transactionDate نامعتبر است (YYYY-MM-DD)');
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) bad.push('createdAt نامعتبر است');
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    transactions.push({
      id: r.id!,
      portfolioId: r.portfolioId!,
      assetId: r.assetId!,
      transactionType: r.transactionType as Transaction['transactionType'],
      quantity: r.quantity!,
      price: r.price!,
      commission,
      transactionDate: transactionDate!,
      description: r.description ?? '',
      createdAt: createdAt!,
      updatedAt: updatedAt!,
    });
  }

  const cashTransactions: CashTransaction[] = [];
  for (const r of recordsFromSheet(sheetRows['Cash Transactions'], CASH_COLS, 'Cash Transactions', errs)) {
    const row = `Cash Transactions، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.portfolioId) bad.push('portfolioId الزامی است');
    const type = r.transactionType;
    if (!type || !(type in CASH_TYPE_LABELS)) bad.push('transactionType نامعتبر است');
    const amountOk = r.amount !== null && isDecimalString(r.amount);
    if (!amountOk) bad.push('amount نامعتبر است');
    if (amountOk && type) {
      const amt = Dec(r.amount!);
      if ((type === 'deposit' || type === 'dividend' || type === 'sell') && amt.lessThanOrEqualTo(0)) bad.push('مبلغ این نوع گردش باید مثبت باشد');
      if ((type === 'withdrawal' || type === 'buy' || type === 'capital_increase_payment') && amt.greaterThanOrEqualTo(0)) bad.push('مبلغ این نوع گردش باید منفی باشد');
      if (type === 'initial_balance' && amt.isZero()) bad.push('مبلغ موجودی اولیه نباید صفر باشد');
    }
    const date = isoDateOrNull(r.date);
    if (!date) bad.push('date نامعتبر است');
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) bad.push('createdAt نامعتبر است');
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    const typeValue = type as CashTransactionType;
    cashTransactions.push({
      id: r.id!,
      portfolioId: r.portfolioId!,
      transactionType: typeValue,
      amount: r.amount!,
      date: date!,
      description: r.description ?? '',
      relatedTransactionId: r.relatedTransactionId,
      relatedCorporateActionId: r.relatedCorporateActionId,
      createdAt: createdAt!,
      updatedAt: updatedAt!,
    });
  }

  const dailyHistory: DailyPortfolioHistory[] = [];
  for (const r of recordsFromSheet(sheetRows['Daily History'], HISTORY_COLS, 'Daily History', errs)) {
    const row = `Daily History، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.portfolioId) bad.push('portfolioId الزامی است');
    const date = isoDateOrNull(r.date);
    if (!date) bad.push('date نامعتبر است');
    const moneyCols = ['totalAssetValue', 'cashBalance', 'totalPortfolioValue', 'realizedPnL', 'unrealizedPnL', 'totalPnL', 'dividendsReceived', 'netFlow'];
    for (const c of moneyCols) {
      if (r[c] === null || !isDecimalString(r[c]!)) bad.push(`${c} نامعتبر است`);
    }
    if (r.twr !== null && !isDecimalString(r.twr)) bad.push('twr نامعتبر است');
    if (r.dailyReturn !== null && !isDecimalString(r.dailyReturn)) bad.push('dailyReturn نامعتبر است');
    let positions: SnapshotPosition[] = [];
    try {
      const parsed = r.positionsJson ? JSON.parse(r.positionsJson) : [];
      if (!Array.isArray(parsed)) throw new Error('not array');
      for (const p of parsed) {
        if (!p || typeof p !== 'object' || typeof p.assetId !== 'string' || typeof p.symbol !== 'string') throw new Error('bad position');
        if (typeof p.quantity !== 'string' || !isDecimalString(p.quantity)) throw new Error('bad quantity');
        if (p.price !== null && (typeof p.price !== 'string' || !isDecimalString(p.price))) throw new Error('bad price');
        if (typeof p.value !== 'string' || !isDecimalString(p.value)) throw new Error('bad value');
        if (typeof p.costBasis !== 'string' || !isDecimalString(p.costBasis)) throw new Error('bad costBasis');
        positions.push({
          assetId: p.assetId,
          symbol: p.symbol,
          quantity: p.quantity,
          price: p.price ?? null,
          priceDate: typeof p.priceDate === 'string' ? p.priceDate : null,
          value: p.value,
          costBasis: p.costBasis,
        });
      }
    } catch {
      bad.push('positionsJson نامعتبر است');
      positions = [];
    }
    const isPartial = boolOrNull(r.isPartial);
    if (isPartial === null) bad.push('isPartial باید true یا false باشد');
    const marketDataTimestamp = r.marketDataTimestamp ? tsOrNull(r.marketDataTimestamp) : null;
    if (r.marketDataTimestamp !== null && !marketDataTimestamp) bad.push('marketDataTimestamp نامعتبر است');
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) bad.push('createdAt نامعتبر است');
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    dailyHistory.push({
      id: r.id!,
      portfolioId: r.portfolioId!,
      date: date!,
      totalAssetValue: r.totalAssetValue!,
      cashBalance: r.cashBalance!,
      totalPortfolioValue: r.totalPortfolioValue!,
      realizedPnL: r.realizedPnL!,
      unrealizedPnL: r.unrealizedPnL!,
      totalPnL: r.totalPnL!,
      dividendsReceived: r.dividendsReceived!,
      twr: r.twr,
      dailyReturn: r.dailyReturn,
      netFlow: r.netFlow!,
      positions,
      unpricedAssetIds: r.unpricedAssetIds ? r.unpricedAssetIds.split(',').map((s) => s.trim()).filter(Boolean) : [],
      isPartial: isPartial!,
      marketDataTimestamp,
      dirty: false,
      createdAt: createdAt!,
      updatedAt: updatedAt!,
    });
  }

  const marketData: MarketData[] = [];
  for (const r of recordsFromSheet(sheetRows['Market Data'], MARKET_COLS, 'Market Data', errs)) {
    const row = `Market Data، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.assetId) bad.push('assetId الزامی است');
    const date = isoDateOrNull(r.date);
    if (!date) bad.push('date نامعتبر است');
    if (!r.closingPrice || !isDecimalString(r.closingPrice) || Dec(r.closingPrice).lessThan(0)) bad.push('closingPrice نامعتبر است');
    if (r.lastPrice !== null && (!isDecimalString(r.lastPrice) || Dec(r.lastPrice).lessThan(0))) bad.push('lastPrice نامعتبر است');
    if (r.nav !== null && !isDecimalString(r.nav)) bad.push('nav نامعتبر است');
    if (r.source !== 'tsetmc' && r.source !== 'manual' && r.source !== 'file') bad.push('source باید tsetmc، manual یا file باشد');
    const updatedAt = tsOrNull(r.updatedAt);
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    marketData.push({
      id: r.id!,
      assetId: r.assetId!,
      date: date!,
      closingPrice: r.closingPrice!,
      lastPrice: r.lastPrice,
      nav: r.nav,
      source: r.source as MarketData['source'],
      updatedAt: updatedAt!,
    });
  }

  const corporateActions: CorporateAction[] = [];
  for (const r of recordsFromSheet(sheetRows['Corporate Actions'], CA_COLS, 'Corporate Actions', errs)) {
    const row = `Corporate Actions، سطر ${r.__row}`;
    const bad: string[] = [];
    if (!r.id) bad.push('id الزامی است');
    if (!r.portfolioId) bad.push('portfolioId الزامی است');
    if (!r.assetId) bad.push('assetId الزامی است');
    const type = r.actionType;
    if (!type || !(type in CA_TYPE_LABELS)) bad.push('actionType نامعتبر است');
    const date = isoDateOrNull(r.date);
    if (!date) bad.push('date نامعتبر است');
    if (r.ratio !== null && (!isDecimalString(r.ratio) || Dec(r.ratio).lessThanOrEqualTo(0))) bad.push('ratio نامعتبر است');
    if (r.dividendPerShare !== null && (!isDecimalString(r.dividendPerShare) || Dec(r.dividendPerShare).lessThan(0))) bad.push('dividendPerShare نامعتبر است');
    if (r.subscriptionPrice !== null && (!isDecimalString(r.subscriptionPrice) || Dec(r.subscriptionPrice).lessThan(0))) bad.push('subscriptionPrice نامعتبر است');
    if ((type === 'bonus_shares' || type === 'capital_increase' || type === 'stock_split') && r.ratio === null) bad.push('ratio برای این نوع رویداد الزامی است');
    if (type === 'cash_dividend' && r.dividendPerShare === null) bad.push('dividendPerShare برای سود نقدی الزامی است');
    if (type === 'symbol_change' && !r.newAssetId) bad.push('newAssetId برای تغییر نماد الزامی است');
    const createdAt = tsOrNull(r.createdAt);
    const updatedAt = tsOrNull(r.updatedAt);
    if (!createdAt) bad.push('createdAt نامعتبر است');
    if (!updatedAt) bad.push('updatedAt نامعتبر است');
    if (bad.length > 0) {
      errs.push(`${row}: ${bad.join('؛ ')}`);
      continue;
    }
    corporateActions.push({
      id: r.id!,
      portfolioId: r.portfolioId!,
      assetId: r.assetId!,
      actionType: type as CorporateActionType,
      date: date!,
      ratio: r.ratio,
      dividendPerShare: r.dividendPerShare,
      subscriptionPrice: r.subscriptionPrice,
      newAssetId: r.newAssetId,
      newSymbol: r.newSymbol,
      newName: r.newName,
      newInstrumentId: r.newInstrumentId,
      description: r.description ?? '',
      createdAt: createdAt!,
      updatedAt: updatedAt!,
    });
  }

  if (errs.length > 0) return { ok: false, errors: errs, warnings };

  const data: BackupData = {
    portfolios,
    assets,
    transactions,
    cashTransactions,
    corporateActions,
    dailyHistory,
    marketData,
    indexData: [],
    priceAdjustments: [],
    meta: [],
  };
  const cross = validateBackupData(data);
  return { ok: cross.ok, errors: cross.errors, warnings: [...warnings, ...cross.warnings], data: cross.ok ? data : undefined, stats: cross.stats };
}

/* ------------------------------------------------------------------ */
/*                  اعتبارسنجی دادهٔ پشتیبان (Excel و JSON)           */
/* ------------------------------------------------------------------ */

/** اعتبارسنجی کامل دادهٔ پشتیبان: کلیدها، ارجاع‌ها، تکراری‌ها و یکپارچگی دفتر کل */
export function validateBackupData(data: BackupData, opts: { checkToday?: boolean } = {}): BackupValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const today = todayTehran();
  const checkToday = opts.checkToday ?? true;

  const req = <K extends keyof BackupData>(k: K): unknown[] => {
    if (!Array.isArray(data[k])) {
      errors.push(`بخش «${String(k)}» در دادهٔ پشتیبان وجود ندارد.`);
      return [];
    }
    return data[k] as unknown[];
  };
  const portfolios = req('portfolios') as Portfolio[];
  const assets = req('assets') as Asset[];
  const transactions = req('transactions') as Transaction[];
  const cashTransactions = req('cashTransactions') as CashTransaction[];
  const corporateActions = req('corporateActions') as CorporateAction[];
  const dailyHistory = req('dailyHistory') as DailyPortfolioHistory[];
  const marketData = req('marketData') as MarketData[];
  if (errors.length > 0) return { ok: false, errors, warnings };

  const checkUniqueIds = (label: string, arr: Array<{ id?: unknown }>) => {
    const seen = new Set<string>();
    for (const item of arr) {
      const id = item?.id;
      if (typeof id !== 'string' || id.trim() === '') {
        errors.push(`${label}: رکورد بدون شناسهٔ معتبر.`);
        continue;
      }
      if (seen.has(id)) errors.push(`${label}: شناسهٔ تکراری «${id}».`);
      seen.add(id);
    }
    return seen;
  };

  const portfolioIds = checkUniqueIds('Portfolio', portfolios);
  const assetIds = checkUniqueIds('Assets', assets);
  const txIds = checkUniqueIds('Transactions', transactions);
  const caIds = checkUniqueIds('Corporate Actions', corporateActions);
  checkUniqueIds('Cash Transactions', cashTransactions);
  checkUniqueIds('Daily History', dailyHistory);
  checkUniqueIds('Market Data', marketData);

  if (portfolios.length === 0) errors.push('فایل پشتیبان حداقل باید یک پرتفوی داشته باشد.');

  // اعتبارسنجی فیلدهای ساده (برای ورودی JSON که تبدیل Excel را ندیده است نیز اعمال می‌شود)
  for (const p of portfolios) {
    if (p.currency !== 'IRR') errors.push(`Portfolio «${p.id}»: واحد ذخیره‌سازی باید IRR باشد.`);
    if (!p.settings || (p.settings.displayUnit !== 'IRR' && p.settings.displayUnit !== 'IRT')) {
      errors.push(`Portfolio «${p.id}»: واحد نمایشی نامعتبر است.`);
    }
  }
  for (const a of assets) {
    if (!(a.assetType in ASSET_TYPE_LABELS)) errors.push(`Assets «${a.id}»: نوع دارایی نامعتبر است.`);
    if (!/^\d+$/.test(a.instrumentId ?? '')) errors.push(`Assets «${a.id}»: instrumentId نامعتبر است.`);
    if (a.lastPrice !== null && !isDecimalString(a.lastPrice)) errors.push(`Assets «${a.id}»: lastPrice نامعتبر است.`);
  }
  for (const t of transactions) {
    if (!portfolioIds.has(t.portfolioId)) errors.push(`Transactions «${t.id}»: پرتفوی «${t.portfolioId}» وجود ندارد.`);
    if (!assetIds.has(t.assetId)) errors.push(`Transactions «${t.id}»: دارایی «${t.assetId}» وجود ندارد.`);
    if (t.transactionType !== 'buy' && t.transactionType !== 'sell') errors.push(`Transactions «${t.id}»: نوع معامله نامعتبر است.`);
    if (!isDecimalString(t.quantity) || Dec(t.quantity).lessThanOrEqualTo(0) || !Dec(t.quantity).isInteger()) {
      errors.push(`Transactions «${t.id}»: تعداد نامعتبر است.`);
    }
    if (!isDecimalString(t.price) || Dec(t.price).lessThanOrEqualTo(0)) errors.push(`Transactions «${t.id}»: قیمت نامعتبر است.`);
    if (!isDecimalString(t.commission) || Dec(t.commission).lessThan(0)) errors.push(`Transactions «${t.id}»: کارمزد نامعتبر است.`);
    if (!isValidISODate(t.transactionDate)) errors.push(`Transactions «${t.id}»: تاریخ نامعتبر است.`);
    else if (checkToday && t.transactionDate > today) errors.push(`Transactions «${t.id}»: تاریخ در آینده است.`);
  }
  for (const c of cashTransactions) {
    if (!portfolioIds.has(c.portfolioId)) errors.push(`Cash Transactions «${c.id}»: پرتفوی «${c.portfolioId}» وجود ندارد.`);
    if (!(c.transactionType in CASH_TYPE_LABELS)) errors.push(`Cash Transactions «${c.id}»: نوع گردش نامعتبر است.`);
    if (!isDecimalString(c.amount)) errors.push(`Cash Transactions «${c.id}»: مبلغ نامعتبر است.`);
    if (!isValidISODate(c.date)) errors.push(`Cash Transactions «${c.id}»: تاریخ نامعتبر است.`);
    else if (checkToday && c.date > today) errors.push(`Cash Transactions «${c.id}»: تاریخ در آینده است.`);
    const manual = isManualCashTransaction(c);
    if (manual && !(MANUAL_CASH_TYPES as string[]).includes(c.transactionType)) {
      errors.push(`Cash Transactions «${c.id}»: گردش خودکار (${c.transactionType}) بدون پیوند به معامله/رویداد مجاز نیست.`);
    }
    if (c.relatedTransactionId && !txIds.has(c.relatedTransactionId)) {
      errors.push(`Cash Transactions «${c.id}»: معاملهٔ مرتبط «${c.relatedTransactionId}» وجود ندارد.`);
    }
    if (c.relatedCorporateActionId && !caIds.has(c.relatedCorporateActionId)) {
      errors.push(`Cash Transactions «${c.id}»: رویداد شرکتی مرتبط «${c.relatedCorporateActionId}» وجود ندارد.`);
    }
  }
  for (const c of corporateActions) {
    if (!portfolioIds.has(c.portfolioId)) errors.push(`Corporate Actions «${c.id}»: پرتفوی «${c.portfolioId}» وجود ندارد.`);
    if (!assetIds.has(c.assetId)) errors.push(`Corporate Actions «${c.id}»: دارایی «${c.assetId}» وجود ندارد.`);
    if (!(c.actionType in CA_TYPE_LABELS)) errors.push(`Corporate Actions «${c.id}»: نوع رویداد نامعتبر است.`);
    if (!isValidISODate(c.date)) errors.push(`Corporate Actions «${c.id}»: تاریخ نامعتبر است.`);
    else if (checkToday && c.date > today) errors.push(`Corporate Actions «${c.id}»: تاریخ در آینده است.`);
    if (c.newAssetId && !assetIds.has(c.newAssetId)) errors.push(`Corporate Actions «${c.id}»: دارایی جدید «${c.newAssetId}» وجود ندارد.`);
  }
  for (const h of dailyHistory) {
    if (!portfolioIds.has(h.portfolioId)) errors.push(`Daily History «${h.id}»: پرتفوی «${h.portfolioId}» وجود ندارد.`);
    if (!isValidISODate(h.date)) errors.push(`Daily History «${h.id}»: تاریخ نامعتبر است.`);
    const money = ['totalAssetValue', 'cashBalance', 'totalPortfolioValue', 'realizedPnL', 'unrealizedPnL', 'totalPnL', 'dividendsReceived', 'netFlow'];
    const okMoney = money.every((k) => isDecimalString((h as unknown as Record<string, unknown>)[k] as string));
    if (!okMoney) {
      errors.push(`Daily History «${h.id}»: مقادیر مالی نامعتبر است.`);
      continue;
    }
    if (!Array.isArray(h.positions)) {
      errors.push(`Daily History «${h.id}»: فهرست دارایی‌ها نامعتبر است.`);
    }
    // اتحادهای درون‌رکوردی
    const total = Dec(h.totalAssetValue).plus(h.cashBalance);
    if (!total.equals(Dec(h.totalPortfolioValue))) {
      errors.push(`Daily History «${h.id}»: ارزش کل با مجموع ارزش دارایی‌ها و نقد هم‌خوان نیست.`);
    }
    const pnl = Dec(h.realizedPnL).plus(h.unrealizedPnL).plus(h.dividendsReceived);
    if (!pnl.equals(Dec(h.totalPnL))) {
      errors.push(`Daily History «${h.id}»: سود و زیان کل با مجموع اجزا هم‌خوان نیست.`);
    }
  }
  for (const m of marketData) {
    if (!assetIds.has(m.assetId)) errors.push(`Market Data «${m.id}»: دارایی «${m.assetId}» وجود ندارد.`);
    if (!isValidISODate(m.date)) errors.push(`Market Data «${m.id}»: تاریخ نامعتبر است.`);
    if (!isDecimalString(m.closingPrice)) errors.push(`Market Data «${m.id}»: قیمت پایانی نامعتبر است.`);
    if (m.lastPrice !== null && !isDecimalString(m.lastPrice)) errors.push(`Market Data «${m.id}»: آخرین قیمت نامعتبر است.`);
    if (m.nav !== null && !isDecimalString(m.nav)) errors.push(`Market Data «${m.id}»: NAV نامعتبر است.`);
    if (m.source !== 'tsetmc' && m.source !== 'manual' && m.source !== 'file') errors.push(`Market Data «${m.id}»: منبع نامعتبر است.`);
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  // اعتبارسنجی دفتر کل برای هر پرتفوی: نبود فروش بیش از موجودی، سازگاری گردش‌های نقدی خودکار، کفایت موجودی برداشت‌ها
  for (const pid of portfolioIds) {
    const dataset = {
      transactions: transactions.filter((t) => t.portfolioId === pid),
      cashTransactions: cashTransactions.filter((c) => c.portfolioId === pid),
      corporateActions: corporateActions.filter((c) => c.portfolioId === pid),
    };
    const state = replayLedger(dataset);
    for (const issue of state.issues) {
      errors.push(`پرتفوی «${pid}»: ${issue.message}${issue.date ? ` (تاریخ ${issue.date})` : ''}`);
    }
    for (const problem of verifyMaterializedCash(dataset)) {
      errors.push(`پرتفوی «${pid}»: ${problem}`);
    }
    const withdrawDates = Array.from(
      new Set(
        dataset.cashTransactions
          .filter((c) => c.transactionType === 'withdrawal' && isManualCashTransaction(c))
          .map((c) => c.date),
      ),
    ).sort();
    for (const d of withdrawDates) {
      if (replayLedger(dataset, { throughDate: d }).cash.lessThan(0)) {
        errors.push(`پرتفوی «${pid}»: موجودی نقد در تاریخ ${d} برای برداشت کافی نیست.`);
        break;
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  if (transactions.length === 0 && assets.length === 0 && cashTransactions.length === 0 && dailyHistory.length === 0) {
    warnings.push('فایل پشتیبان هیچ دادهٔ معاملاتی یا دارایی ندارد؛ با جایگزینی، اطلاعات فعلی خالی می‌شود.');
  }

  return {
    ok: true,
    errors: [],
    warnings,
    stats: {
      portfolios: portfolios.length,
      assets: assets.length,
      transactions: transactions.length,
      cashTransactions: cashTransactions.length,
      corporateActions: corporateActions.length,
      dailyHistory: dailyHistory.length,
      marketData: marketData.length,
    },
  };
}

/* ------------------------------------------------------------------ */
/*                    پشتیبان کامل JSON                               */
/* ------------------------------------------------------------------ */

export const JSON_BACKUP_FORMAT = 'ragir-portfolio-backup';
export const JSON_BACKUP_VERSION = 1;

export function buildJsonBackup(data: BackupData, exportedAt: string = new Date().toISOString()): string {
  return JSON.stringify(
    {
      format: JSON_BACKUP_FORMAT,
      version: JSON_BACKUP_VERSION,
      exportedAt,
      app: 'رهگیر پرتفوی',
      data,
    },
    null,
    0,
  );
}

export function parseJsonBackup(text: string): BackupValidation & { data?: BackupData } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, errors: ['فایل JSON قابل خواندن نیست.'], warnings: [] };
  }
  if (!parsed || typeof parsed !== 'object') return { ok: false, errors: ['ساختار فایل JSON نامعتبر است.'], warnings: [] };
  const obj = parsed as Record<string, unknown>;
  if (obj.format !== JSON_BACKUP_FORMAT) {
    return { ok: false, errors: ['این فایل، پشتیبان رهگیر پرتفوی نیست (format نامعتبر).'], warnings: [] };
  }
  if (obj.version !== JSON_BACKUP_VERSION) {
    return { ok: false, errors: [`نسخهٔ پشتیبان (${String(obj.version)}) پشتیبانی نمی‌شود.`], warnings: [] };
  }
  const d = obj.data as Partial<BackupData> | undefined;
  if (!d || typeof d !== 'object') return { ok: false, errors: ['دادهٔ پشتیبان در فایل وجود ندارد.'], warnings: [] };
  const data: BackupData = {
    portfolios: Array.isArray(d.portfolios) ? d.portfolios : [],
    assets: Array.isArray(d.assets) ? d.assets : [],
    transactions: Array.isArray(d.transactions) ? d.transactions : [],
    cashTransactions: Array.isArray(d.cashTransactions) ? d.cashTransactions : [],
    corporateActions: Array.isArray(d.corporateActions) ? d.corporateActions : [],
    dailyHistory: Array.isArray(d.dailyHistory) ? d.dailyHistory : [],
    marketData: Array.isArray(d.marketData) ? d.marketData : [],
    indexData: Array.isArray(d.indexData) ? d.indexData : [],
    priceAdjustments: Array.isArray(d.priceAdjustments) ? d.priceAdjustments : [],
    meta: Array.isArray(d.meta) ? d.meta : [],
  };
  for (const key of ['portfolios', 'assets', 'transactions', 'cashTransactions', 'corporateActions', 'dailyHistory', 'marketData'] as const) {
    if (!Array.isArray(d[key])) {
      return { ok: false, errors: [`بخش «${key}» در فایل پشتیبان وجود ندارد یا نامعتبر است.`], warnings: [] };
    }
  }
  const v = validateBackupData(data);
  return { ok: v.ok, errors: v.errors, warnings: v.warnings, data: v.ok ? data : undefined, stats: v.stats };
}

/* ------------------------------------------------------------------ */
/*                         خواندن از دیتابیس                          */
/* ------------------------------------------------------------------ */

export async function collectAllDataForBackup(): Promise<BackupData> {
  const [portfolios, assets, transactions, cashTransactions, corporateActions, dailyHistory, marketData, indexData, priceAdjustments, meta] =
    await Promise.all([
      db.portfolios.toArray(),
      db.assets.toArray(),
      db.transactions.toArray(),
      db.cashTransactions.toArray(),
      db.corporateActions.toArray(),
      db.dailyHistory.toArray(),
      db.marketData.toArray(),
      db.indexData.toArray(),
      db.priceAdjustments.toArray(),
      db.meta.toArray(),
    ]);
  return { portfolios, assets, transactions, cashTransactions, corporateActions, dailyHistory, marketData, indexData, priceAdjustments, meta };
}

/* ------------------------------------------------------------------ */
/*                     جایگزینی اتمیک داده‌ها                          */
/* ------------------------------------------------------------------ */

export interface ReplaceOutcome {
  ok: boolean;
  errors: string[];
  counts?: Record<string, number>;
}

/**
 * جایگزینی کامل دادهٔ محلی با دادهٔ پشتیبان در یک تراکنش اتمیک IndexedDB.
 * اگر هر نوشتنی شکست بخورد، تراکنش برمی‌گردد و اطلاعات قبلی کاربر دست‌نخورده می‌ماند.
 */
export async function replaceAllDataWithBackup(data: BackupData): Promise<ReplaceOutcome> {
  try {
    return await db.transaction('rw', createTables('all'), async () => {
      for (const t of createTables('all')) await t.clear();
      if (data.portfolios.length) await db.portfolios.bulkPut(data.portfolios);
      if (data.assets.length) await db.assets.bulkPut(data.assets);
      if (data.transactions.length) await db.transactions.bulkPut(data.transactions);
      if (data.cashTransactions.length) await db.cashTransactions.bulkPut(data.cashTransactions);
      if (data.corporateActions.length) await db.corporateActions.bulkPut(data.corporateActions);
      if (data.dailyHistory.length) await db.dailyHistory.bulkPut(data.dailyHistory);
      if (data.marketData.length) await db.marketData.bulkPut(data.marketData);
      if (data.indexData.length) await db.indexData.bulkPut(data.indexData);
      if (data.priceAdjustments.length) await db.priceAdjustments.bulkPut(data.priceAdjustments);
      if (data.meta.length) await db.meta.bulkPut(data.meta);
      // اگر فرادادهٔ بازار موجود نبود، Snapshotهای واردشده دست‌نخورده می‌مانند.
      return {
        ok: true,
        errors: [],
        counts: {
          portfolios: data.portfolios.length,
          assets: data.assets.length,
          transactions: data.transactions.length,
          cashTransactions: data.cashTransactions.length,
          corporateActions: data.corporateActions.length,
          dailyHistory: data.dailyHistory.length,
          marketData: data.marketData.length,
          indexData: data.indexData.length,
          priceAdjustments: data.priceAdjustments.length,
        },
      };
    });
  } catch (e) {
    return { ok: false, errors: [`جایگزینی داده‌ها ناموفق بود و اطلاعات قبلی دست‌نخورده ماند: ${(e as Error).message}`] };
  }
}

/** اعتبارسنجی و جایگزینی (ورودی Excel یا JSON) */
export async function importBackup(data: BackupData): Promise<ReplaceOutcome> {
  const v = validateBackupData(data);
  if (!v.ok) return { ok: false, errors: v.errors };
  return replaceAllDataWithBackup(data);
}
