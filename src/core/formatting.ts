import Decimal from 'decimal.js';
import { RIAL_PER_TOMAN } from './constants';
import type { CurrencyUnit } from './types';
import { isoToJalali, JALALI_MONTHS, timeTehran, toJalaliWeekdayName } from './calendar';
import { Dec, decToString } from './decimal';

/**
 * لایهٔ قالب‌بندی نمایش: ارقام فارسی، جداکنندهٔ هزارگان، تبدیل ریال/تومان.
 * این توابع هیچ‌گاه برای محاسبه استفاده نمی‌شوند؛ فقط خروجی موتور مالی را برای نمایش آماده می‌کنند.
 */

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const THOUSANDS_SEP = '٬';
const DECIMAL_SEP = '٫';

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

/** تبدیل ارقام فارسی/عربی به لاتین */
export function toLatinDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * پاک‌سازی ورودی عددی کاربر: ارقام فارسی/عربی → لاتین، حذف جداکننده‌ها و فاصله‌ها،
 * تبدیل ممیز فارسی/عربی به نقطه. خروجی برای Decimal آماده است.
 */
export function normalizeNumericInput(raw: string): string {
  let s = toLatinDigits(raw).trim();
  s = s.replace(/[٬,،\s_]/g, '').replace(/[٫]/g, '.').replace(/[−–—]/g, '-');
  return s;
}

/** رشتهٔ نرمال‌شدهٔ Decimal را با جداکنندهٔ هزارگان و ارقام فارسی قالب‌بندی می‌کند. */
export function formatDecimal(
  value: Decimal | string | number,
  opts: { maxFractionDigits?: number; minFractionDigits?: number } = {},
): string {
  const maxDp = opts.maxFractionDigits ?? 0;
  const d = value instanceof Decimal ? value : Dec(value);
  const neg = d.isNegative() && !d.isZero();
  const rounded = d.abs().toDecimalPlaces(maxDp, Decimal.ROUND_HALF_UP);
  let [intPart, fracPart = ''] = decToString(rounded).split('.');
  if (opts.minFractionDigits !== undefined && fracPart.length < opts.minFractionDigits) {
    fracPart = fracPart.padEnd(opts.minFractionDigits, '0');
  }
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, THOUSANDS_SEP);
  const body = fracPart ? `${grouped}${DECIMAL_SEP}${fracPart}` : grouped;
  return toPersianDigits(neg ? `-${body}` : body);
}

/** تبدیل مبلغ ریالی به واحد نمایش (ریال یا تومان) */
export function toDisplayUnit(rial: Decimal, unit: CurrencyUnit): Decimal {
  return unit === 'IRT' ? rial.div(RIAL_PER_TOMAN) : rial;
}

export function displayUnitLabel(unit: CurrencyUnit): string {
  return unit === 'IRT' ? 'تومان' : 'ریال';
}

/** واحد نمایش پیش‌فرض برای هر رقم اعشار: ریال → ۰ رقم، تومان → ۱ رقم (برای کارمزدها و میانگین‌های اعشاری) */
export function defaultMaxFractionDigits(unit: CurrencyUnit): number {
  return unit === 'IRT' ? 1 : 0;
}

export interface MoneyFormatOptions {
  /** نمایش علامت + برای مقادیر مثبت (برای سود/زیان) */
  signed?: boolean;
  maxFractionDigits?: number;
  withUnit?: boolean;
}

/** قالب‌بندی مبلغ ریالی برای نمایش؛ تبدیل به تومان فقط در همین‌جا انجام می‌شود. */
export function formatMoney(
  rial: Decimal | string | null | undefined,
  unit: CurrencyUnit,
  opts: MoneyFormatOptions = {},
): string {
  if (rial === null || rial === undefined) return '—';
  const d = rial instanceof Decimal ? rial : Dec(rial);
  const shown = toDisplayUnit(d, unit);
  const maxDp = opts.maxFractionDigits ?? defaultMaxFractionDigits(unit);
  // علامت منفی/مثبت فقط همین‌جا اضافه می‌شود؛ formatDecimal مقدار مطلق را قالب‌بندی می‌کند تا علامت دوبار چاپ نشود
  const body = formatDecimal(shown.abs(), { maxFractionDigits: maxDp });
  const roundsToZero = shown.abs().toDecimalPlaces(maxDp, Decimal.ROUND_HALF_UP).isZero();
  const sign = roundsToZero ? '' : d.isNegative() ? '−' : opts.signed ? '+' : '';
  return opts.withUnit ? `${sign}${body} ${displayUnitLabel(unit)}` : `${sign}${body}`;
}

