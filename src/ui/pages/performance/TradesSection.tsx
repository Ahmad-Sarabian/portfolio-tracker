import { useMemo, useState } from 'react';
import { ArrowLeftRight, Award, Clock, Percent, Scale, Target, TrendingUp } from 'lucide-react';
import type { CurrencyUnit } from '@/core/types';
import { Dec, decToString } from '@/core/decimal';
import { formatDecimal, formatJalaliLong, formatJalaliNumeric, formatMoney, formatPercent, formatQuantity } from '@/core/formatting';
import { lotStatusLabel, lotsNewestFirst, type LotAnalysis, type TradeQualitySummary } from '@/core/financial/trades';
import { ExcessReturnBarsChart, type ExcessReturnBar } from '../../charts/charts';
import { Badge, Button, Card, EmptyState, InfoHint, Notice, SectionHeader } from '../../components/primitives';
import { MetricCard } from '../../components/MetricCard';
import { signToneClass } from '../../components/displayHelpers';
import { cn } from '../../cn';

function pct(v: Dec | null, opts: { signed?: boolean; maxFractionDigits?: number } = {}): string {
  return v === null ? '—' : formatPercent(v, { maxFractionDigits: opts.maxFractionDigits ?? 2, signed: opts.signed ?? false });
}

const STATUS_TONE: Record<LotAnalysis['status'], 'gain' | 'brass' | 'neutral'> = {
  open: 'neutral',
  partial: 'brass',
  closed: 'gain',
};

const INITIAL_ROWS = 10;

export interface TradesSectionProps {
  quality: TradeQualitySummary;
  unit: CurrencyUnit;
  onGoTransactions?: () => void;
}

/**
 * زبانهٔ «کیفیت معاملات»: نرخ برد، نسبت برد/باخت، بازده هر خرید در مقابل شاخص کل، دورهٔ نگهداری و جدول خریدها/فروش‌ها.
 * همهٔ اعداد از computeTradeQuality (FIFO) می‌آیند؛ UI فقط نمایش می‌دهد.
 */
