import { Dec, ONE, ZERO, decToString } from '../decimal';
import { daysBetweenISO } from '../calendar';
import type { Asset, DailyPortfolioHistory, IndexData, LedgerDataset } from '../types';
import { adjustedCloseSeries } from './performance';
import type { PortfolioValuation } from './valuation';
import type { MarketData, PriceAdjustment } from '../types';

/**
 * ریسک پرتفو — توابع خالص و مستقل از UI.
 *
 *  - تمرکز: سهم هر دارایی و نقد از ارزش کل، شاخص HHI، وزن ۳ دارایی بزرگ، توزیع بر اساس نوع دارایی
 *    (سهام / صندوق / صندوق کالایی / نقد) و تمرکز صنعت.
 *  - افت سرمایه (Drawdown): حداکثر افت از سقف، مدت افت، مدت بازیابی و سری افت.
 *  - نوسان سالانه‌شده و پایین‌سوی آن از بازده‌های روزانهٔ TWR.
 *  - بتا، همبستگی و R² پرتفو و هر دارایی نسبت به شاخص مرجع (شاخص کل) از بازده‌های روزانه.
 *  - بازده مازاد (آلفای ساده) نسبت به شاخص مرجع.
 *
 * اصل ثابت: با حجم نمونهٔ کم، به‌جای عدد گمراه‌کننده وضعیت «دادهٔ کافی نیست» برگردانده می‌شود.
 * هیچ محاسبه‌ای در لایهٔ UI انجام نمی‌شود.
 */

/** حداقل تعداد بازده روزانهٔ لازم برای محاسبهٔ نوسان و بتا (حدود سه ماه معاملاتی) */
export const MIN_VOLATILITY_OBSERVATIONS = 60;
/** حداقل تعداد بازده روزانهٔ لازم برای محاسبهٔ بتا/همبستگی */
export const MIN_BETA_OBSERVATIONS = 30;
/** حداقل تعداد دارایی (سهم/صندوق) برای معنادار بودن HHI تمرکز دارایی */
export const MIN_HHI_ASSETS = 3;

/* ------------------------------------------------------------------ */
/*                   ابزارهای آماری پایه (Decimal)                    */
/* ------------------------------------------------------------------ */

export function meanDec(values: Dec[]): Dec | null {
  if (values.length === 0) return null;
  let sum = ZERO;
  for (const v of values) sum = sum.plus(v);
  return sum.div(values.length);
}

/** واریانس نمونه‌ای (تقسیم بر n−1) */
export function sampleVariance(values: Dec[]): Dec | null {
  const n = values.length;
  if (n < 2) return null;
  const m = meanDec(values)!;
  let ss = ZERO;
  for (const v of values) {
    const d = v.minus(m);
    ss = ss.plus(d.times(d));
  }
  return ss.div(n - 1);
}

export function sampleStdDev(values: Dec[]): Dec | null {
  const v = sampleVariance(values);
  return v === null ? null : v.sqrt();
}

/** کوواریانس نمونه‌ای دو سری هم‌طول */
export function sampleCovariance(xs: Dec[], ys: Dec[]): Dec | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  const mx = meanDec(xs.slice(0, n))!;
  const my = meanDec(ys.slice(0, n))!;
  let s = ZERO;
  for (let i = 0; i < n; i++) s = s.plus(xs[i].minus(mx).times(ys[i].minus(my)));
  return s.div(n - 1);
}

/** همبستگی پیرسون نمونه‌ای؛ اگر واریانس یکی صفر باشد null */
export function pearsonCorrelation(xs: Dec[], ys: Dec[]): Dec | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  const cov = sampleCovariance(xs.slice(0, n), ys.slice(0, n));
  const sx = sampleStdDev(xs.slice(0, n));
  const sy = sampleStdDev(ys.slice(0, n));
  if (cov === null || sx === null || sy === null || sx.isZero() || sy.isZero()) return null;
  return cov.div(sx.times(sy));
}

