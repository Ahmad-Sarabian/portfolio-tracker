import { Dec, ONE, ZERO } from '../decimal';
import { daysBetweenISO } from '../calendar';

/**
 * XIRR / MWR — بازده وزنی پول (Money Weighted Return).
 *
 * جریان‌های نقدی از دید سرمایه‌گذار:
 *   ورود سرمایه (واریز / موجودی اولیهٔ مثبت) → منفی
 *   خروج سرمایه (برداشت / موجودی اولیهٔ منفی) → مثبت
 *   ارزش نهایی پرتفوی → مثبت در تاریخ ارزش‌گذاری
 *
 * معادله: Σ CF_i / (1 + r)^((d_i − d_0) / 365) = 0
 * حل عددی: نیوتن–رافسون با مشتق تحلیلی؛ در صورت واگرایی/خروج از دامنه، جست‌وجوی بازه و نصف‌کردن متوالی (bisection).
 * همهٔ ارزیابی‌ها با حساب اعشاری Decimal انجام می‌شود.
 * اگر داده برای محاسبهٔ بازده کافی نباشد، به‌جای عدد اشتباه، وضعیت مشخص برگردانده می‌شود.
 */

export interface XirrFlow {
  date: string; // ISO
  amount: Dec;
}

export type XirrStatus = 'ok' | 'insufficient_data' | 'no_sign_change' | 'no_convergence';

export interface XirrResult {
  status: XirrStatus;
  /** نرخ سالانه به‌صورت کسر اعشاری (0.25 = ۲۵٪)؛ فقط وقتی status === 'ok' */
  rate: Dec | null;
  message: string | null;
  iterations: number;
}

const MAX_ABS_RATE = Dec('1e6');
const MIN_RATE = Dec('-0.999999');
const NPV_TOLERANCE = Dec('1e-14');
const RATE_TOLERANCE = Dec('1e-12');

function fail(status: XirrStatus, message: string, iterations = 0): XirrResult {
  return { status, rate: null, message, iterations };
}

