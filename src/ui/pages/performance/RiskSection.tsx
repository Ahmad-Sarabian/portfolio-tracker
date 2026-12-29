import { Activity, BarChart3, Layers, PieChart as PieIcon, Scale, Shield, TrendingDown } from 'lucide-react';
import type { Asset, CurrencyUnit } from '@/core/types';
import { Dec, ZERO, decToString } from '@/core/decimal';
import { formatDecimal, formatJalaliLong, formatMoney, formatPercent, formatQuantity } from '@/core/formatting';
import {
  MIN_BETA_OBSERVATIONS,
  MIN_VOLATILITY_OBSERVATIONS,
  betaLevel,
  concentrationLevel,
  type AssetClass,
  type ConcentrationMetrics,
  type DrawdownMetrics,
  type PortfolioRiskMetrics,
} from '@/core/financial/risk';
import { AllocationDonut, DrawdownChart, type AllocationItem } from '../../charts/charts';
import { Badge, Card, EmptyState, InfoHint, Notice, SectionHeader } from '../../components/primitives';
import { MetricCard } from '../../components/MetricCard';
import { signToneClass } from '../../components/displayHelpers';
import { cn } from '../../cn';

const CLASS_COLORS: Record<AssetClass, string> = {
  stock: '#0d2a33',
  fund: '#c08630',
  commodity_fund: '#0d7a5f',
  cash: '#6d8e9c',
};

const TONE_BADGE = {
  gain: 'gain',
  brass: 'brass',
  loss: 'loss',
  neutral: 'neutral',
} as const;

function pct(v: Dec | null, opts: { signed?: boolean; maxFractionDigits?: number } = {}): string {
  return v === null ? '—' : formatPercent(v, { maxFractionDigits: opts.maxFractionDigits ?? 2, signed: opts.signed ?? false });
}

function daysLabel(n: number | null): string {
  return n === null ? '—' : `${formatQuantity(String(n))} روز`;
}

/** نوار سهم (۰ تا ۱) برای توزیع نوع دارایی و صنعت */
function ShareBar({ label, weight, color, valueText }: { label: string; weight: number; color: string; valueText?: string }) {
  const w = Math.max(0, Math.min(100, weight * 100));
  return (
    <li>
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
          <span className="truncate text-ink-700">{label}</span>
        </span>
        <span className="num shrink-0 font-semibold text-ink-800">
          {formatDecimal(weight * 100, { maxFractionDigits: 1 })}٪
          {valueText ? <span className="mr-1 font-normal text-ink-400">{valueText}</span> : null}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-paper-deep">
        <div className="h-full rounded-full" style={{ width: `${Math.max(w, 1.5)}%`, background: color }} />
      </div>
    </li>
  );
}

export interface RiskSectionProps {
  unit: CurrencyUnit;
  assetsById: Map<string, Asset>;
  concentration: ConcentrationMetrics;
  drawdown: DrawdownMetrics;
  risk: PortfolioRiskMetrics;
  /** بازهٔ تحلیل (برای نمایش) */
  rangeLabel: string;
  /** تعداد روزهای معاملاتی بازه */
  tradingDays: number;
}

/**
 * زبانهٔ «ریسک پرتفو»: خلاصهٔ ریسک، افت سرمایه، نوسان و رابطه با بازار، تمرکز و توزیع، و ریسک هر دارایی.
 * همهٔ اعداد از توابع خالص core/financial/risk می‌آیند؛ UI فقط نمایش می‌دهد.
 */