/** بتای نمونه: Cov(r_i, r_m) / Var(r_m)؛ null اگر واریانس بازار صفر یا داده کم باشد */
export function sampleBeta(assetReturns: Dec[], marketReturns: Dec[]): Dec | null {
  const n = Math.min(assetReturns.length, marketReturns.length);
  if (n < 2) return null;
  const cov = sampleCovariance(assetReturns.slice(0, n), marketReturns.slice(0, n));
  const varM = sampleVariance(marketReturns.slice(0, n));
  if (cov === null || varM === null || varM.isZero()) return null;
  return cov.div(varM);
}

/**
 * نوسان سالانه‌شده از بازده‌های روزانه: انحراف معیار نمونه‌ای × √۲۵۲.
 * سال معاملاتی ۲۵۲ روز در نظر گرفته می‌شود (استاندارد بازارهای منطقه).
 */
export const TRADING_DAYS_PER_YEAR = 252;

export function annualizedVolatility(dailyReturns: Dec[], minObservations = MIN_VOLATILITY_OBSERVATIONS): Dec | null {
  if (dailyReturns.length < minObservations) return null;
  const sd = sampleStdDev(dailyReturns);
  if (sd === null) return null;
  return sd.times(Dec(TRADING_DAYS_PER_YEAR).sqrt());
}

/** نوسان پایین‌سوی سالانه‌شده: انحراف معیار بازده‌های منفی (زیر صفر) × √۲۵۲؛ null اگر تعداد بازده منفی کافی نباشد */
export function annualizedDownsideVolatility(dailyReturns: Dec[], minObservations = MIN_VOLATILITY_OBSERVATIONS): Dec | null {
  if (dailyReturns.length < minObservations) return null;
  const negatives = dailyReturns.filter((r) => r.lessThan(0));
  if (negatives.length < 2) return null;
  // میانگین مربعات مقادیر منفی (سطح هدف صفر) به‌جای واریانس حول میانگین
  let ss = ZERO;
  for (const r of negatives) ss = ss.plus(r.times(r));
  const dd = ss.div(negatives.length).sqrt();
  return dd.times(Dec(TRADING_DAYS_PER_YEAR).sqrt());
}

/* ------------------------------------------------------------------ */
/*                    ترکیب، تمرکز و توزیع دارایی‌ها                   */
/* ------------------------------------------------------------------ */

export type AssetClass = 'stock' | 'fund' | 'commodity_fund' | 'cash';

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  stock: 'سهام',
  fund: 'صندوق سرمایه‌گذاری',
  commodity_fund: 'صندوق کالایی (طلا و نقره)',
  cash: 'موجودی نقد',
};

/** تشخیص صندوق کالایی (طلا/نقره) از روی داده‌های ذخیره‌شده: نوع صندوق + نام/نماد/بازار/صنعت */
export function isCommodityFundAsset(asset: Pick<Asset, 'assetType' | 'symbol' | 'name' | 'market' | 'sector'>): boolean {
  if (asset.assetType !== 'fund') return false;
  const text = `${asset.name ?? ''} ${asset.symbol ?? ''} ${asset.market ?? ''} ${asset.sector ?? ''}`;
  if (/صندوق\s*های\s*کالایی|صندوق\s*کالایی/i.test(text)) return true;
  // برخی نمادها نام «کالای» ندارند و فقط از روی نام/نماد طلا یا نقره قابل تشخیص‌اند (مثلاً عيار، نقران، سيمين)
  return /كالاي|کالای|طلا|نقره|گلد|نقر|سيمين|سیمین|سيلور|عيار|عیار|مثقال|شمش|کهربا/i.test(text);
}

export function classifyAssetClass(asset: Asset | undefined, value: Dec): AssetClass {
  if (!asset) return value.greaterThan(0) ? 'stock' : 'cash';
  if (asset.assetType === 'fund') return isCommodityFundAsset(asset) ? 'commodity_fund' : 'fund';
  return 'stock';
}

export interface ConcentrationHolding {
  key: string;
  label: string;
  value: Dec;
  /** سهم از ارزش کل پرتفوی (کسر ۰ تا ۱) */
  weight: Dec;
  assetClass: AssetClass;
  isCash: boolean;
}