export function TradesSection({ quality: q, unit, onGoTransactions }: TradesSectionProps) {
  const [showAllLots, setShowAllLots] = useState(false);
  const [showAllSells, setShowAllSells] = useState(false);

  const lots = useMemo(() => lotsNewestFirst(q.lots), [q.lots]);
  const visibleLots = showAllLots ? lots : lots.slice(0, INITIAL_ROWS);
  const sells = useMemo(() => [...q.sells].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.txId < b.txId ? 1 : -1)), [q.sells]);
  const visibleSells = showAllSells ? sells : sells.slice(0, INITIAL_ROWS);

  // نمودار بازده مازاد: ۱۲ خرید آخر که دادهٔ شاخص دارند
  const chartBars = useMemo<ExcessReturnBar[]>(
    () =>
      lots
        .filter((l) => l.excessReturnPct !== null && l.returnPct !== null && l.benchmarkReturnPct !== null)
        .slice(0, 12)
        .reverse()
        .map((l) => ({
          key: l.txId,
          symbol: l.symbol,
          date: l.buyDate,
          lotReturn: l.returnPct!.toNumber(),
          benchReturn: l.benchmarkReturnPct!.toNumber(),
          excess: l.excessReturnPct!.toNumber(),
        })),
    [lots],
  );
  const lotsWithReturnAndBenchmark = lots.filter((l) => l.excessReturnPct !== null).length;

  const hasAnyTrade = q.totalBuys > 0 || q.totalSells > 0;

  if (!hasAnyTrade) {
    return (
      <Card>
        <EmptyState
          icon={<ArrowLeftRight size={22} />}
          title="هنوز معامله‌ای برای تحلیل کیفیت ثبت نشده است"
          description="پس از ثبت خرید و فروش‌ها، این بخش بازده هر خرید را با شاخص کل مقایسه می‌کند و نرخ برد، نسبت برد به باخت و دورهٔ نگهداری را نشان می‌دهد."
          action={
            onGoTransactions ? (
              <Button variant="secondary" onClick={onGoTransactions}>
                رفتن به صفحهٔ معاملات
              </Button>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {/* خلاصهٔ کیفیت */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-3 xl:grid-cols-5">
        <MetricCard
          icon={<Target size={16} />}
          title="نرخ برد فروش‌ها"
          hint="درصد فروش‌هایی که با سود (خالص دریافتی بیش از بهای تمام‌شدهٔ همان واحدها) بسته شده‌اند. بهای تمام‌شده به روش FIFO از قدیمی‌ترین خریدها محاسبه می‌شود."
          value={pct(q.sellWinRate, { maxFractionDigits: 1 })}
          valueTone={q.sellWinRate === null ? 'text-ink-400' : 'text-ink-900'}
          sub={
            q.totalSells === 0
              ? 'هنوز فروشی ثبت نشده است'
              : `${formatQuantity(String(q.sellWins))} فروش سودده · ${formatQuantity(String(q.sellLosses))} زیان‌ده از ${formatQuantity(String(q.totalSells))} فروش`
          }
        />
        <MetricCard
          icon={<Scale size={16} />}
          title="نسبت برد به باخت"
          hint="میانگین سود فروش‌های سودده تقسیم بر میانگین زیان فروش‌های زیان‌ده. مقدار بیش از ۱ یعنی میانگین سودها از میانگین زیان‌ها بزرگ‌تر است."
          value={q.payoffRatio === null ? '—' : formatDecimal(q.payoffRatio, { maxFractionDigits: 2 })}
          valueTone={q.payoffRatio === null ? 'text-ink-400' : 'text-ink-900'}
          sub={
            q.avgWin === null && q.avgLoss === null
              ? 'برای محاسبه به فروش سودده و زیان‌ده نیاز است'
              : `میانگین سود: ${q.avgWin === null ? '—' : formatMoney(decToString(q.avgWin), unit)} · میانگین زیان: ${q.avgLoss === null ? '—' : formatMoney(decToString(q.avgLoss), unit)}`
          }
        />
        <MetricCard
          icon={<TrendingUp size={16} />}
          title="میانگین بازده هر خرید"
          hint="بازده هر خرید (لات) = (خالص دریافتی از فروش‌ها + ارزش روز باقی‌مانده) ÷ بهای تمام‌شده − ۱. میانگین به وزن بهای تمام‌شدهٔ هر خرید گرفته می‌شود؛ خریدهای باز با قیمت روز ارزش‌گذاری می‌شوند."
          value={pct(q.weightedAvgLotReturn, { signed: true, maxFractionDigits: 2 })}
          valueTone={q.weightedAvgLotReturn === null ? 'text-ink-400' : signToneClass(decToString(q.weightedAvgLotReturn))}
          sub={
            q.weightedAvgBenchmarkReturn === null
              ? 'بازده شاخص کل برای این بازه‌ها در دسترس نیست'
              : `بازده شاخص کل در همان بازه‌ها: ${pct(q.weightedAvgBenchmarkReturn, { signed: true, maxFractionDigits: 2 })}`
          }
        />
        <MetricCard
          icon={<Award size={16} />}
          title="بازده مازاد نسبت به شاخص"
          hint="بازده هر خرید منهای بازده شاخص کل از تاریخ خرید تا فروش کامل (یا امروز). مقدار مثبت یعنی این خرید از شاخص کل جلوتر بوده است."
          value={pct(q.weightedAvgExcessReturn, { signed: true, maxFractionDigits: 2 })}
          valueTone={q.weightedAvgExcessReturn === null ? 'text-ink-400' : signToneClass(decToString(q.weightedAvgExcessReturn))}
          sub={
            q.beatBenchmarkRate === null
              ? 'دادهٔ شاخص کل برای مقایسه در دسترس نیست'
              : `${pct(q.beatBenchmarkRate, { maxFractionDigits: 1 })} خریدها بهتر از شاخص کل (${formatQuantity(String(q.lotsWithBenchmark))} خرید دارای دادهٔ شاخص)`
          }
        />
        <MetricCard
          icon={<Clock size={16} />}
          title="دورهٔ نگهداری خریدها"
          hint="میانگین تعداد روز از تاریخ خرید تا فروش کامل برای خریدهای بسته‌شده. مقایسهٔ دورهٔ برنده‌ها و بازنده‌ها الگوی «سود را زود بستن و زیان را نگه داشتن» را آشکار می‌کند."
          value={q.avgHoldingDays === null ? '—' : `${formatDecimal(q.avgHoldingDays, { maxFractionDigits: 1 })} روز`}
          valueTone={q.avgHoldingDays === null ? 'text-ink-400' : 'text-ink-900'}
          sub={
            q.closedLots === 0
              ? 'هنوز خریدی به‌طور کامل فروخته نشده است'
              : `برنده‌ها: ${q.avgHoldingDaysWinners === null ? '—' : `${formatDecimal(q.avgHoldingDaysWinners, { maxFractionDigits: 0 })} روز`} · بازنده‌ها: ${q.avgHoldingDaysLosers === null ? '—' : `${formatDecimal(q.avgHoldingDaysLosers, { maxFractionDigits: 0 })} روز`} · میانه: ${q.medianHoldingDays === null ? '—' : `${formatDecimal(q.medianHoldingDays, { maxFractionDigits: 0 })} روز`}`
          }
          className="col-span-2 sm:col-span-1"
        />
      </div>

      {/* نمودار بازده مازاد هر خرید */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<Percent size={17} />}
          title="بازده هر خرید در مقابل شاخص کل"
          subtitle={`بازده مازاد هر خرید (بازده خرید منهای بازده «${q.benchmarkName}» از تاریخ خرید تا فروش کامل یا امروز) — میلهٔ سبز: بهتر از شاخص، میلهٔ قرمز: ضعیف‌تر از شاخص`}
          action={<Badge tone="outline">{formatQuantity(String(Math.min(12, lotsWithReturnAndBenchmark)))} خرید اخیر</Badge>}
        />
        {!q.hasBenchmarkData ? (
          <Notice tone="warning">
            <span>تاریخچهٔ شاخص کل هنوز دریافت نشده است؛ برای مقایسهٔ هر خرید با بازار، «به‌روزرسانی قیمت‌ها» را در نوار بالا اجرا کنید. تا آن زمان بازده خرید و شاخص «—» نمایش داده می‌شود.</span>
          </Notice>
        ) : chartBars.length === 0 ? (
          <EmptyState
            icon={<Percent size={20} />}
            title="دادهٔ کافی برای مقایسه با شاخص نیست"
            description="برای محاسبهٔ بازده شاخص در بازهٔ یک خرید، تاریخچهٔ شاخص کل باید تاریخ خرید را پوشش دهد. تاریخچهٔ شاخص را به‌روزرسانی کنید یا بازهٔ تحلیل را بررسی نمایید."
          />
        ) : (
          <>
            <ExcessReturnBarsChart data={chartBars} />
            <p className="mt-2 text-[11.5px] leading-5 text-ink-400">
              خریدهای باز با ارزش روز و خریدهای بسته‌شده با خالص دریافتی فروش سنجیده می‌شوند. {lotsWithReturnAndBenchmark > 12 ? `فقط ${formatQuantity(String(12))} خرید آخر نمایش داده شده است (از ${formatQuantity(String(lotsWithReturnAndBenchmark))} خرید دارای دادهٔ شاخص).` : ''}
            </p>
          </>
        )}
      </Card>

      {/* جدول خریدها */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<ArrowLeftRight size={17} />}
          title="خریدها و نتیجهٔ هر خرید"
          subtitle="هر خرید یک بستهٔ جدا با تاریخ و بهای تمام‌شدهٔ خودش است؛ فروش‌ها به روش FIFO از قدیمی‌ترین خریدها کم می‌شوند و بازده هر خرید جدا محاسبه می‌شود."
          action={
            q.lots.length > INITIAL_ROWS ? (
              <Button variant="secondary" size="sm" onClick={() => setShowAllLots((s) => !s)}>
                {showAllLots ? 'نمایش کمتر' : `نمایش همه (${formatQuantity(String(q.lots.length))})`}
              </Button>
            ) : undefined
          }
        />
        {/* موبایل: کارت هر خرید */}
        <ul className="divide-y divide-paper-line/70 sm:hidden">
          {visibleLots.map((l) => (
            <li key={l.txId} className="py-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-ink-900">{l.symbol}</div>
                  <div className="num text-[11px] text-ink-500">
                    {formatJalaliNumeric(l.buyDate)}
                    {l.soldQuantity.greaterThan(0) ? ` · فروش ${formatQuantity(decToString(l.soldQuantity))} از ${formatQuantity(decToString(l.boughtQuantity))}` : ` · ${formatQuantity(decToString(l.boughtQuantity))} واحد`}
                  </div>
                </div>
                <Badge tone={STATUS_TONE[l.status]}>{lotStatusLabel(l.status)}</Badge>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-[11.5px]">
                <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                  <div className="text-ink-500">بازده خرید</div>
                  <div className={cn('num mt-0.5 font-bold', l.returnPct === null ? 'text-ink-400' : signToneClass(decToString(l.returnPct)))}>{pct(l.returnPct, { signed: true })}</div>
                </div>
                <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                  <div className="text-ink-500">بازده شاخص</div>
                  <div className="num mt-0.5 font-bold text-ink-700">{pct(l.benchmarkReturnPct, { signed: true })}</div>
                </div>
                <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                  <div className="text-ink-500">بازده مازاد</div>
                  <div className={cn('num mt-0.5 font-bold', l.excessReturnPct === null ? 'text-ink-400' : signToneClass(decToString(l.excessReturnPct)))}>{pct(l.excessReturnPct, { signed: true })}</div>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-ink-600">
                <span>
                  بهای تمام‌شده: <span className="num font-semibold text-ink-800">{formatMoney(decToString(l.totalCost), unit)}</span>
                </span>
                <span>
                  سود/زیان:{' '}
                  <span className={cn('num font-semibold', l.pnl === null ? 'text-ink-400' : signToneClass(decToString(l.pnl)))}>{l.pnl === null ? 'بدون قیمت' : formatMoney(decToString(l.pnl), unit, { signed: true })}</span>
                </span>
                <span>
                  نگهداری: <span className="num font-semibold text-ink-800">{l.holdingDays === null ? '—' : `${formatQuantity(String(l.holdingDays))} روز`}</span>
                </span>
              </div>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[860px] border-collapse text-right text-[12.5px]">
            <thead>
              <tr className="border-b border-paper-line text-[11.5px] text-ink-500">
                <th className="px-3 py-2 font-semibold">نماد و تاریخ خرید</th>
                <th className="px-3 py-2 font-semibold">بهای تمام‌شده ({unit === 'IRT' ? 'تومان' : 'ریال'})</th>
                <th className="px-3 py-2 font-semibold">سود / زیان</th>
                <th className="px-3 py-2 font-semibold">بازده خرید</th>
                <th className="px-3 py-2 font-semibold">بازده {q.benchmarkName}</th>
                <th className="px-3 py-2 font-semibold">بازده مازاد</th>
                <th className="px-3 py-2 font-semibold">نگهداری</th>
                <th className="px-3 py-2 font-semibold">وضعیت</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-paper-line/60">
              {visibleLots.map((l) => (
                <tr key={l.txId} className="num">
                  <td className="px-3 py-2.5">
                    <div className="font-bold text-ink-900">{l.symbol}</div>
                    <div className="text-[11px] font-normal text-ink-400">
                      {formatJalaliNumeric(l.buyDate)}
                      {l.soldQuantity.greaterThan(0) ? ` · فروش ${formatQuantity(decToString(l.soldQuantity))} از ${formatQuantity(decToString(l.boughtQuantity))}` : ` · ${formatQuantity(decToString(l.boughtQuantity))} واحد`}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-ink-700">{formatMoney(decToString(l.totalCost), unit)}</td>
                  <td className={cn('px-3 py-2.5 font-semibold', l.pnl === null ? 'text-ink-400' : signToneClass(decToString(l.pnl)))}>
                    {l.pnl === null ? 'بدون قیمت' : formatMoney(decToString(l.pnl), unit, { signed: true })}
                  </td>
                  <td className={cn('px-3 py-2.5 font-bold', l.returnPct === null ? 'text-ink-400' : signToneClass(decToString(l.returnPct)))}>{pct(l.returnPct, { signed: true })}</td>
                  <td className="px-3 py-2.5 text-ink-600">{pct(l.benchmarkReturnPct, { signed: true })}</td>
                  <td className={cn('px-3 py-2.5 font-semibold', l.excessReturnPct === null ? 'text-ink-400' : signToneClass(decToString(l.excessReturnPct)))}>{pct(l.excessReturnPct, { signed: true })}</td>
                  <td className="px-3 py-2.5 text-ink-600">{l.holdingDays === null ? '—' : `${formatQuantity(String(l.holdingDays))} روز`}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={STATUS_TONE[l.status]}>{lotStatusLabel(l.status)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!showAllLots && lots.length > INITIAL_ROWS ? (
          <p className="mt-2 text-[11px] text-ink-400">{formatQuantity(String(INITIAL_ROWS))} خرید آخر نمایش داده شده است (از {formatQuantity(String(lots.length))} خرید).</p>
        ) : null}
      </Card>

      {/* جدول فروش‌ها */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          icon={<TrendingUp size={17} />}
          title="فروش‌ها و سود محقق‌شده"
          subtitle="هر فروش با بهای تمام‌شدهٔ واحدهای فروخته‌شده (روش FIFO) سنجیده می‌شود؛ خالص دریافتی = تعداد × قیمت − کارمزد."
          action={
            sells.length > INITIAL_ROWS ? (
              <Button variant="secondary" size="sm" onClick={() => setShowAllSells((s) => !s)}>
                {showAllSells ? 'نمایش کمتر' : `نمایش همه (${formatQuantity(String(sells.length))})`}
              </Button>
            ) : undefined
          }
        />
        {sells.length === 0 ? (
          <EmptyState
            icon={<TrendingUp size={20} />}
            title="هنوز فروشی ثبت نشده است"
            description="با ثبت فروش، سود یا زیان محقق‌شده، بازده هر خرید و نرخ برد فروش‌ها این‌جا نمایش داده می‌شود."
          />
        ) : (
          <>
            {/* موبایل: کارت هر فروش */}
            <ul className="divide-y divide-paper-line/70 sm:hidden">
              {visibleSells.map((s) => (
                <li key={s.txId} className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-bold text-ink-900">{s.symbol}</div>
                      <div className="num text-[11px] text-ink-500">{formatJalaliNumeric(s.date)}</div>
                    </div>
                    <div className="text-left">
                      <div className={cn('num text-[13px] font-bold', signToneClass(decToString(s.realizedPnL)))}>{formatMoney(decToString(s.realizedPnL), unit, { signed: true })}</div>
                      <div className={cn('num text-[11.5px] font-semibold', s.returnPct === null ? 'text-ink-400' : signToneClass(decToString(s.returnPct)))}>{pct(s.returnPct, { signed: true })}</div>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-[11.5px]">
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <div className="text-ink-500">تعداد</div>
                      <div className="num mt-0.5 font-bold text-ink-800">{formatQuantity(decToString(s.quantity))}</div>
                    </div>
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <div className="text-ink-500">خالص دریافتی</div>
                      <div className="num mt-0.5 font-bold text-ink-800">{formatMoney(decToString(s.proceeds), unit)}</div>
                    </div>
                    <div className="rounded-xl bg-paper-soft/70 px-2.5 py-1.5">
                      <div className="text-ink-500">بهای تمام‌شده</div>
                      <div className="num mt-0.5 font-bold text-ink-800">{formatMoney(decToString(s.costOfSold), unit)}</div>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[760px] border-collapse text-right text-[12.5px]">
                <thead>
                  <tr className="border-b border-paper-line text-[11.5px] text-ink-500">
                    <th className="px-3 py-2 font-semibold">نماد و تاریخ فروش</th>
                    <th className="px-3 py-2 font-semibold">تعداد</th>
                    <th className="px-3 py-2 font-semibold">خالص دریافتی</th>
                    <th className="px-3 py-2 font-semibold">بهای تمام‌شده</th>
                    <th className="px-3 py-2 font-semibold">سود / زیان محقق‌شده</th>
                    <th className="px-3 py-2 font-semibold">بازده فروش</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-paper-line/60">
                  {visibleSells.map((s) => (
                    <tr key={s.txId} className="num">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-ink-900">{s.symbol}</div>
                        <div className="text-[11px] font-normal text-ink-500">{formatJalaliNumeric(s.date)}</div>
                      </td>
                      <td className="px-3 py-2.5 text-ink-700">{formatQuantity(decToString(s.quantity))}</td>
                      <td className="px-3 py-2.5 text-ink-700">{formatMoney(decToString(s.proceeds), unit)}</td>
                      <td className="px-3 py-2.5 text-ink-700">{formatMoney(decToString(s.costOfSold), unit)}</td>
                      <td className={cn('px-3 py-2.5 font-semibold', signToneClass(decToString(s.realizedPnL)))}>{formatMoney(decToString(s.realizedPnL), unit, { signed: true })}</td>
                      <td className={cn('px-3 py-2.5 font-bold', s.returnPct === null ? 'text-ink-400' : signToneClass(decToString(s.returnPct)))}>{pct(s.returnPct, { signed: true })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {q.totalSells > 0 ? (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[11.5px] text-ink-500">
            <span>
              ضریب سود (Profit factor):{' '}
              <span className="num font-semibold text-ink-700">{q.profitFactor === null ? '—' : formatDecimal(q.profitFactor, { maxFractionDigits: 2 })}</span>
              <span className="mr-1 text-ink-400">(مجموع سود فروش‌ها ÷ مجموع زیان فروش‌ها)</span>
            </span>
            <span>
              نرخ برد خریدهای بسته‌شده:{' '}
              <span className="num font-semibold text-ink-700">{pct(q.lotWinRate, { maxFractionDigits: 1 })}</span>
              <span className="mr-1 text-ink-400">
                ({formatQuantity(String(q.lotWins))} برنده از {formatQuantity(String(q.closedLots))} خرید بسته‌شده{q.openLots > 0 ? ` · ${formatQuantity(String(q.openLots))} خرید باز` : ''})
              </span>
            </span>
            <span>
              تاریخ ارزیابی ارزش خریدهای باز: <span className="num font-semibold text-ink-700">{formatJalaliLong(q.asOfDate, { withWeekday: false })}</span>
            </span>
          </div>
        ) : null}
      </Card>

      <p className="flex items-start gap-1.5 text-[11.5px] leading-6 text-ink-400">
        <InfoHint text="روش FIFO فقط برای تحلیل کیفیت معاملات است؛ حسابداری پرتفوی (بهای تمام‌شده، سود تحقق‌یافته و ارزش‌گذاری) همچنان با روش میانگین موزون متحرک موتور مالی محاسبه می‌شود." />
        <span>
          روش محاسبه: برای هر خرید یک بستهٔ جدا (لات) با بهای تمام‌شدهٔ خودش (شامل کارمزد و پرداخت‌های افزایش سرمایه) نگه داشته می‌شود و فروش‌ها به ترتیب از قدیمی‌ترین خریدها کم می‌شوند.
          بازده شاخص کل از تاریخ خرید تا تاریخ فروش کامل (یا امروز برای خریدهای باز) با آخرین مقدار موجود شاخص در آن تاریخ‌ها سنجیده می‌شود. با تعداد معاملهٔ کم، نرخ برد و نسبت‌ها فقط جنبهٔ راهنما دارند و توصیهٔ معاملاتی نیستند.
        </span>
      </p>
    </div>
  );
}
