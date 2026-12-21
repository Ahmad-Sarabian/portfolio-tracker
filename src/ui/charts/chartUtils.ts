import { JALALI_MONTHS, isoToJalali } from '@/core/calendar';
import { formatDecimal, formatJalaliLong, toPersianDigits } from '@/core/formatting';
import { displayUnitLabel } from '@/core/formatting';
import type { CurrencyUnit } from '@/core/types';

/**
 * ابزار نمودارها: تبدیل ارقام ریالی به عدد نمایشی (فقط برای مختصات SVG) و برچسب‌های محور.
 * محاسبات مالی همچنان در موتور مالی با Decimal انجام می‌شود؛ این‌جا صرفاً نمایش است.
 */

export function rialToChartNumber(rial: string | number, unit: CurrencyUnit): number {
  const n = typeof rial === 'number' ? rial : Number(rial);
  if (!Number.isFinite(n)) return 0;
  return unit === 'IRT' ? n / 10 : n;
}

/** تبدیل متقابل عدد نمایشی به ریال (فقط برای محور/فرم‌ها) */
export function chartNumberToRial(value: number, unit: CurrencyUnit): number {
  return unit === 'IRT' ? value * 10 : value;
}

/** برچسب فشردهٔ محور مبالغ (به واحد نمایش) */
export function axisAmountTick(value: number, unit: CurrencyUnit): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  let body: string;
  if (abs >= 1_000_000_000_000) body = `${toPersianDigits((abs / 1_000_000_000_000).toFixed(abs >= 10_000_000_000_000 ? 0 : 1))} همت`;
  else if (abs >= 1_000_000_000) body = `${toPersianDigits((abs / 1_000_000_000).toFixed(abs >= 10_000_000_000 ? 0 : 1))} میلیارد`;
  else if (abs >= 1_000_000) body = `${toPersianDigits((abs / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1))} میلیون`;
  else if (abs >= 1_000) body = `${toPersianDigits((abs / 1_000).toFixed(abs >= 10_000 ? 0 : 1))} هزار`;
  else body = formatDecimal(abs, { maxFractionDigits: 1 });
  void unit;
  return `${sign}${body}`;
}

/** برچسب محور تاریخ: «۲۹ آذر» یا با سال */
export function axisDateTick(iso: string, opts: { withYear?: boolean } = {}): string {
  const j = isoToJalali(iso);
  const base = `${toPersianDigits(String(j.jd))} ${JALALI_MONTHS[j.jm - 1]}`;
  return opts.withYear ? `${base} ${toPersianDigits(String(j.jy).slice(2))}` : base;
}

export function tooltipDateLabel(iso: string): string {
  return formatJalaliLong(iso, { withWeekday: true });
}

export function tooltipAmount(value: number, unit: CurrencyUnit, signed = false): string {
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  const body = formatDecimal(Math.abs(value), { maxFractionDigits: unit === 'IRT' ? 1 : 0 });
  return `${sign}${body} ${displayUnitLabel(unit)}`;
}

export function tooltipIndex(value: number): string {
  return formatDecimal(value, { maxFractionDigits: 2 });
}