export interface AssetClassBreakdown {
  assetClass: AssetClass;
  label: string;
  value: Dec;
  weight: Dec;
}

export interface ConcentrationMetrics {
  totalValue: Dec;
  holdings: ConcentrationHolding[];
  assetCount: number;
  cashWeight: Dec;
  /** شاخص هرفیندال-هیرشمن روی وزن دارایی‌های غیرنقدی (۰ تا ۱)؛ null اگر کمتر از ۳ دارایی باشد */
  hhi: Dec | null;
  /** معادل تعداد مؤثر دارایی = ۱ / HHI */
  effectiveHoldings: Dec | null;
  /** مجموع وزن ۳ دارایی بزرگ (غیرنقد) */
  top3Weight: Dec | null;
  top3Labels: string[];
  /** بزرگ‌ترین وزن یک دارایی غیرنقدی */
  largestWeight: Dec | null;
  largestLabel: string | null;
  assetClassBreakdown: AssetClassBreakdown[];
  /** تمرکز صنعت: سهم هر صنعت از ارزش دارایی‌های غیرنقدی (کسر ۰ تا ۱) */
  sectorBreakdown: Array<{ sector: string; value: Dec; weight: Dec }>;
  /** تعداد دارایی‌های بدون صنعت ثبت‌شده */
  assetsWithoutSector: number;
}

/**
 * تمرکز و توزیع پرتفوی بر اساس ارزش جاری و وزن‌های ارزش‌گذاری.
 * نقد به‌عنوان یک ردیف جدا در ترکیب می‌آید؛ HHI و top3 روی دارایی‌های غیرنقد محاسبه می‌شود تا
 * «نقد زیاد» به‌اشتباه «تمرکز کم» یا برعکس نشان ندهد (سهم نقد جدا گزارش می‌شود).
 */