export function RiskSection({ unit, assetsById, concentration, drawdown, risk, rangeLabel, tradingDays }: RiskSectionProps) {
  const dd = drawdown;
  const vol = risk.annualizedVolatility;
  const beta = risk.beta;
  const concLevel = concentrationLevel(concentration.hhi);
  const betaLv = betaLevel(beta);

  const composition = concentration.holdings
    .filter((h) => h.value.greaterThan(0))
    .map<AllocationItem>((h, i) => ({
      key: h.key,
      label: h.label,
      valueRial: decToString(h.value),
      share: h.weight.toNumber(),
      color: CLASS_COLORS[h.assetClass] === '#0d2a33' ? ['#0d2a33', '#2a5a7a', '#5b4a7a', '#8f2a23', '#7e4f22', '#3a5867', '#b08630', '#4c6e7e'][i % 8] : CLASS_COLORS[h.assetClass],
    }));
  if (concentration.totalValue.greaterThan(0) && concentration.cashWeight.greaterThan(0)) {
    composition.push({
      key: 'cash',
      label: 'موجودی نقد',
      valueRial: decToString(concentration.totalValue.times(concentration.cashWeight)),
      share: concentration.cashWeight.toNumber(),
      color: CLASS_COLORS.cash,
    });
  }

  // تمرکز صنعت: ۶ صنعت بزرگ + «سایر»
  const topSectors = concentration.sectorBreakdown.slice(0, 6);
  const otherSectorsWeight = concentration.sectorBreakdown.slice(6).reduce((acc, s) => acc.plus(s.weight), ZERO);
  const sectorBars = [
    ...topSectors.map((s, i) => ({
      label: s.sector,
      weight: s.weight.toNumber(),
      valueText: '',
      color: ['#0d2a33', '#c08630', '#0d7a5f', '#2a5a7a', '#5b4a7a', '#8f2a23'][i % 6],
    })),
  ];
  if (otherSectorsWeight.greaterThan(0)) {
    sectorBars.push({ label: 'سایر صنایع', weight: otherSectorsWeight.toNumber(), valueText: '', color: '#9db5bf' });
  }

  const volSub =
    vol === null
      ? `دادهٔ کافی نیست — ${formatQuantity(String(risk.returnObservations))} از حداقل ${formatQuantity(String(MIN_VOLATILITY_OBSERVATIONS))} روز بازده`
      : `${formatQuantity(String(risk.returnObservations))} روز بازده · نوسان پایین‌سو: ${pct(risk.downsideVolatility)}`;

  const ddSub =
    dd.maxDrawdown === null
      ? 'به حداقل دو روز معاملاتی با بازده معتبر نیاز است'
      : dd.peakDate && dd.troughDate
        ? `از سقف ${formatJalaliLong(dd.peakDate, { withWeekday: false })} تا کف ${formatJalaliLong(dd.troughDate, { withWeekday: false })}`
        : 'در این بازه افت سرمایه‌ای رخ نداده است';

  const betaSub =
    beta === null
      ? `دادهٔ کافی نیست — ${formatQuantity(String(risk.marketObservations))} از حداقل ${formatQuantity(String(MIN_BETA_OBSERVATIONS))} روز مشترک با شاخص`
      : `همبستگی: ${risk.correlation === null ? '—' : formatDecimal(risk.correlation, { maxFractionDigits: 2 })} · R²: ${pct(risk.rSquared, { maxFractionDigits: 1 })}`;

  const concSub =
    concentration.hhi === null
      ? `برای شاخص تمرکز حداقل ۳ دارایی لازم است (فعلاً ${formatQuantity(String(concentration.assetCount))})`
      : concentration.largestLabel
        ? `بزرگ‌ترین وزن: ${concentration.largestLabel} ${pct(concentration.largestWeight, { maxFractionDigits: 1 })} · نقد: ${pct(concentration.cashWeight, { maxFractionDigits: 1 })}`
        : undefined;

  return (
    <div className="space-y-5">
      {/* خلاصهٔ سه‌خطی: نتیجه‌گیری سریع پیش از جداول و نمودارها */}
      <Card className="p-4 sm:p-5">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-brass-300/70 bg-brass-50 text-brass-700">
            <Shield size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold text-ink-900">نگاه سریع به ریسک این بازه</div>
            <ul className="mt-1 space-y-0.5 text-[12.5px] leading-6 text-ink-700">
              <li>
                <span className="font-semibold text-ink-900">افت و بازیابی: </span>
                {dd.maxDrawdown === null
                  ? 'برای محاسبهٔ افت سرمایه دادهٔ کافی نیست.'
                  : dd.maxDrawdown.isZero()
                    ? 'در این بازه افت محسوسی از سقف ثبت نشده است.'
                    : `بیشترین افت ${pct(dd.maxDrawdown, { maxFractionDigits: 1 })}${dd.recoveryDate ? ' که بازیابی شده است' : ' که هنوز بازیابی نشده است'}${dd.currentDrawdown !== null && dd.currentDrawdown.lessThan(0) ? `؛ افت فعلی از آخرین سقف ${pct(dd.currentDrawdown, { maxFractionDigits: 1 })}` : ''}.`}
              </li>
              <li>
                <span className="font-semibold text-ink-900">نوسان و بازار: </span>
                {beta === null
                  ? `برای بتا و همبستگی با شاخص کل روزهای مشترک کافی نیست (${formatQuantity(String(risk.marketObservations))} از ${formatQuantity(String(MIN_BETA_OBSERVATIONS))} روز).`
                  : `بتا ${formatDecimal(beta, { maxFractionDigits: 2 })} (${betaLv.label})؛ ${vol !== null ? `نوسان سالانه‌شده ${pct(vol, { maxFractionDigits: 1 })}` : 'نوسان سالانه‌شده با دادهٔ کافی محاسبه نشده'} و همبستگی ${risk.correlation === null ? '—' : formatDecimal(risk.correlation, { maxFractionDigits: 2 })} با شاخص کل.`}
              </li>
              <li>
                <span className="font-semibold text-ink-900">تمرکز سبد: </span>
                {concentration.hhi === null
                  ? `برای شاخص تمرکز حداقل ۳ دارایی غیرنقد لازم است (فعلاً ${formatQuantity(String(concentration.assetCount))}).`
                  : `${concLevel.label} (HHI ${formatDecimal(concentration.hhi, { maxFractionDigits: 2 })}${concentration.effectiveHoldings !== null ? ` ≈ ${formatDecimal(concentration.effectiveHoldings, { maxFractionDigits: 1 })} دارایی مؤثر` : ''})${concentration.largestLabel ? `؛ بزرگ‌ترین وزن ${concentration.largestLabel} ${pct(concentration.largestWeight, { maxFractionDigits: 1 })}` : ''}${concentration.cashWeight.greaterThan(0) ? ` و نقد ${pct(concentration.cashWeight, { maxFractionDigits: 1 })}` : ''}.`}
              </li>
            </ul>
          </div>
        </div>
      </Card>

      {/* خلاصهٔ ریسک: در موبایل ۲×۲ برای دیدن همهٔ شاخص‌ها با یک نگاه */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4">
        <MetricCard
          icon={<TrendingDown size={16} />}
          title="حداکثر افت سرمایه"
          hint="بیشترین افت ارزش پرتفو از بالاترین سقف بازده TWR در بازهٔ انتخابی (بدون اثر واریز و برداشت). افت ۲۰٪ یعنی پرتفو از سقف خود به اندازهٔ ۲۰٪ پایین آمده است."
          badge={
            dd.currentDrawdown !== null && dd.currentDrawdown.lessThan(0) ? (
              <Badge tone="warn">افت فعلی: {pct(dd.currentDrawdown, { maxFractionDigits: 1 })}</Badge>
            ) : dd.maxDrawdown !== null ? (
              <Badge tone="gain">بازیابی‌شده</Badge>
            ) : undefined
          }
          value={dd.maxDrawdown === null ? '—' : pct(dd.maxDrawdown, { maxFractionDigits: 2 })}
          valueTone={dd.maxDrawdown === null ? 'text-ink-400' : dd.maxDrawdown.lessThan(0) ? 'text-loss' : 'text-ink-900'}
          sub={ddSub}
        />
        <MetricCard
          icon={<Activity size={16} />}
          title="نوسان سالانه‌شده"
          hint="انحراف معیار بازده‌های روزانهٔ TWR ضرب در جذر ۲۵۲ (تعداد روزهای معاملاتی سال). برای محاسبه حداقل ۶۰ روز بازده معتبر لازم است."
          value={vol === null ? '—' : pct(vol, { maxFractionDigits: 1 })}
          valueTone={vol === null ? 'text-ink-400' : 'text-ink-900'}
          sub={volSub}
        />
        <MetricCard
          icon={<Shield size={16} />}
          title="بتای پرتفو"
          hint="حساسیت بازده پرتفو به حرکت شاخص کل: بتای ۱ یعنی هم‌نوسان با بازار، بیشتر از ۱ پرنوسان‌تر و کمتر از ۱ کم‌نوسان‌تر. از کوواریانس بازده‌های روزانهٔ مشترک با شاخص کل محاسبه می‌شود."
          badge={<Badge tone={TONE_BADGE[betaLv.tone]}>{betaLv.label}</Badge>}
          value={beta === null ? '—' : formatDecimal(beta, { maxFractionDigits: 2 })}
          valueTone={beta === null ? 'text-ink-400' : 'text-ink-900'}
          sub={betaSub}
        />
        <MetricCard
          icon={<Layers size={16} />}
          title="تمرکز سبد (HHI)"
          hint="شاخص هرفیندال-هیرشمن: مجموع مربع وزن دارایی‌های غیرنقد. هرچه بزرگ‌تر باشد تمرکز بیشتر است. «معادل تعداد مؤثر» = ۱ ÷ HHI یعنی تعداد دارایی‌هایی که اگر با وزن مساوی می‌بودند همین تمرکز را می‌ساختند."
          badge={<Badge tone={TONE_BADGE[concLevel.tone]}>{concLevel.label}</Badge>}
          value={
            concentration.effectiveHoldings === null ? (
              '—'
            ) : (
              <>
                {formatDecimal(concentration.effectiveHoldings, { maxFractionDigits: 1 })}
                <span className="mr-1.5 whitespace-nowrap text-[12px] font-semibold text-ink-500">دارایی مؤثر</span>
              </>
            )
          }
          valueTone={concentration.effectiveHoldings === null ? 'text-ink-400' : 'text-ink-900'}
          sub={concSub}
        />
      </div>

      {/* افت سرمایه */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<TrendingDown size={17} />}
          title="منحنی افت سرمایه (Drawdown)"
          subtitle={`افت روزانه از بالاترین سقف TWR در ${rangeLabel} · ${formatQuantity(String(tradingDays))} روز معاملاتی`}
        />
        {dd.maxDrawdown === null ? (
          <EmptyState
            icon={<BarChart3 size={20} />}
            title="برای محاسبهٔ افت سرمایه دادهٔ کافی نیست"
            description="حداقل دو روز معاملاتی با بازده TWR معتبر لازم است. بازهٔ بزرگ‌تری را انتخاب کنید یا قیمت‌ها و تاریخچهٔ شاخص‌ها را به‌روزرسانی نمایید."
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <DrawdownChart data={dd.points.map((p) => ({ date: p.date, drawdown: p.drawdown.toNumber() }))} height={240} />
            </div>
            <dl className="grid content-start gap-2 text-[12px]">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">حداکثر افت</dt>
                <dd className="num font-bold text-loss">{pct(dd.maxDrawdown, { maxFractionDigits: 2 })}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">سقف پیش از افت</dt>
                <dd className="num font-semibold text-ink-800">{dd.peakDate ? formatJalaliLong(dd.peakDate, { withWeekday: false }) : '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">کف افت</dt>
                <dd className="num font-semibold text-ink-800">{dd.troughDate ? formatJalaliLong(dd.troughDate, { withWeekday: false }) : '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">بازگشت به سقف</dt>
                <dd className="num font-semibold text-ink-800">{dd.recoveryDate ? formatJalaliLong(dd.recoveryDate, { withWeekday: false }) : 'هنوز بازیابی نشده'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">مدت افت / بازیابی</dt>
                <dd className="num font-semibold text-ink-800">
                  {daysLabel(dd.declineDays)} / {daysLabel(dd.recoveryDays)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2">
                <dt className="text-ink-500">افت فعلی از آخرین سقف</dt>
                <dd className={cn('num font-bold', dd.currentDrawdown !== null && dd.currentDrawdown.lessThan(0) ? 'text-loss' : 'text-gain')}>
                  {pct(dd.currentDrawdown, { maxFractionDigits: 2 })}
                </dd>
              </div>
            </dl>
          </div>
        )}
      </Card>

      {/* نوسان و رابطه با بازار */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<Scale size={17} />}
          title="نوسان و رابطه با شاخص کل"
          subtitle={`از بازده‌های روزانهٔ TWR پرتفوی و بازده روزانهٔ شاخص کل در ${rangeLabel}؛ فقط روزهای مشترک دو سری لحاظ می‌شوند.`}
        />
        {!risk.hasEnoughMarketData ? (
          <Notice tone="warning" className="mb-3">
            <span>
              برای محاسبهٔ بتا، همبستگی و آلفا حداقل {formatQuantity(String(MIN_BETA_OBSERVATIONS))} روز بازده مشترک با شاخص کل لازم است (فعلاً{' '}
              {formatQuantity(String(risk.marketObservations))} روز). بازهٔ بزرگ‌تری انتخاب کنید یا تاریخچهٔ شاخص کل را به‌روزرسانی نمایید؛ تا آن زمان به‌جای عدد گمراه‌کننده «—» نمایش داده می‌شود.
            </span>
          </Notice>
        ) : null}
        {!risk.hasEnoughVolatilityData ? (
          <Notice tone="info" className="mb-3">
            <span>
              نوسان سالانه‌شده به حداقل {formatQuantity(String(MIN_VOLATILITY_OBSERVATIONS))} روز بازده معتبر نیاز دارد (فعلاً {formatQuantity(String(risk.returnObservations))} روز). برای دیدن این شاخص بازهٔ «سه ماه» یا بزرگ‌تر را انتخاب کنید.
            </span>
          </Notice>
        ) : null}
        <div className="grid grid-cols-3 gap-2 sm:gap-2.5">
          {[
            { label: 'نوسان سالانه‌شده', value: pct(vol, { maxFractionDigits: 1 }), hint: 'انحراف معیار بازده روزانه × √۲۵۲' },
            { label: 'بتا نسبت به شاخص', value: beta === null ? '—' : formatDecimal(beta, { maxFractionDigits: 2 }), hint: 'حساسیت به حرکت بازار' },
            { label: 'همبستگی با شاخص', value: risk.correlation === null ? '—' : formatDecimal(risk.correlation, { maxFractionDigits: 2 }), hint: 'بین −۱ و +۱' },
          ].map((it) => (
            <div key={it.label} className="min-w-0 rounded-2xl border border-paper-line bg-paper-soft/70 px-2 py-2.5 sm:px-3">
              <div className="flex items-start gap-1 text-[10.5px] leading-4 text-ink-500 sm:text-[11px]">
                <span className="min-w-0">{it.label}</span>
                <InfoHint text={it.hint} />
              </div>
              <div className={cn('num mt-1 text-[14px] font-extrabold min-[380px]:text-[15px] sm:text-[16px]', it.value === '—' ? 'text-ink-400' : 'text-ink-900')}>{it.value}</div>
            </div>
          ))}
        </div>
        <details className="group mt-3 rounded-2xl border border-paper-line bg-paper-soft/50 px-3.5 py-2.5">
          <summary className="cursor-pointer list-none text-[12px] font-semibold text-ink-600 marker:hidden hover:text-ink-900">
            <span className="inline-flex items-center gap-1.5">
              جزئیات بیشتر (نوسان پایین‌سو، R²، آلفا و بازده مشترک)
              <span className="text-ink-400 transition-transform group-open:rotate-180">▾</span>
            </span>
          </summary>
          <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: 'نوسان پایین‌سوی سالانه', value: pct(risk.downsideVolatility, { maxFractionDigits: 1 }), hint: 'فقط از بازده‌های منفی' },
              { label: 'ضریب تعیین R²', value: pct(risk.rSquared, { maxFractionDigits: 1 }), hint: 'سهم حرکت پرتفو که با بازار توضیح داده می‌شود' },
              {
                label: 'بازده مازاد (آلفای ساده)',
                value: pct(risk.alphaVsMarket, { signed: true, maxFractionDigits: 2 }),
                hint: 'بازده پرتفو − بتا × بازده شاخص کل در روزهای مشترک (بدون نرخ بدون ریسک)',
                tone: risk.alphaVsMarket === null ? 'text-ink-400' : signToneClass(decToString(risk.alphaVsMarket)),
                className: 'col-span-2 sm:col-span-1',
              },
            ].map((it) => (
              <div key={it.label} className={cn('rounded-2xl border border-paper-line bg-white/70 px-3 py-2.5', it.className)}>
                <div className="flex items-center gap-1 text-[11px] leading-4 text-ink-500">
                  <span>{it.label}</span>
                  <InfoHint text={it.hint} />
                </div>
                <div className={cn('num mt-1 text-[15px] font-extrabold', it.tone ?? (it.value === '—' ? 'text-ink-400' : 'text-ink-900'))}>{it.value}</div>
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-paper-line/70 pt-2.5 text-[12px] text-ink-600">
            <span>
              بازده پرتفو در روزهای مشترک: <span className={cn('num font-semibold', risk.periodReturn === null ? 'text-ink-400' : signToneClass(decToString(risk.periodReturn)))}>{pct(risk.periodReturn, { signed: true })}</span>
            </span>
            <span>
              بازده شاخص کل در همان روزها:{' '}
              <span className={cn('num font-semibold', risk.periodReturnMarket === null ? 'text-ink-400' : signToneClass(decToString(risk.periodReturnMarket)))}>{pct(risk.periodReturnMarket, { signed: true })}</span>
            </span>
            <span>
              روزهای بازده معتبر پرتفو: <span className="num font-semibold text-ink-700">{formatQuantity(String(risk.returnObservations))}</span>
            </span>
            <span>
              روزهای مشترک با شاخص: <span className="num font-semibold text-ink-700">{formatQuantity(String(risk.marketObservations))}</span>
            </span>
          </div>
        </details>
      </Card>

      {/* تمرکز و توزیع */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 sm:p-5">
          <SectionHeader icon={<PieIcon size={17} />} title="ترکیب دارایی‌ها" subtitle="سهم هر دارایی و موجودی نقد از ارزش کل پرتفوی (وضعیت جاری)" />
          {composition.length > 0 ? (
            <AllocationDonut items={composition} unit={unit} height={200} />
          ) : (
            <EmptyState icon={<PieIcon size={20} />} title="دارایی یا نقدی برای نمایش نیست" />
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionHeader icon={<Layers size={17} />} title="توزیع بر اساس نوع دارایی" subtitle="سهم سهام، صندوق سرمایه‌گذاری، صندوق کالایی (طلا و نقره) و نقد از ارزش کل پرتفوی" />
          {concentration.assetClassBreakdown.length > 0 ? (
            <ul className="space-y-3">
              {concentration.assetClassBreakdown.map((b) => (
                <ShareBar key={b.assetClass} label={b.label} weight={b.weight.toNumber()} color={CLASS_COLORS[b.assetClass]} valueText={`(${formatMoney(decToString(b.value), unit)})`} />
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Layers size={20} />} title="داده‌ای برای توزیع وجود ندارد" />
          )}
          <div className="mt-4 border-t border-paper-line/70 pt-3 text-[11.5px] leading-6 text-ink-500">
            <div className="flex items-center justify-between">
              <span>شاخص تمرکز HHI (دارایی‌های غیرنقد)</span>
              <span className="num font-bold text-ink-800">{concentration.hhi === null ? '—' : formatDecimal(concentration.hhi, { maxFractionDigits: 3 })}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>معادل تعداد مؤثر دارایی (۱ ÷ HHI)</span>
              <span className="num font-bold text-ink-800">{concentration.effectiveHoldings === null ? '—' : formatDecimal(concentration.effectiveHoldings, { maxFractionDigits: 1 })}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>وزن ۳ دارایی بزرگ</span>
              <span className="num font-bold text-ink-800">{pct(concentration.top3Weight, { maxFractionDigits: 1 })}</span>
            </div>
            <p className="mt-1.5 text-[11px] text-ink-400">
              راهنما: HHI کمتر از ۰٫۱۵ تنوع‌یافته، ۰٫۱۵ تا ۰٫۲۵ تمرکز متوسط و بیش از ۰٫۲۵ متمرکز. سهم نقد در این شاخص لحاظ نمی‌شود و جدا گزارش می‌شود.
            </p>
          </div>
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionHeader icon={<Layers size={17} />} title="تمرکز صنعت" subtitle="سهم هر صنعت از ارزش دارایی‌های غیرنقد؛ صنعت هر نماد از TSETMC دریافت و ذخیره می‌شود." />
          {sectorBars.length > 0 ? (
            <>
              <ul className="space-y-3">
                {sectorBars.map((s) => (
                  <ShareBar key={s.label} label={s.label} weight={s.weight} color={s.color} />
                ))}
              </ul>
              {concentration.assetsWithoutSector > 0 ? (
                <p className="mt-3 text-[11px] leading-5 text-ink-400">
                  برای {formatQuantity(String(concentration.assetsWithoutSector))} دارایی هنوز صنعت ثبت نشده است؛ با به‌روزرسانی قیمت‌ها از TSETMC دریافت و در سطل «بدون صنعت ثبت‌شده» لحاظ می‌شود.
                </p>
              ) : null}
            </>
          ) : (
            <EmptyState icon={<Layers size={20} />} title="دارایی غیرنقدی برای تحلیل صنعت وجود ندارد" />
          )}
        </Card>
      </div>

      {/* ریسک هر دارایی */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<Activity size={17} />}
          title="ریسک هر دارایی"
          subtitle="بتا و نوسان هر دارایی از بازدهٔ قیمت پایانی تعدیل‌شده در برابر شاخص کل محاسبه می‌شود؛ وزن‌ها بر اساس ارزش روز فعلی است."
        />
        {risk.assets.length === 0 ? (
          <EmptyState icon={<BarChart3 size={20} />} title="دارایی فعالی برای تحلیل ریسک وجود ندارد" />
        ) : (
          <>
            {/* موبایل: کارت برای هر دارایی به‌جای اسکرول افقی جدول */}
            <ul className="divide-y divide-paper-line/70 sm:hidden">
              {risk.assets.map((a) => (
                <li key={a.assetId} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-ink-900">{a.symbol}</span>
                    <span className="num text-[12px] text-ink-600">وزن {pct(a.weight, { maxFractionDigits: 1 })}</span>
                  </div>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-[11.5px]">
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <dt className="text-ink-500">نوسان</dt>
                      <dd className="num mt-0.5 font-bold text-ink-800">{a.volatility === null ? <span className="font-normal text-ink-400">دادهٔ کافی نیست</span> : pct(a.volatility, { maxFractionDigits: 1 })}</dd>
                    </div>
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <dt className="text-ink-500">بتا</dt>
                      <dd className={cn('num mt-0.5 font-bold', a.beta === null ? 'text-ink-400' : 'text-ink-800')}>{a.beta === null ? '—' : formatDecimal(a.beta, { maxFractionDigits: 2 })}</dd>
                    </div>
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <dt className="text-ink-500">همبستگی</dt>
                      <dd className="num mt-0.5 font-bold text-ink-800">{a.correlation === null ? '—' : formatDecimal(a.correlation, { maxFractionDigits: 2 })}</dd>
                    </div>
                  </dl>
                  <div className="mt-1.5 text-[11px] text-ink-500">روزهای داده: {formatQuantity(String(a.observations))}</div>
                </li>
              ))}
            </ul>
            {/* دسکتاپ/تبلت: جدول کامل */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[700px] border-collapse text-right text-[12.5px]">
                <thead>
                  <tr className="border-b border-paper-line text-[11.5px] text-ink-500">
                    <th className="px-3 py-2 font-semibold">نماد</th>
                    <th className="px-3 py-2 font-semibold">وزن در پرتفوی</th>
                    <th className="px-3 py-2 font-semibold">نوسان سالانه‌شده</th>
                    <th className="px-3 py-2 font-semibold">بتا</th>
                    <th className="px-3 py-2 font-semibold">همبستگی</th>
                    <th className="px-3 py-2 font-semibold">روزهای داده</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-paper-line/60">
                  {risk.assets.map((a) => (
                    <tr key={a.assetId} className="num">
                      <td className="px-3 py-2 font-bold text-ink-900">{a.symbol}</td>
                      <td className="px-3 py-2 text-ink-700">{pct(a.weight, { maxFractionDigits: 1 })}</td>
                      <td className="px-3 py-2 text-ink-700">{a.volatility === null ? <span className="text-ink-400">دادهٔ کافی نیست</span> : pct(a.volatility, { maxFractionDigits: 1 })}</td>
                      <td className={cn('px-3 py-2 font-semibold', a.beta === null ? 'text-ink-400' : 'text-ink-800')}>{a.beta === null ? '—' : formatDecimal(a.beta, { maxFractionDigits: 2 })}</td>
                      <td className="px-3 py-2 text-ink-700">{a.correlation === null ? '—' : formatDecimal(a.correlation, { maxFractionDigits: 2 })}</td>
                      <td className="px-3 py-2 text-ink-500">{formatQuantity(String(a.observations))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <p className="mt-3 text-[11.5px] leading-6 text-ink-400">
          برای نوسان هر دارایی حداقل {formatQuantity(String(MIN_VOLATILITY_OBSERVATIONS))} روز و برای بتا و همبستگی حداقل {formatQuantity(String(MIN_BETA_OBSERVATIONS))} روز بازده مشترک با شاخص کل لازم است.
          {assetsById.size > 0 ? ' نمادهایی که قیمت روزانهٔ کافی در بازهٔ انتخابی ندارند، در این جدول «دادهٔ کافی نیست» نشان داده می‌شوند.' : ''}
        </p>
      </Card>

      <p className="flex items-start gap-1.5 text-[11.5px] leading-6 text-ink-400">
        <InfoHint text="این شاخص‌ها ابزار خودارزیابی هستند و توصیهٔ خرید و فروش نیستند. با تاریخچهٔ کوتاه (کمتر از حدود سه ماه) نوسان و بتا معنای مطمئنی ندارند؛ به همین دلیل تا رسیدن حجم نمونه به حد لازم عدد نمایش داده نمی‌شود." />
        <span>
          راهنمای تفسیر: نوسان و بتا با نمونهٔ کمتر از {formatQuantity(String(MIN_VOLATILITY_OBSERVATIONS))} روز بازده نمایش داده نمی‌شوند و بتا با کمتر از {formatQuantity(String(MIN_BETA_OBSERVATIONS))} روز مشترک محاسبه نمی‌شود.
          ارزش کل پرتفوی برای وزن‌ها: {formatMoney(decToString(concentration.totalValue), unit, { withUnit: true, maxFractionDigits: 0 })}.
        </span>
      </p>
    </div>
  );
}
