import Dexie, { type Table } from 'dexie';
import type {
  Asset,
  CashTransaction,
  CorporateAction,
  DailyPortfolioHistory,
  IndexData,
  MarketData,
  MetaRow,
  Portfolio,
  PriceAdjustment,
  Transaction,
} from '@/core/types';

/**
 * پایگاه دادهٔ محلی (IndexedDB از طریق Dexie).
 * Versioning: هر تغییر ساختار در نسخهٔ جدید با this.version(n).stores(...).upgrade(...) افزوده می‌شود
 * تا داده‌های موجود کاربر با Migration حفظ شوند.
 *
 * توجه: IndexedDB کلید بولی را ایندکس نمی‌کند؛ از این‌رو فیلدهای بولی (مثل inPortfolio) ایندکس نشده‌اند.
 */
export class PortfolioDB extends Dexie {
  portfolios!: Table<Portfolio, string>;
  assets!: Table<Asset, string>;
  transactions!: Table<Transaction, string>;
  cashTransactions!: Table<CashTransaction, string>;
  corporateActions!: Table<CorporateAction, string>;
  dailyHistory!: Table<DailyPortfolioHistory, string>;
  marketData!: Table<MarketData, string>;
  indexData!: Table<IndexData, string>;
  priceAdjustments!: Table<PriceAdjustment, string>;
  meta!: Table<MetaRow, string>;

  constructor(name = 'portfolio-tracker-ir') {
    super(name);
    this.version(1).stores({
      portfolios: 'id, name, createdAt',
      assets: 'id, symbol, instrumentId, updatedAt',
      transactions: 'id, portfolioId, assetId, transactionDate, [portfolioId+assetId], [portfolioId+transactionDate]',
      cashTransactions:
        'id, portfolioId, date, transactionType, relatedTransactionId, relatedCorporateActionId, [portfolioId+date]',
      corporateActions: 'id, portfolioId, assetId, date, actionType, [portfolioId+date]',
      dailyHistory: 'id, portfolioId, date, dirty, [portfolioId+date]',
      marketData: 'id, assetId, date, source, [assetId+date]',
      indexData: 'id, code, date, [code+date]',
      priceAdjustments: 'id, assetId, date, [assetId+date]',
      meta: 'key',
    });
    // نسخه‌های بعدی:
    // this.version(2).stores({ ... }).upgrade(async (tx) => { ... migration ... });
  }
}

export const db = new PortfolioDB();

/** جدول‌هایی که در تراکنش‌های تغییر دفتر کل درگیر می‌شوند */
export function ledgerTables() {
  return [
    db.assets,
    db.transactions,
    db.cashTransactions,
    db.corporateActions,
    db.dailyHistory,
    db.marketData,
    db.indexData,
    db.priceAdjustments,
    db.meta,
  ] as const;
}

/** همهٔ جدول‌های داده */
export function allTables() {
  return [
    db.portfolios,
    db.assets,
    db.transactions,
    db.cashTransactions,
    db.corporateActions,
    db.dailyHistory,
    db.marketData,
    db.indexData,
    db.priceAdjustments,
    db.meta,
  ] as const;
}

export function createTables(kind: 'ledger' | 'all') {
  return kind === 'all' ? [...allTables()] : [...ledgerTables()];
}

/** شناسهٔ یکتا (UUID) با پشتوانهٔ crypto.randomUUID و جایگزین امن */
export function newId(prefix = ''): string {
  const g = globalThis as unknown as { crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array } };
  let id: string;
  if (g.crypto && typeof g.crypto.randomUUID === 'function') {
    id = g.crypto.randomUUID();
  } else {
    const bytes = new Uint8Array(16);
    if (g.crypto && typeof g.crypto.getRandomValues === 'function') g.crypto.getRandomValues(bytes);
    else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return prefix ? `${prefix}_${id}` : id;
}