export function computeConcentration(valuation: PortfolioValuation, assetsById: Map<string, Asset>): ConcentrationMetrics {
  const total = valuation.totalPortfolioValue;
  const holdings: ConcentrationHolding[] = valuation.positions
    .filter((p) => p.marketValue.greaterThan(0) || p.quantity.greaterThan(0))
    .map((p) => {
      const asset = assetsById.get(p.assetId);
      const value = p.marketValue;
      const weight = total.greaterThan(0) ? value.div(total) : ZERO;
      return {
        key: p.assetId,
        label: p.symbol,
        value,
        weight,
        assetClass: classifyAssetClass(asset, value),
        isCash: false,
      };
    })
    .sort((a, b) => {
      const cmp = b.value.comparedTo(a.value);
      if (cmp !== 0) return cmp;
      return a.label.localeCompare(b.label, 'fa');
    });

  const cashWeight = total.greaterThan(0) ? valuation.cashBalance.div(total) : ZERO;
  const cashValue = valuation.cashBalance;

  const nonCash = holdings.filter((h) => h.value.greaterThan(0));
  const nonCashWeight = nonCash.reduce((acc, h) => acc.plus(h.weight), ZERO);
  const assetCount = nonCash.length;

  let hhi: Dec | null = null;
  let effectiveHoldings: Dec | null = null;
  if (assetCount >= MIN_HHI_ASSETS && nonCashWeight.greaterThan(0)) {
    // وزن‌ها نسبت به ارزش دارایی‌های غیرنقد بازنرمال می‌شوند تا شاخص تمرکز فقط روی سبد سهام/صندوق معنا داشته باشد
    let sumSq = ZERO;
    for (const h of nonCash) {
      const w = h.weight.div(nonCashWeight);
      sumSq = sumSq.plus(w.times(w));
    }
    hhi = sumSq;
    effectiveHoldings = sumSq.greaterThan(0) ? ONE.div(sumSq) : null;
  }

  const top3 = nonCash.slice(0, 3);
  const top3Weight = nonCash.length > 0 ? top3.reduce((acc, h) => acc.plus(h.weight), ZERO) : null;
  const largest = nonCash[0] ?? null;

  // توزیع بر اساس نوع دارایی + نقد
  const classValues: Record<AssetClass, Dec> = {
    stock: ZERO,
    fund: ZERO,
    commodity_fund: ZERO,
    cash: cashValue.greaterThan(0) ? cashValue : ZERO,
  };
  for (const h of holdings) classValues[h.assetClass] = classValues[h.assetClass].plus(h.value);
  const assetClassBreakdown: AssetClassBreakdown[] = (['stock', 'fund', 'commodity_fund', 'cash'] as AssetClass[])
    .map((ac) => ({
      assetClass: ac,
      label: ASSET_CLASS_LABELS[ac],
      value: classValues[ac],
      weight: total.greaterThan(0) ? classValues[ac].div(total) : ZERO,
    }))
    .filter((r) => r.value.greaterThan(0));

  // تمرکز صنعت روی دارایی‌های غیرنقد؛ دارایی‌های بدون صنعت ثبت‌شده در سطل «بدون صنعت» می‌آیند تا سهم‌ها به ۱۰۰٪ برسند
  const UNKNOWN_SECTOR = 'بدون صنعت ثبت‌شده';
  const sectorMap = new Map<string, Dec>();
  let assetsWithoutSector = 0;
  for (const h of nonCash) {
    const asset = assetsById.get(h.key);
    const sector = asset?.sector?.trim();
    if (!sector) assetsWithoutSector++;
    const key = sector || UNKNOWN_SECTOR;
    sectorMap.set(key, (sectorMap.get(key) ?? ZERO).plus(h.value));
  }
  let sectorTotal = ZERO;
  sectorMap.forEach((v) => {
    sectorTotal = sectorTotal.plus(v);
  });
  const sectorBreakdown = Array.from(sectorMap.entries())
    .map(([sector, value]) => ({ sector, value, weight: sectorTotal.greaterThan(0) ? value.div(sectorTotal) : ZERO }))
    .sort((a, b) => {
      const cmp = b.value.comparedTo(a.value);
      return cmp !== 0 ? cmp : a.sector.localeCompare(b.sector, 'fa');
    });

  return {
    totalValue: total,
    holdings,
    assetCount,
    cashWeight,
    hhi,
    effectiveHoldings,
    top3Weight,
    top3Labels: top3.map((h) => h.label),
    largestWeight: largest ? largest.weight : null,
    largestLabel: largest ? largest.label : null,
    assetClassBreakdown,
    sectorBreakdown,
    assetsWithoutSector,
  };
}

/* ------------------------------------------------------------------ */
/*                          افت سرمایه (Drawdown)                     */
/* ------------------------------------------------------------------ */

export interface DrawdownPoint {
  date: string;
  /** مقدار شاخص TWR تجمعی (مبنای ۱۰۰) در این روز */
  value: Dec;
  /** افت از سقف تا این روز به‌صورت کسر منفی یا صفر (مثلاً −۰٫۱۲ = ۱۲٪ زیر سقف) */
  drawdown: Dec;
}

export interface DrawdownMetrics {
  points: DrawdownPoint[];
  /** حداکثر افت از سقف (کسر منفی؛ صفر اگر هرگز افت نداشته)؛ null اگر داده کافی نباشد */
  maxDrawdown: Dec | null;
  /** تاریخ سقف پیش از افت */
  peakDate: string | null;
  /** تاریخ کف افت */
  troughDate: string | null;
  /** تاریخ بازگشت به سقف قبلی؛ null اگر هنوز بازیابی نشده */
  recoveryDate: string | null;
  /** مدت افت (روز تقویمی از سقف تا کف) */
  declineDays: number | null;
  /** مدت بازیابی (روز تقویمی از کف تا بازگشت به سقف)؛ null اگر بازیابی نشده */
  recoveryDays: number | null;
  /** آیا افت فعلی هنوز بازیابی نشده است؟ */
  isUnderwater: boolean;
  /** افت فعلی از سقف تا آخرین نقطه (کسر منفی یا صفر) */
  currentDrawdown: Dec | null;
}

