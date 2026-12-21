import Decimal from 'decimal.js';

/**
 * پیکربندی سراسری حساب اعشاری.
 * دقت ۳۴ رقم معنادار برای محاسبات مالی (قیمت × تعداد، میانگین موزون، XIRR) کافی است
 * و خطای شناور (binary floating point) جاوااسکریپت را حذف می‌کند.
 */
Decimal.set({
  precision: 34,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 50,
});

export type Dec = Decimal;
export const Dec = (value: string | number | Decimal): Decimal =>
  value instanceof Decimal ? value : new Decimal(value);

export const ZERO = new Decimal(0);
export const ONE = new Decimal(1);

/** تبدیل Decimal به رشتهٔ متعارف (بدون نماد علمی، بدون صفرهای انتهایی). */
export function decToString(d: Decimal): string {
  if (d.isZero()) return '0';
  let s = d.toFixed();
  if (s.includes('.')) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s === '-0' ? '0' : s;
}

/** رشتهٔ ذخیره‌شده در دیتابیس یا ورودی را به Decimal تبدیل می‌کند (خطا در ورودی نامعتبر). */
export function parseDec(value: string | number | null | undefined): Decimal {
  if (value === null || value === undefined || value === '') return new Decimal(0);
  return new Decimal(value);
}

export function sumDec(values: Iterable<string | number | Decimal>): Decimal {
  let total = new Decimal(0);
  for (const v of values) {
    total = total.plus(v instanceof Decimal ? v : new Decimal(v));
  }
  return total;
}

/** گرد کردن پولی به تعداد رقم اعشار مشخص (فقط در لایهٔ نمایش استفاده می‌شود). */
export function roundDec(d: Decimal, dp = 0): Decimal {
  return d.toDecimalPlaces(dp, Decimal.ROUND_HALF_UP);
}

export function isDecimalString(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    // eslint-disable-next-line no-new
    new Decimal(value);
    return true;
  } catch {
    return false;
  }
}

export function minDec(a: Decimal, b: Decimal): Decimal {
  return a.lessThan(b) ? a : b;
}

export function maxDec(a: Decimal, b: Decimal): Decimal {
  return a.greaterThan(b) ? a : b;
}

export function clampDec(v: Decimal, lo: Decimal, hi: Decimal): Decimal {
  if (v.lessThan(lo)) return lo;
  if (v.greaterThan(hi)) return hi;
  return v;
}
