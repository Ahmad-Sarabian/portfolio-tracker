/**
 * مدل دادهٔ دامنه — مستقل از React و IndexedDB.
 * تمام مبالغ و مقادیر مالی به‌صورت رشتهٔ اعشاری (Decimal string) ذخیره می‌شوند.
 * واحد استاندارد ذخیره‌سازی برای همهٔ مبالغ: ریال ایران (IRR).
 * واحد نمایش (ریال/تومان) فقط در لایهٔ نمایش اعمال می‌شود.
 * تاریخ‌ها: رشتهٔ ISO میلادی 'YYYY-MM-DD' (منطقهٔ زمانی Asia/Tehran) و زمان‌های ثبت: ISO 8601 UTC.
 */

export type CurrencyUnit = 'IRR' | 'IRT'; // ریال / تومان (فقط نمایش)
export type StorageCurrency = 'IRR';
export type AssetType = 'stock' | 'fund';
export type TransactionType = 'buy' | 'sell';
export type ManualCashType = 'deposit' | 'withdrawal' | 'dividend' | 'initial_balance';
export type DerivedCashType = 'buy' | 'sell' | 'capital_increase_payment';
export type CashTransactionType = ManualCashType | DerivedCashType;
export type CorporateActionType =
  | 'bonus_shares'
  | 'capital_increase'
  | 'stock_split'
  | 'cash_dividend'
  | 'symbol_change';
export type PriceSource = 'tsetmc' | 'manual' | 'file';

export interface PortfolioSettings {
  displayUnit: CurrencyUnit;
}

export interface Portfolio {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  currency: StorageCurrency;
  settings: PortfolioSettings;
}

export interface Asset {
  id: string;
  symbol: string;
  name: string;
  assetType: AssetType;
  market: string;
  /** کد نماد در TSETMC (insCode) */
  instrumentId: string;
  /** آخرین قیمت معامله (ریال) — نمایشی؛ منبع محاسبات، جدول MarketData است */
  lastPrice: string | null;
  /** تاریخ دادهٔ قیمت (ISO) */
  lastPriceDate: string | null;
  /** در پرتفوی کاربر است یا فقط برای مقایسهٔ عملکرد افزوده شده است */
  inPortfolio: boolean;
  /** نماد داخل پرتفوی علاوه بر پرتفوی، در فهرست مقایسهٔ عملکرد هم نمایش داده شود */
  inComparison?: boolean;
  isin: string | null;
  sector: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * نمادی که می‌تواند در نمودار مقایسهٔ عملکرد (بر مبنای قیمت پایانی تعدیل‌شده) نمایش داده شود:
 * یا نمادی که فقط برای مقایسه افزوده شده، یا نماد داخل پرتفوی که کاربر آن را به فهرست مقایسه هم افزوده است.
 */
export function isComparableAsset(a: Pick<Asset, 'inPortfolio' | 'inComparison'>): boolean {
  return !a.inPortfolio || a.inComparison === true;
}

export interface Transaction {
  id: string;
  portfolioId: string;
  assetId: string;
  transactionType: TransactionType;
  /** تعداد واحد */
  quantity: string;
  /** قیمت هر واحد به ریال */
  price: string;
  /** کارمزد کل معامله به ریال */
  commission: string;
  /** تاریخ معامله (ISO میلادی) */
  transactionDate: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface CashTransaction {
  id: string;
  portfolioId: string;
  transactionType: CashTransactionType;
  /** مبلغ علامت‌دار به ریال: مثبت = ورود وجه، منفی = خروج وجه */
  amount: string;
  date: string;
  description: string;
  /** برای گردش‌های خودکار خرید/فروش: شناسهٔ معاملهٔ متناظر */
  relatedTransactionId: string | null;
  /** برای گردش‌های خودکار ناشی از رویداد شرکتی (سود نقدی / پرداخت افزایش سرمایه) */
  relatedCorporateActionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CorporateAction {
  id: string;
  portfolioId: string;
  assetId: string;
  actionType: CorporateActionType;
  /** تاریخ اعمال (ISO میلادی) */
  date: string;
  /** سهام جایزه: تعداد سهم جایزه به ازای هر سهم موجود | افزایش سرمایه: سهم جدید به ازای هر سهم موجود | تجزیه/تجمیع: ضریب جدید/قدیم */
  ratio: string | null;
  /** سود نقدی: مبلغ به ازای هر سهم (ریال) */
  dividendPerShare: string | null;
  /** افزایش سرمایه: مبلغ پرداختی به ازای هر سهم جدید (ریال)؛ صفر یا خالی = افزایش سرمایه از محل تجدید ارزیابی/اندوخته (رایگان) */
  subscriptionPrice: string | null;
  /** تغییر نماد: دارایی جدید که ادامهٔ دارایی قدیم است */
  newAssetId: string | null;
  newSymbol: string | null;
  newName: string | null;
  newInstrumentId: string | null;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface SnapshotPosition {
  assetId: string;
  symbol: string;
  quantity: string;
  /** قیمت پایانی به‌کاررفته (ریال)؛ null اگر قیمتی در دسترس نبوده */
  price: string | null;
  /** تاریخ آخرین قیمت پایانی در دسترس تا روز Snapshot */
  priceDate: string | null;
  value: string;
  costBasis: string;
}

export interface DailyPortfolioHistory {
  id: string;
  portfolioId: string;
  date: string;
  totalAssetValue: string;
  cashBalance: string;
  totalPortfolioValue: string;
  realizedPnL: string;
  unrealizedPnL: string;
  totalPnL: string;
  dividendsReceived: string;
  /** بازده وزنی زمانی تجمعی از ابتدا؛ null اگر زنجیرهٔ بازده معتبر نباشد */
  twr: string | null;
  dailyReturn: string | null;
  /** خالص جریان نقدی خارجی (واریز − برداشت) تخصیص‌یافته به این روز */
  netFlow: string;
  positions: SnapshotPosition[];
  unpricedAssetIds: string[];
  isPartial: boolean;
  marketDataTimestamp: string | null;
  /** نیازمند محاسبهٔ مجدد پس از تغییر رویدادهای گذشته */
  dirty: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MarketData {
  id: string;
  assetId: string;
  date: string;
  closingPrice: string;
  lastPrice: string | null;
  nav: string | null;
  source: PriceSource;
  updatedAt: string;
}

export interface IndexData {
  id: string;
  code: string;
  name: string;
  date: string;
  value: string;
  source: string;
  updatedAt: string;
}

export interface PriceAdjustment {
  id: string;
  assetId: string;
  /** تاریخی که TSETMC برای آن تعدیل قیمت اعلام کرده (آخرین روز قبل از اعمال) */
  date: string;
  adjustedClosing: string;
  rawClosing: string;
  updatedAt: string;
}

export interface MarketStatus {
  lastMarketDate: string | null;
  fetchedAt: string | null;
  source: string;
  lastError: string | null;
  indexStatus: Record<string, { lastDate: string | null; fetchedAt: string; count: number }>;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

/** ورودی خام یک رویداد مالی برای موتور محاسبات */
export interface LedgerDataset {
  transactions: Transaction[];
  cashTransactions: CashTransaction[];
  corporateActions: CorporateAction[];
}

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