/**
 * سری TWR تجمعی (از Snapshotها) را می‌گیرد و افت سرمایه را محاسبه می‌کند.
 * اگر کمتر از ۲ روز دادهٔ معتبر باشد، maxDrawdown = null برمی‌گردد (نه صفر ساختگی).
 * افت‌ها فقط از روزهای دارای زنجیرهٔ TWR معتبر محاسبه می‌شوند؛ روزهای ناقص نادیده گرفته می‌شوند.
 */
export function computeDrawdown(snapshots: DailyPortfolioHistory[]): DrawdownMetrics {
  const sorted = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const valid: Array<{ date: string; factor: Dec }> = [];
  for (const s of sorted) {
    if (s.isPartial) continue;
    if (s.twr === null) continue;
    // شاخص تجمعی 100 × (1 + TWR)
    const factor = ONE.plus(Dec(s.twr));
    if (!factor.isFinite() || factor.lessThanOrEqualTo(0)) continue;
    valid.push({ date: s.date, factor });
  }
  if (valid.length < 2) {
    return {
      points: [],
      maxDrawdown: null,
      peakDate: null,
      troughDate: null,
      recoveryDate: null,
      declineDays: null,
      recoveryDays: null,
      isUnderwater: false,
      currentDrawdown: null,
    };
  }

  const points: DrawdownPoint[] = [];
  let peak = valid[0].factor;
  let peakDate = valid[0].date;
  let peakIndex = 0;
  let maxDd = ZERO;
  let maxPeakDate: string | null = null;
  let maxTroughDate: string | null = null;
  let maxPeakFactor: Dec | null = null;
  let maxTroughIndex = -1;

  for (let i = 0; i < valid.length; i++) {
    const v = valid[i];
    if (v.factor.greaterThan(peak)) {
      peak = v.factor;
      peakDate = v.date;
      peakIndex = i;
    }
    const dd = v.factor.div(peak).minus(1); // ≤ ۰
    points.push({ date: v.date, value: v.factor.times(100), drawdown: dd });
    if (dd.lessThan(maxDd)) {
      maxDd = dd;
      maxPeakDate = peakDate;
      maxTroughDate = v.date;
      maxPeakFactor = peak;
      maxTroughIndex = i;
    }
  }

  let recoveryDate: string | null = null;
  if (maxTroughIndex >= 0 && maxDd.lessThan(0) && maxPeakFactor !== null) {
    for (let j = maxTroughIndex + 1; j < valid.length; j++) {
      if (valid[j].factor.greaterThanOrEqualTo(maxPeakFactor)) {
        recoveryDate = valid[j].date;
        break;
      }
    }
  }
  void peakIndex;

  const declineDays = maxPeakDate && maxTroughDate ? Math.max(0, daysBetweenISO(maxPeakDate, maxTroughDate)) : null;
  const recoveryDays = maxTroughDate && recoveryDate ? Math.max(0, daysBetweenISO(maxTroughDate, recoveryDate)) : null;

  // وضعیت فعلی: افت از آخرین سقف تا آخرین نقطه
  let lastPeak = valid[0].factor;
  for (const v of valid) if (v.factor.greaterThan(lastPeak)) lastPeak = v.factor;
  const last = valid[valid.length - 1];
  const currentDrawdown = last.factor.div(lastPeak).minus(1);

  return {
    points,
    maxDrawdown: maxDd,
    peakDate: maxPeakDate,
    troughDate: maxTroughDate,
    recoveryDate,
    declineDays,
    recoveryDays,
    isUnderwater: currentDrawdown.lessThan(0),
    currentDrawdown,
  };
}

/* ------------------------------------------------------------------ */
/*                  بازده‌های روزانه و بتا/همبستگی                    */
/* ------------------------------------------------------------------ */

export interface DatedReturn {
  date: string;
  /** بازده همان روز (کسر) */
  ret: Dec;
}

/**
 * بازده‌های روزانهٔ TWR ذخیره‌شده در Snapshotها (فقط روزهای کامل با بازده معتبر).
 * روزهایی که زنجیرهٔ TWR ناقص است یا بازده null دارند کنار گذاشته می‌شوند.
 */
