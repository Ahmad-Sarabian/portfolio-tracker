import { Dec, ONE, ZERO } from '../decimal';
import { daysBetweenISO } from '../calendar';

/**
 * TWR — بازده وزنی زمانی (Time Weighted Return).
 *
 * برای هر روز: r_t = V_t / (V_{t−1} + F_t) − 1
 * که V_t ارزش پایان روز، V_{t−1} ارزش پایان روز معاملاتی قبل و F_t خالص جریان نقدی خارجی
 * تخصیص‌یافته به روز t است (جریان‌ها در ابتدای روز فرض می‌شوند؛ استاندارد GIPS برای جریان‌های روزانه).
 * بازده تجمعی = Π(1 + r_t) − 1
 *
 * اگر در روزی مخرج نامعتبر باشد یا ارزش منفی شود، آن روز «نامعتبر» علامت می‌خورد و
 * بازده تجمعی از آن روز به بعد null می‌شود (به‌جای نمایش عدد اشتباه).
 */

export interface TwrInput {
  date: string;
  /** ارزش کل پرتفوی در پایان روز */
  value: Dec;
  /** خالص جریان خارجی تخصیص‌یافته به این روز (مثبت = ورود سرمایه) */
  netFlow: Dec;
  /** false = دادهٔ این روز ناقص است (مثلاً دارایی بدون قیمت)؛ بازده این روز نامعتبر می‌شود */
  valid?: boolean;
}

export interface TwrPoint {
  date: string;
  dailyReturn: Dec | null;
  /** ضریب تجمعی (1 + TWR) از ابتدا؛ null اگر زنجیره معتبر نباشد */
  cumulativeFactor: Dec | null;
  twr: Dec | null;
}

export function computeTwrSeries(inputs: TwrInput[]): TwrPoint[] {
  const sorted = [...inputs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let prevValue = ZERO;
  let factor = ONE;
  let chainValid = true;
  const out: TwrPoint[] = [];
  for (const item of sorted) {
    const denom = prevValue.plus(item.netFlow);
    let dailyReturn: Dec | null = null;
    if (item.valid === false) {
      // دادهٔ روز ناقص است (ارزش‌گذاری کامل ممکن نبوده)؛ عدد بازده ساخته نمی‌شود.
      chainValid = false;
      dailyReturn = null;
    } else if (denom.greaterThan(0) && item.value.greaterThanOrEqualTo(0)) {
      const f = item.value.div(denom);
      dailyReturn = f.minus(1);
      if (chainValid) factor = factor.times(f);
    } else if (denom.isZero() && item.value.isZero()) {
      dailyReturn = Dec(0);
    } else {
      // دادهٔ ناکافی: مثلاً ورود سرمایه ثبت نشده یا ارزش منفی ناشی از موجودی نقد منفی
      chainValid = false;
      dailyReturn = null;
    }
    out.push({
      date: item.date,
      dailyReturn,
      cumulativeFactor: chainValid ? factor : null,
      twr: chainValid ? factor.minus(1) : null,
    });
    prevValue = item.value;
  }
  return out;
}

export interface TwrRangeResult {
  /** بازده دوره به‌صورت کسر (0.1 = ۱۰٪)؛ null اگر داده کافی نباشد */
  twr: Dec | null;
  days: number;
  /** بازده سالانه‌شده (هندسی) در صورت امکان */
  annualized: Dec | null;
}

/** بازده TWR بازهٔ (startDate, endDate] بر مبنای سری روزانهٔ محاسبه‌شده */
export function twrOverRange(series: TwrPoint[], startDate: string | null, endDate: string): TwrRangeResult {
  const inRange = series.filter((p) => p.date <= endDate && (startDate === null || p.date > startDate));
  if (inRange.length === 0) return { twr: null, days: 0, annualized: null };
  let factor = ONE;
  for (const p of inRange) {
    if (p.dailyReturn === null) return { twr: null, days: 0, annualized: null };
    factor = factor.times(ONE.plus(p.dailyReturn));
  }
  const firstDate = startDate ?? inRange[0].date;
  const days = Math.max(1, daysBetweenISO(firstDate, endDate));
  const twr = factor.minus(1);
  const annualized = annualizeRatio(twr, days);
  return { twr, days, annualized };
}

/** سالانه‌سازی بازده هندسی: (1 + r)^(365/days) − 1؛ برای بازه‌های کمتر از یک روز null */
export function annualizeRatio(ratio: Dec, days: number): Dec | null {
  if (days < 1) return null;
  if (ratio.lessThanOrEqualTo(-1)) return null;
  const factor = ONE.plus(ratio);
  if (factor.lessThanOrEqualTo(0)) return null;
  if (days === 365) return ratio;
  const exponent = Dec(365).div(days);
  return factor.pow(exponent).minus(1);
}

/** ضریب تجمعی → شاخص مبنای ۱۰۰ */
export function indexFromFactor(factor: Dec | null, base = 100): Dec | null {
  if (factor === null) return null;
  return factor.times(base);
}
