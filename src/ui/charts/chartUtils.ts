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

const NBSP = '\u00A0';

/** گام «گرد» (۱، ۲، ۲٫۵، ۵ یا ۱۰ ضربدر توان ده) برای تیک‌های محور */
function niceStep(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / mag;
  const mult = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return mult * mag;
}

function decimalsForStep(step: number): number {
  let decimals = 0;
  while (decimals < 4 && Math.abs(step * Math.pow(10, decimals) - Math.round(step * Math.pow(10, decimals))) > 1e-6) decimals++;
  return decimals;
}

export interface NiceLinearAxis {
  domain: [number, number];
  ticks: number[];
  decimals: number;
}

/**
 * محور خطی با گام‌های گرد و دامنهٔ متناسب؛ تیک‌ها همیشه متمایزند و با precision کافی قالب‌بندی می‌شوند
 * تا برچسب‌های تکراری یا رند‌شدهٔ گمراه‌کننده ساخته نشود.
 */
export function niceLinearAxis(min: number, max: number, targetTicks = 4): NiceLinearAxis {
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (lo === hi) {
    const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 0.1 : 1;
    lo -= pad;
    hi += pad;
  }
  const step = niceStep((hi - lo) / Math.max(1, targetTicks));
  const start = Math.floor(lo / step + 1e-9) * step;
  const end = Math.ceil(hi / step - 1e-9) * step;
  const count = Math.max(1, Math.round((end - start) / step));
  const ticks: number[] = [];
  for (let i = 0; i <= count; i++) ticks.push(Number((start + i * step).toPrecision(12)));
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks, decimals: decimalsForStep(step) };
}

/** مقیاس نمایشی محور مبالغ (همت/میلیارد/میلیون/هزار) بر اساس بزرگ‌ترین مقدار مطلق */
function pickAmountScale(maxAbs: number): { divisor: number; suffix: string } {
  if (maxAbs >= 1_000_000_000_000) return { divisor: 1_000_000_000_000, suffix: 'همت' };
  if (maxAbs >= 1_000_000_000) return { divisor: 1_000_000_000, suffix: 'میلیارد' };
  if (maxAbs >= 1_000_000) return { divisor: 1_000_000, suffix: 'میلیون' };
  if (maxAbs >= 1_000) return { divisor: 1_000, suffix: 'هزار' };
  return { divisor: 1, suffix: '' };
}

export interface AmountAxis extends NiceLinearAxis {
  format: (value: number) => string;
}

/**
 * محور مبالغ برای نمودارها: گام و دقت را از گسترهٔ داده می‌گیرد (مثلاً «۴٫۹ میلیون» تا «۵٫۳ میلیون»)
 * و بین عدد و واحد فاصلهٔ بدون شکست (NBSP) می‌گذارد تا برچسب‌ها روی موبایل دوخطی نشوند.
 */
export function buildAmountAxis(min: number, max: number, targetTicks = 4): AmountAxis {
  const safeMin = Number.isFinite(min) ? min : 0;
  const safeMax = Number.isFinite(max) ? max : 0;
  const { divisor, suffix } = pickAmountScale(Math.max(Math.abs(safeMin), Math.abs(safeMax)));
  const scaled = niceLinearAxis(safeMin / divisor, safeMax / divisor, targetTicks);
  const ticks = scaled.ticks.map((t) => Number((t * divisor).toPrecision(12)));
  const format = (value: number) => {
    const v = value / divisor;
    if (suffix && Math.abs(v) < 1e-9) return formatDecimal(0, { maxFractionDigits: 0 });
    const sign = v < 0 ? '−' : '';
    // دقت ثابت برای همهٔ تیک‌ها تا برچسب‌ها هم‌شکل بمانند (مثلاً «۵٫۰۰» در کنار «۵٫۰۵»)
    const body = formatDecimal(Math.abs(v), { maxFractionDigits: scaled.decimals, minFractionDigits: scaled.decimals });
    return suffix ? `${sign}${body}${NBSP}${suffix}` : `${sign}${body}`;
  };
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks, decimals: scaled.decimals, format };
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