export function snapshotDailyReturns(snapshots: DailyPortfolioHistory[]): DatedReturn[] {
  const sorted = [...snapshots].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out: DatedReturn[] = [];
  for (const s of sorted) {
    if (s.isPartial) continue;
    if (s.dailyReturn === null || s.twr === null) continue;
    const r = Dec(s.dailyReturn);
    if (!r.isFinite()) continue;
    out.push({ date: s.date, ret: r });
  }
  return out;
}

/** بازده‌های روزانهٔ یک سری قیمت (سری باید صعودی و یکتا بر اساس تاریخ باشد) */
export function priceDailyReturns(series: Array<{ date: string; value: Dec }>): DatedReturn[] {
  const sorted = [...series].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out: DatedReturn[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].value;
    const cur = sorted[i].value;
    if (!prev.isFinite() || !cur.isFinite() || prev.lessThanOrEqualTo(0)) continue;
    const r = cur.div(prev).minus(1);
    if (r.isFinite()) out.push({ date: sorted[i].date, ret: r });
  }
  return out;
}

/** بازده‌های روزانهٔ شاخص از رکوردهای IndexData (هم‌قیمت با تاریخ) */
export function indexDailyReturns(rows: IndexData[]): DatedReturn[] {
  const series = rows
    .map((r) => ({ date: r.date, value: Dec(r.value) }))
    .filter((p) => p.value.isFinite() && p.value.greaterThan(0));
  return priceDailyReturns(series);
}

/** هم‌تراز کردن دو سری بازده بر اساس تاریخ مشترک (فقط روزهای مشترک) */
export function alignReturnsByDate(a: DatedReturn[], b: DatedReturn[]): { dates: string[]; a: Dec[]; b: Dec[] } {
  const mapB = new Map(b.map((r) => [r.date, r.ret]));
  const dates: string[] = [];
  const outA: Dec[] = [];
  const outB: Dec[] = [];
  for (const r of a) {
    const rb = mapB.get(r.date);
    if (rb === undefined) continue;
    dates.push(r.date);
    outA.push(r.ret);
    outB.push(rb);
  }
  return { dates, a: outA, b: outB };
}

export interface AssetRiskRow {
  assetId: string;
  symbol: string;
  /** تعداد بازده روزانهٔ مشترک با شاخص مرجع */
  observations: number;
  /** نوسان سالانه‌شده دارایی (از قیمت پایانی تعدیل‌شده)؛ null اگر داده کم باشد */
  volatility: Dec | null;
  /** بتا نسبت به شاخص مرجع؛ null اگر داده کم باشد */
  beta: Dec | null;
  /** همبستگی با شاخص مرجع؛ null اگر داده کم یا واریانس صفر باشد */
  correlation: Dec | null;
  /** وزن دارایی در پرتفوی (کسر ۰ تا ۱) */
  weight: Dec;
  /** آیا دادهٔ کافی برای بتا وجود دارد؟ */
  hasEnoughData: boolean;
}

export interface PortfolioRiskMetrics {
  /** تعداد روزهای بازده معتبر پرتفوی در بازهٔ تحلیل */
  returnObservations: number;
  /** نوسان سالانه‌شدهٔ پرتفوی؛ null اگر تعداد روز کافی نباشد */
  annualizedVolatility: Dec | null;
  /** نوسان پایین‌سوی سالانه‌شده؛ null اگر داده کافی نباشد */
  downsideVolatility: Dec | null;
  /** میانگین بازده روزانه (کسر) */
  meanDailyReturn: Dec | null;
  /** بازده تجمعی بازهٔ تحلیل (از ضریب TWR) */
  periodReturn: Dec | null;
  /** بتای پرتفو نسبت به شاخص مرجع */
  beta: Dec | null;
  /** همبستگی پرتفو با شاخص مرجع */
  correlation: Dec | null;
  /** ضریب تعیین R² (سهم حرکت پرتفو که با بازار توضیح داده می‌شود) */
  rSquared: Dec | null;
  /** تعداد بازده‌های مشترک پرتفو و شاخص مرجع */
  marketObservations: number;
  /** بازده پرتفو و شاخص مرجع در بازهٔ تحلیل (برای آلفای ساده) */
  periodReturnMarket: Dec | null;
  /** آلفای ساده: بازده پرتفو منهای بتا × بازده بازار (بدون نرخ بدون ریسک)؛ null اگر داده کافی نباشد */
  alphaVsMarket: Dec | null;
  /** نام شاخص مرجع */
  marketName: string;
  /** آیا دادهٔ کافی برای بتا/همبستگی هست؟ */
  hasEnoughMarketData: boolean;
  /** آیا دادهٔ کافی برای نوسان هست؟ */
  hasEnoughVolatilityData: boolean;
  /** ریسک هر دارایی (بتا و نوسان) */
  assets: AssetRiskRow[];
}

