import type {
  AssetType,
  CashTransactionType,
  CorporateActionType,
  ManualCashType,
  TransactionType,
} from './types';

/** واحد استاندارد ذخیره‌سازی مبالغ */
export const STORAGE_CURRENCY = 'IRR' as const;
export const RIAL_PER_TOMAN = 10;

export const DEFAULT_PORTFOLIO_ID = 'default';

export const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  stock: 'سهام',
  fund: 'صندوق سرمایه‌گذاری',
};

export const TX_TYPE_LABELS: Record<TransactionType, string> = {
  buy: 'خرید',
  sell: 'فروش',
};

export const CASH_TYPE_LABELS: Record<CashTransactionType, string> = {
  deposit: 'واریز وجه',
  withdrawal: 'برداشت وجه',
  dividend: 'سود نقدی',
  initial_balance: 'موجودی اولیه',
  buy: 'خرید دارایی',
  sell: 'فروش دارایی',
  capital_increase_payment: 'پرداخت افزایش سرمایه',
};

export const MANUAL_CASH_TYPES: ManualCashType[] = ['deposit', 'withdrawal', 'dividend', 'initial_balance'];

export const CASH_TYPE_DIRECTION: Record<CashTransactionType, 'in' | 'out' | 'both'> = {
  deposit: 'in',
  withdrawal: 'out',
  dividend: 'in',
  initial_balance: 'both',
  buy: 'out',
  sell: 'in',
  capital_increase_payment: 'out',
};

export const CA_TYPE_LABELS: Record<CorporateActionType, string> = {
  bonus_shares: 'سهام جایزه',
  capital_increase: 'افزایش سرمایه',
  stock_split: 'تجزیه / تجمیع سهام',
  cash_dividend: 'سود نقدی مجمع',
  symbol_change: 'تغییر نماد',
};

export const CA_TYPE_HINTS: Record<CorporateActionType, string> = {
  bonus_shares: 'به ازای هر سهم موجود، چند سهم جایزه به تعداد دارایی اضافه می‌شود و بهای تمام‌شده تغییری نمی‌کند.',
  capital_increase:
    'به ازای هر سهم موجود، تعداد سهم جدید اضافه می‌شود. اگر افزایش سرمایه با پرداخت وجه باشد، مبلغ پرداختی از موجودی نقد کسر و به بهای تمام‌شده اضافه می‌شود.',
  stock_split:
    'ضریب جدید به قدیم: تجزیه سهام ضریب بزرگ‌تر از ۱ (مثلاً ۲ برای دو برابر شدن) و تجمیع ضریب کوچک‌تر از ۱ (مثلاً ۰٫۱ برای ده‌به‌یک شدن) دارد. بهای تمام‌شدهٔ کل ثابت می‌ماند.',
  cash_dividend:
    'مبلغ سود نقدی به ازای هر سهم، به تعداد دارایی در تاریخ اعمال به موجودی نقد اضافه می‌شود و جزو درآمد سرمایه‌گذاری است.',
  symbol_change: 'دارایی با حفظ تعداد و بهای تمام‌شده به نماد جدید منتقل می‌شود.',
};

/**
 * شاخص‌های مرجع مقایسه در TSETMC (کدهای رسمی ابزار شاخص).
 */
export const MARKET_INDICES = [
  { code: '32097828799138957', key: 'tedpix', name: 'شاخص کل', shortName: 'شاخص کل' },
  { code: '67130298613737946', key: 'equal', name: 'شاخص کل هم‌وزن', shortName: 'هم‌وزن' },
] as const;

export const TSETMC_BASE_URL = 'https://cdn.tsetmc.com/api';

export const STALE_PRICE_NOTE = 'قیمت قدیمی است و به‌عنوان قیمت به‌روز نمایش داده نمی‌شود.';

export const APP_NAME = 'رهگیر پرتفوی';
export const APP_VERSION = '1.0.0';