/** قالب‌بندی قیمت هر واحد (ریال → واحد نمایش) */
export function formatPrice(
  rial: Decimal | string | null | undefined,
  unit: CurrencyUnit,
  opts: { withUnit?: boolean } = {},
): string {
  if (rial === null || rial === undefined) return '—';
  const d = rial instanceof Decimal ? rial : Dec(rial);
  const shown = toDisplayUnit(d, unit);
  const body = formatDecimal(shown, { maxFractionDigits: unit === 'IRT' ? 1 : 0 });
  return opts.withUnit ? `${body} ${displayUnitLabel(unit)}` : body;
}

/** نسبت (مثلاً 0.1234) → درصد با ارقام فارسی؛ null → '—' */
export function formatPercent(
  ratio: Decimal | string | null | undefined,
  opts: { signed?: boolean; maxFractionDigits?: number } = {},
): string {
  if (ratio === null || ratio === undefined) return '—';
  const d = ratio instanceof Decimal ? ratio : Dec(ratio);
  if (!d.isFinite()) return '—';
  const pct = d.times(100);
  const maxDp = opts.maxFractionDigits ?? 2;
  // مانند formatMoney: علامت فقط یک‌بار اضافه می‌شود و formatDecimal مقدار مطلق را قالب‌بندی می‌کند
  const body = formatDecimal(pct.abs(), { maxFractionDigits: maxDp });
  const roundsToZero = pct.abs().toDecimalPlaces(maxDp, Decimal.ROUND_HALF_UP).isZero();
  const sign = roundsToZero ? '' : pct.isNegative() ? '−' : opts.signed ? '+' : '';
  return `${sign}${body}٪`;
}

/** تعداد واحد/سهم با ارقام فارسی */
export function formatQuantity(qty: Decimal | string | null | undefined): string {
  if (qty === null || qty === undefined) return '—';
  const d = qty instanceof Decimal ? qty : Dec(qty);
  return formatDecimal(d, { maxFractionDigits: 4 });
}

export function formatNumberFa(n: number | string): string {
  return toPersianDigits(String(n));
}

/** تاریخ شمسی کوتاه با ارقام فارسی: '۱۴۰۵/۰۹/۲۹' */
export function formatJalaliNumeric(iso: string | null | undefined): string {
  if (!iso) return '—';
  const j = isoToJalali(iso);
  return toPersianDigits(`${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`);
}

/** تاریخ شمسی بلند: 'شنبه ۲۹ آذر ۱۴۰۵' یا '۲۹ آذر ۱۴۰۵' */
export function formatJalaliLong(iso: string | null | undefined, opts: { withWeekday?: boolean; withYear?: boolean } = {}): string {
  if (!iso) return '—';
  const j = isoToJalali(iso);
  const parts: string[] = [];
  if (opts.withWeekday) parts.push(toJalaliWeekdayName(iso));
  parts.push(toPersianDigits(String(j.jd)));
  parts.push(JALALI_MONTHS[j.jm - 1]);
  if (opts.withYear !== false) parts.push(toPersianDigits(String(j.jy)));
  return parts.join(' ');
}

/** زمان ISO (UTC) → '۲۹ آذر ۱۴۰۵ — ۱۵:۳۰' به وقت تهران */
export function formatDateTimeTehran(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '—';
  const isoDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(dt);
  return `${formatJalaliLong(isoDate)} — ${toPersianDigits(timeTehran(dt))}`;
}

export function formatClockTehran(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return '—';
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return '—';
  return toPersianDigits(timeTehran(dt));
}

/** 'YYYYMMDD' یا 'YYYY-MM-DD' → ISO */
export function normalizeMarketDate(raw: string | number): string | null {
  const s = String(raw).trim();
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}