export interface RiskAnalysisInput {
  snapshots: DailyPortfolioHistory[];
  /** شاخص مرجع برای بتا/همبستگی (بازهٔ تحلیل) */
  marketRows: IndexData[];
  /** قیمت‌های روزانهٔ هر داراییِ قابل مقایسه (assetId → سری تعدیل‌شده) */
  adjustedPricesByAsset: Record<string, Array<{ date: string; value: Dec }>>;
  /** وزن دارایی‌ها (assetId → وزن ۰ تا ۱) */
  weights: Array<{ assetId: string; symbol: string; weight: Dec }>;
}

/**
 * تحلیل ریسک کامل پرتفو از داده‌های ذخیره‌شده در بازهٔ تحلیل.
 * همهٔ سری‌ها بر اساس تاریخ هم‌تراز می‌شوند؛ فقط روزهایی که هم پرتفو و هم بازار بازده معتبر دارند محاسبه می‌شوند.
 */
export function computePortfolioRisk(input: RiskAnalysisInput, opts: { marketName?: string } = {}): PortfolioRiskMetrics {
  const portfolioReturns = snapshotDailyReturns(input.snapshots);
  const marketName = opts.marketName ?? 'شاخص کل';
  const marketReturns = indexDailyReturns(input.marketRows);

  const meanDailyReturn = meanDec(portfolioReturns.map((r) => r.ret));
  const annVol = annualizedVolatility(portfolioReturns.map((r) => r.ret));
  const downVol = annualizedDownsideVolatility(portfolioReturns.map((r) => r.ret));
  const hasEnoughVolatilityData = portfolioReturns.length >= MIN_VOLATILITY_OBSERVATIONS;

  // بازده تجمعی بازه از ضریب TWR (اگر زنجیره معتبر باشد)
  let periodReturn: Dec | null = null;
  if (portfolioReturns.length >= 2) {
    let factor = ONE;
    for (const r of portfolioReturns) factor = factor.times(ONE.plus(r.ret));
    periodReturn = factor.minus(1);
  }

  const aligned = alignReturnsByDate(portfolioReturns, marketReturns);
  const marketObservations = aligned.dates.length;
  const hasEnoughMarketData = marketObservations >= MIN_BETA_OBSERVATIONS;
  let beta: Dec | null = null;
  let correlation: Dec | null = null;
  let rSquared: Dec | null = null;
  let periodReturnMarket: Dec | null = null;
  let alphaVsMarket: Dec | null = null;
  if (hasEnoughMarketData) {
    beta = sampleBeta(aligned.a, aligned.b);
    correlation = pearsonCorrelation(aligned.a, aligned.b);
    if (correlation !== null) rSquared = correlation.times(correlation);
    // بازده تجمعی بازار در همان روزهای مشترک
    let mFactor = ONE;
    for (const r of aligned.b) mFactor = mFactor.times(ONE.plus(r));
    periodReturnMarket = mFactor.minus(1);
    let pFactor = ONE;
    for (const r of aligned.a) pFactor = pFactor.times(ONE.plus(r));
    if (beta !== null) alphaVsMarket = pFactor.minus(1).minus(beta.times(periodReturnMarket));
  }

  const assets: AssetRiskRow[] = input.weights.map((w) => {
    const prices = input.adjustedPricesByAsset[w.assetId] ?? [];
    const assetReturns = priceDailyReturns(prices);
    const al = alignReturnsByDate(assetReturns, marketReturns);
    const enough = al.dates.length >= MIN_BETA_OBSERVATIONS;
    return {
      assetId: w.assetId,
      symbol: w.symbol,
      observations: al.dates.length,
      volatility: annualizedVolatility(assetReturns.map((r) => r.ret)),
      beta: enough ? sampleBeta(al.a, al.b) : null,
      correlation: enough ? pearsonCorrelation(al.a, al.b) : null,
      weight: w.weight,
      hasEnoughData: enough,
    };
  });

  return {
    returnObservations: portfolioReturns.length,
    annualizedVolatility: annVol,
    downsideVolatility: downVol,
    meanDailyReturn,
    periodReturn,
    beta,
    correlation,
    rSquared,
    marketObservations,
    periodReturnMarket,
    alphaVsMarket,
    marketName,
    hasEnoughMarketData,
    hasEnoughVolatilityData,
    assets,
  };
}

