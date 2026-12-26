import { useId } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDecimal, toPersianDigits } from '@/core/formatting';
import type { CurrencyUnit } from '@/core/types';
import { axisAmountTick, axisDateTick, rialToChartNumber, tooltipAmount, tooltipDateLabel } from './chartUtils';
import { CHART_COLORS } from './palette';

/* eslint-disable @typescript-eslint/no-explicit-any */

function MoneyTooltip({ active, payload, label, unit, signed, labelPrefix }: any) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
      <div className="mb-1 text-[11px] text-ink-200">{tooltipDateLabel(String(label))}</div>
      {payload
        .filter((p: any) => p.value !== null && p.value !== undefined && !Number.isNaN(p.value))
        .map((p: any) => (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1.5 text-ink-100">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color || p.stroke || CHART_COLORS.brass }} />
              {labelPrefix ? `${labelPrefix} ${p.name ?? ''}` : (p.name ?? '')}
            </span>
            <span className="num font-semibold">{tooltipAmount(Number(p.value), unit as CurrencyUnit, signed)}</span>
          </div>
        ))}
    </div>
  );
}

function IndexTooltip({ active, payload, label }: any) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
      <div className="mb-1 text-[11px] text-ink-200">{tooltipDateLabel(String(label))}</div>
      {payload
        .filter((p: any) => p.value !== null && p.value !== undefined && !Number.isNaN(p.value))
        .map((p: any) => (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1.5 text-ink-100">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color || p.stroke }} />
              {p.name}
            </span>
            <span className="num font-semibold">{formatDecimal(Number(p.value), { maxFractionDigits: 1 })}</span>
          </div>
        ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                        نمودار ارزش پرتفوی                          */
/* ------------------------------------------------------------------ */

export function PortfolioValueChart({
  data,
  unit,
  height = 250,
}: {
  /** نقاط: تاریخ ISO و مقدار ریالی (رشتهٔ Decimal) */
  data: Array<{ date: string; value: string }>;
  unit: CurrencyUnit;
  height?: number;
}) {
  const gid = useId().replace(/:/g, '');
  const chartData = data.map((d) => ({ date: d.date, value: rialToChartNumber(d.value, unit) }));
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id={`pv-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART_COLORS.gain} stopOpacity={0.32} />
              <stop offset="100%" stopColor={CHART_COLORS.gain} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            minTickGap={45}
            tickMargin={8}
          />
          <YAxis
            orientation="right"
            width={56}
            tickFormatter={(v) => axisAmountTick(Number(v), unit)}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            domain={['auto', 'auto']}
          />
          <Tooltip content={<MoneyTooltip unit={unit} />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          <Area type="monotone" dataKey="value" name="ارزش پرتفوی" stroke={CHART_COLORS.gain} strokeWidth={2.2} fill={`url(#pv-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                         نمودار سود و زیان                          */
/* ------------------------------------------------------------------ */

export function PnlChart({
  data,
  unit,
  height = 200,
  showRealized = false,
}: {
  data: Array<{ date: string; totalPnL: string; realizedPnL?: string }>;
  unit: CurrencyUnit;
  height?: number;
  showRealized?: boolean;
}) {
  const gid = useId().replace(/:/g, '');
  const chartData = data.map((d) => ({
    date: d.date,
    totalPnL: rialToChartNumber(d.totalPnL, unit),
    realizedPnL: d.realizedPnL !== undefined ? rialToChartNumber(d.realizedPnL, unit) : undefined,
  }));
  const last = chartData.length > 0 ? chartData[chartData.length - 1].totalPnL : 0;
  const color = last >= 0 ? CHART_COLORS.gain : CHART_COLORS.loss;
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id={`pnl-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.26} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            minTickGap={45}
            tickMargin={8}
          />
          <YAxis
            orientation="right"
            width={56}
            tickFormatter={(v) => axisAmountTick(Number(v), unit)}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
          />
          <ReferenceLine y={0} stroke="rgba(22,36,44,0.28)" strokeDasharray="4 4" />
          <Tooltip content={<MoneyTooltip unit={unit} signed />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          {showRealized ? (
            <Area type="monotone" dataKey="realizedPnL" name="سود تحقق‌یافته" stroke={CHART_COLORS.brass} strokeWidth={1.6} fill="none" dot={false} strokeDasharray="4 3" />
          ) : null}
          <Area type="monotone" dataKey="totalPnL" name="سود و زیان کل" stroke={color} strokeWidth={2.2} fill={`url(#pnl-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                        نمودار ترکیب دارایی‌ها                       */
/* ------------------------------------------------------------------ */

export interface AllocationItem {
  key: string;
  label: string;
  /** مقدار به ریال (رشتهٔ Decimal) */
  valueRial: string;
  /** سهم از کل پرتفوی (۰ تا ۱) */
  share: number;
  color: string;
}

export function AllocationDonut({ items, unit, height = 220 }: { items: AllocationItem[]; unit: CurrencyUnit; height?: number }) {
  const chartData = items
    .filter((i) => rialToChartNumber(i.valueRial, unit) > 0)
    .map((i) => ({ name: i.label, value: rialToChartNumber(i.valueRial, unit), color: i.color, share: i.share }));
  if (chartData.length === 0) return null;
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: 200, height: height }} dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={chartData}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="88%"
              paddingAngle={chartData.length > 1 ? 2 : 0}
              stroke="#faf8f3"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {chartData.map((c) => (
                <Cell key={c.name} fill={c.color} />
              ))}
            </Pie>
            <Tooltip
              content={({ active, payload }: any) => {
                if (!active || !payload?.length) return null;
                const p = payload[0].payload;
                return (
                  <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
                    <div className="font-semibold">{p.name}</div>
                    <div className="num mt-0.5">{formatDecimal(p.share * 100, { maxFractionDigits: 1 })}٪ از پرتفوی</div>
                  </div>
                );
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[10.5px] text-ink-400">ارزش کل</span>
          <span className="num text-[15px] font-bold text-ink-900">{formatDecimal(chartData.reduce((a, c) => a + c.value, 0), { maxFractionDigits: 0 })}</span>
          <span className="text-[10px] text-ink-400">{unit === 'IRT' ? 'تومان' : 'ریال'}</span>
        </div>
      </div>
      <ul className="grid w-full min-w-0 grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2">
        {chartData.map((c) => (
          <li key={c.name} className="flex min-w-0 items-center justify-between gap-2 text-[12.5px]">
            <span className="flex min-w-0 items-center gap-2">
              <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
              <span className="truncate text-ink-700">{c.name}</span>
            </span>
            <span className="num shrink-0 font-semibold text-ink-800">{formatDecimal(c.share * 100, { maxFractionDigits: 1 })}٪</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                      نمودار مقایسه (مبنای ۱۰۰)                     */
/* ------------------------------------------------------------------ */

export interface ComparisonSeries {
  key: string;
  label: string;
  color: string;
  strokeWidth?: number;
  dashed?: boolean;
  points: Array<{ date: string; value: number }>;
}

export function ComparisonChart({ series, height = 300 }: { series: ComparisonSeries[]; height?: number }) {
  const byDate = new Map<string, Record<string, number | string>>();
  for (const s of series) {
    for (const p of s.points) {
      let row = byDate.get(p.date);
      if (!row) {
        row = { date: p.date };
        byDate.set(p.date, row);
      }
      row[s.key] = p.value;
    }
  }
  const chartData = Array.from(byDate.values()).sort((a, b) => (String(a.date) < String(b.date) ? -1 : 1));
  if (chartData.length === 0) return null;
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 10, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            minTickGap={45}
            tickMargin={8}
          />
          <YAxis
            orientation="right"
            width={44}
            tickFormatter={(v) => toPersianDigits(formatDecimal(Number(v), { maxFractionDigits: 0 }))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            domain={['auto', 'auto']}
          />
          <ReferenceLine y={100} stroke="rgba(22,36,44,0.25)" strokeDasharray="4 4" />
          <Tooltip content={<IndexTooltip />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.label}
              stroke={s.color}
              strokeWidth={s.strokeWidth ?? 1.9}
              strokeDasharray={s.dashed ? '5 4' : undefined}
              dot={false}
              activeDot={{ r: 3.5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                 نمودار ورود و خروج وجه (میله‌ای)                    */
/* ------------------------------------------------------------------ */

function CashFlowTooltip({ active, payload, label, unit }: any) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0]?.payload as { inflow: number; outflow: number; net: number } | undefined;
  if (!p) return null;
  return (
    <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
      <div className="mb-1 text-[11px] text-ink-200">{tooltipDateLabel(String(label))}</div>
      <div className="flex items-center justify-between gap-5">
        <span className="flex items-center gap-1.5 text-ink-100">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: CHART_COLORS.gain }} />
          ورود وجه
        </span>
        <span className="num font-semibold">{tooltipAmount(p.inflow, unit as CurrencyUnit)}</span>
      </div>
      <div className="flex items-center justify-between gap-5">
        <span className="flex items-center gap-1.5 text-ink-100">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: CHART_COLORS.loss }} />
          خروج وجه
        </span>
        <span className="num font-semibold">{tooltipAmount(p.outflow, unit as CurrencyUnit)}</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-5 border-t border-white/10 pt-1">
        <span className="text-ink-200">خالص</span>
        <span className="num font-semibold">{tooltipAmount(p.net, unit as CurrencyUnit, true)}</span>
      </div>
    </div>
  );
}

export function CashFlowBarsChart({
  data,
  unit,
  height = 250,
}: {
  /** دادهٔ روزانه: ورود و خروج وجه به ریال (رشتهٔ Decimal، هر دو نامنفی) */
  data: Array<{ date: string; inflow: string; outflow: string }>;
  unit: CurrencyUnit;
  height?: number;
}) {
  const chartData = data.map((d) => {
    const inflow = rialToChartNumber(d.inflow, unit);
    const outflow = rialToChartNumber(d.outflow, unit);
    return { date: d.date, inflow, outflow: outflow > 0 ? -outflow : 0, net: inflow - outflow };
  });
  const hasNeg = chartData.some((d) => d.outflow < 0);
  const hasPos = chartData.some((d) => d.inflow > 0);
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }} barGap={2} barCategoryGap="24%">
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            minTickGap={35}
            tickMargin={8}
          />
          <YAxis
            orientation="right"
            width={56}
            tickFormatter={(v) => axisAmountTick(Number(v), unit)}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            domain={[hasNeg ? 'auto' : 0, hasPos ? 'auto' : 0]}
          />
          <ReferenceLine y={0} stroke="rgba(22,36,44,0.35)" />
          <Tooltip content={<CashFlowTooltip unit={unit} />} cursor={{ fill: 'rgba(22,36,44,0.05)' }} />
          <Bar dataKey="inflow" name="ورود وجه" fill={CHART_COLORS.gain} radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
          <Bar dataKey="outflow" name="خروج وجه" fill={CHART_COLORS.loss} radius={[0, 0, 4, 4]} maxBarSize={28} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                        نمودار مانده نقدی                           */
/* ------------------------------------------------------------------ */

export function CashBalanceChart({
  data,
  unit,
  height = 250,
}: {
  /** نقاط روزانه: تاریخ ISO و ماندهٔ نقد ریالی (رشتهٔ Decimal) */
  data: Array<{ date: string; value: string }>;
  unit: CurrencyUnit;
  height?: number;
}) {
  const gid = useId().replace(/:/g, '');
  const chartData = data.map((d) => ({ date: d.date, value: rialToChartNumber(d.value, unit) }));
  const hasNeg = chartData.some((d) => d.value < 0);
  const last = chartData.length > 0 ? chartData[chartData.length - 1].value : 0;
  const color = last < 0 || (hasNeg && last <= 0) ? CHART_COLORS.loss : CHART_COLORS.navy;
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id={`cb-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.26} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            minTickGap={45}
            tickMargin={8}
          />
          <YAxis
            orientation="right"
            width={56}
            tickFormatter={(v) => axisAmountTick(Number(v), unit)}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
            domain={hasNeg ? ['auto', 'auto'] : [0, 'auto']}
          />
          <ReferenceLine y={0} stroke="rgba(22,36,44,0.28)" strokeDasharray="4 4" />
          <Tooltip content={<MoneyTooltip unit={unit} />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          <Area type="monotone" dataKey="value" name="مانده نقدی" stroke={color} strokeWidth={2.2} fill={`url(#cb-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*                               Sparkline                            */
/* ------------------------------------------------------------------ */

export function Sparkline({ values, color, height = 44 }: { values: number[]; color: string; height?: number }) {
  const gid = useId().replace(/:/g, '');
  if (values.length < 2) return <div style={{ height }} />;
  const data = values.map((v, i) => ({ i, v }));
  return (
    <div style={{ width: '100%', height }} dir="ltr" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={`sp-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.8} fill={`url(#sp-${gid})`} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