export function solveXirr(flowsIn: XirrFlow[]): XirrResult {
  const flows: Array<{ date: string; amount: Dec; t: Dec }> = flowsIn
    .filter((f) => f.amount && !Dec(f.amount).isZero())
    .map((f): { date: string; amount: Dec; t: Dec } => ({ date: f.date, amount: Dec(f.amount), t: ZERO }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  if (flows.length < 2) {
    return fail('insufficient_data', 'برای محاسبهٔ بازده پولی حداقل دو جریان نقدی در دو تاریخ متفاوت لازم است.');
  }
  const firstDate = flows[0].date;
  const lastDate = flows[flows.length - 1].date;
  if (firstDate === lastDate) {
    return fail('insufficient_data', 'جریان‌های نقدی در یک روز ثبت شده‌اند؛ بازهٔ زمانی برای محاسبهٔ بازده کافی نیست.');
  }
  let hasPos = false;
  let hasNeg = false;
  for (const f of flows) {
    if (f.amount.greaterThan(0)) hasPos = true;
    if (f.amount.lessThan(0)) hasNeg = true;
    f.t = Dec(daysBetweenISO(firstDate, f.date)).div(365);
  }
  if (!hasPos || !hasNeg) {
    return fail('no_sign_change', 'جریان‌های نقدی فقط ورودی یا فقط خروجی هستند؛ بازده قابل محاسبه نیست.');
  }

  const npvAt = (r: Dec): Dec => {
    const base = ONE.plus(r);
    let sum = ZERO;
    for (const f of flows) {
      if (f.t.isZero()) sum = sum.plus(f.amount);
      else sum = sum.plus(f.amount.div(base.pow(f.t)));
    }
    return sum;
  };

  const dNpvAt = (r: Dec): Dec => {
    const base = ONE.plus(r);
    let sum = ZERO;
    for (const f of flows) {
      if (f.t.isZero()) continue;
      sum = sum.plus(f.amount.times(f.t.negated()).div(base.pow(f.t.plus(1))));
    }
    return sum;
  };

  // ۱) نیوتن–رافسون
  let r = Dec('0.2');
  let iterations = 0;
  for (let i = 0; i < 80; i++) {
    iterations = i + 1;
    const f = npvAt(r);
    if (f.abs().lessThanOrEqualTo(NPV_TOLERANCE)) {
      return { status: 'ok', rate: r, message: null, iterations };
    }
    const df = dNpvAt(r);
    if (df.isZero() || !df.isFinite()) break;
    let next = r.minus(f.div(df));
    if (!next.isFinite() || next.lessThanOrEqualTo(MIN_RATE) || next.greaterThan(MAX_ABS_RATE)) break;
    // میرایی گام‌های بزرگ برای پایداری
    const step = next.minus(r);
    if (step.abs().greaterThan(Dec('1'))) {
      next = r.plus(step.div(step.abs()).times(0.5));
    }
    if (next.minus(r).abs().lessThanOrEqualTo(RATE_TOLERANCE)) {
      r = next;
      iterations = i + 2;
      if (npvAt(r).abs().lessThanOrEqualTo(Dec('1e-8'))) {
        return { status: 'ok', rate: r, message: null, iterations };
      }
      break;
    }
    r = next;
  }

  // ۲) جست‌وجوی بازه و نصف‌کردن متوالی
  const grid: string[] = [];
  for (let x = -0.99; x < -0.5; x += 0.05) grid.push(String(x));
  for (let x = -0.5; x < 1; x += 0.05) grid.push(String(x));
  for (let x = 1; x <= 5; x += 0.25) grid.push(String(x));
  grid.push('6', '8', '10', '15', '20', '30', '50', '100', '500', '1000', '100000');
  const points = grid.map((g) => Dec(g));
  let lo: Dec | null = null;
  let hi: Dec | null = null;
  let fLo = ZERO;
  let prevR = points[0];
  let prevF = npvAt(prevR);
  if (prevF.isZero()) return { status: 'ok', rate: prevR, message: null, iterations };
  for (let i = 1; i < points.length; i++) {
    const curR = points[i];
    const curF = npvAt(curR);
    if (curF.isZero()) return { status: 'ok', rate: curR, message: null, iterations };
    if (prevF.isNegative() !== curF.isNegative()) {
      lo = prevR;
      hi = curR;
      fLo = prevF;
      break;
    }
    prevR = curR;
    prevF = curF;
  }
  if (lo === null || hi === null || !fLo.isFinite()) {
    return fail('no_convergence', 'حل عددی نرخ بازده همگرا نشد؛ جریان‌های نقدی را بازبینی کنید.', iterations);
  }
  let low: Dec = lo;
  let high: Dec = hi;
  let fLow: Dec = fLo;
  for (let i = 0; i < 240; i++) {
    iterations++;
    const mid: Dec = low.plus(high).div(2);
    const fMid: Dec = npvAt(mid);
    if (fMid.isZero() || high.minus(low).abs().lessThanOrEqualTo(RATE_TOLERANCE)) {
      return { status: 'ok', rate: mid, message: null, iterations };
    }
    if (fMid.isNegative() === fLow.isNegative()) {
      low = mid;
      fLow = fMid;
    } else {
      high = mid;
    }
  }
  return { status: 'ok', rate: low.plus(high).div(2), message: null, iterations };
}

/**
 * ساخت جریان‌های نقدی XIRR از جریان‌های خارجی پرتفوی و ارزش نهایی.
 * externalFlows: مبالغ علامت‌دار از دید پرتفوی (مثبت = ورود سرمایه).
 */
export function buildXirrFlows(
  externalFlows: Array<{ date: string; amount: string | Dec }>,
  terminal: { date: string; value: string | Dec } | null,
): XirrFlow[] {
  const flows: XirrFlow[] = [];
  for (const f of externalFlows) {
    const amt = Dec(f.amount);
    if (amt.isZero()) continue;
    flows.push({ date: f.date, amount: amt.negated() }); // ورود سرمایه = جریان منفی از دید سرمایه‌گذار
  }
  if (terminal) {
    const v = Dec(terminal.value);
    if (v.greaterThan(0)) flows.push({ date: terminal.date, amount: v });
  }
  return flows;
}