/* ------------------------------------------------------------------ */
/*            ساخت سری‌های قیمت تعدیل‌شده برای تحلیل ریسک             */
/* ------------------------------------------------------------------ */

/**
 * سری قیمت پایانی تعدیل‌شدهٔ هر دارایی (از MarketData و PriceAdjustment ذخیره‌شده) در بازهٔ [startDate, endDate].
 * از قیمت تعدیل‌شده استفاده می‌شود تا رویدادهای شرکتی (افزایش سرمایه، سهام جایزه و ...) بازده را مخدوش نکنند.
 */
export function buildAdjustedPriceSeriesMap(
  assets: Array<{ id: string }>,
  marketDataByAsset: Record<string, MarketData[]>,
  adjustmentsByAsset: Record<string, PriceAdjustment[]>,
  startDate: string | null,
  endDate: string,
): Record<string, Array<{ date: string; value: Dec }>> {
  const out: Record<string, Array<{ date: string; value: Dec }>> = {};
  for (const a of assets) {
    const rows = marketDataByAsset[a.id] ?? [];
    if (rows.length === 0) continue;
    const adjs = adjustmentsByAsset[a.id] ?? [];
    const series = adjustedCloseSeries(rows, adjs)
      .filter((p) => (startDate === null || p.date >= startDate) && p.date <= endDate && p.value.isFinite() && p.value.greaterThan(0))
      .map((p) => ({ date: p.date, value: p.value }));
    if (series.length >= 2) out[a.id] = series;
  }
  return out;
}

/** ترجمهٔ سطح شاخص HHI به برچسب فارسی (برای نمایش) */
export function concentrationLevel(hhi: Dec | null): { label: string; tone: 'gain' | 'brass' | 'loss' | 'neutral' } {
  if (hhi === null) return { label: 'دادهٔ کافی نیست', tone: 'neutral' };
  const n = hhi.toNumber();
  // آستانه‌های رایج HHI برای وزن‌ها (۰ تا ۱): کمتر از ۰٫۱۵ متمرکز نبودن، ۰٫۱۵ تا ۰٫۲۵ متوسط، بیش از ۰٫۲۵ متمرکز
  if (n < 0.15) return { label: 'تنوع‌یافته', tone: 'gain' };
  if (n < 0.25) return { label: 'تمرکز متوسط', tone: 'brass' };
  return { label: 'متمرکز', tone: 'loss' };
}

/** ترجمهٔ بتا به برچسب توصیفی (برای نمایش) */
export function betaLevel(beta: Dec | null): { label: string; tone: 'gain' | 'brass' | 'loss' | 'neutral' } {
  if (beta === null) return { label: 'دادهٔ کافی نیست', tone: 'neutral' };
  const n = beta.toNumber();
  if (n < 0) return { label: 'معکوس با بازار', tone: 'brass' };
  if (n < 0.8) return { label: 'کم‌نوسان‌تر از بازار', tone: 'gain' };
  if (n <= 1.2) return { label: 'هم‌نوسان با بازار', tone: 'neutral' };
  return { label: 'پرنوسان‌تر از بازار', tone: 'loss' };
}

export { decToString };
