import { useId, useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDecimal, toPersianDigits } from '@/core/formatting';
import type { CurrencyUnit } from '@/core/types';
import { axisDateTick, buildAmountAxis, niceLinearAxis, rialToChartNumber, tooltipAmount, tooltipDateLabel } from './chartUtils';
import { CHART_COLORS } from './palette';
import { useIsNarrow } from '../hooks/useMediaQuery';

/** حداقل/حداکثر یک سری عددی (با نادیده گرفتن مقادیر نامعتبر) */
function extent(values: Array<number | null | undefined>): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
  return { min, max };
}

const AXIS_FONT = { fontSize: 10.5, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' };
const AXIS_FONT_X = { fontSize: 10, fill: CHART_COLORS.axis, fontFamily: 'Vazirmatn Variable' };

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
  const narrow = useIsNarrow();
  const chartData = useMemo(() => data.map((d) => ({ date: d.date, value: rialToChartNumber(d.value, unit) })), [data, unit]);
  const axis = useMemo(() => {
    const ext = extent(chartData.map((d) => d.value));
    return buildAmountAxis(ext.min, ext.max, narrow ? 4 : 5);
  }, [chartData, narrow]);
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
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 56 : 45}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={62}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={(v) => axis.format(Number(v))}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <Tooltip content={<MoneyTooltip unit={unit} />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          <Area type="monotone" dataKey="value" name="ارزش پرتفوی" stroke={CHART_COLORS.gain} strokeWidth={2.2} fill={`url(#pv-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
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
  const narrow = useIsNarrow();
  const chartData = useMemo(
    () =>
      data.map((d) => ({
        date: d.date,
        totalPnL: rialToChartNumber(d.totalPnL, unit),
        realizedPnL: d.realizedPnL !== undefined ? rialToChartNumber(d.realizedPnL, unit) : undefined,
      })),
    [data, unit],
  );
  const last = chartData.length > 0 ? chartData[chartData.length - 1].totalPnL : 0;
  const color = last >= 0 ? CHART_COLORS.gain : CHART_COLORS.loss;
  const axis = useMemo(() => {
    const vals: Array<number | undefined> = [0];
    for (const d of chartData) {
      vals.push(d.totalPnL);
      if (d.realizedPnL !== undefined) vals.push(d.realizedPnL);
    }
    const ext = extent(vals);
    return buildAmountAxis(ext.min, ext.max, narrow ? 4 : 5);
  }, [chartData, narrow]);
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
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 56 : 45}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={62}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={(v) => axis.format(Number(v))}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <ReferenceLine y={0} stroke="rgba(22,36,44,0.28)" strokeDasharray="4 4" />
          <Tooltip content={<MoneyTooltip unit={unit} signed />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          {showRealized ? (
            <Area type="monotone" dataKey="realizedPnL" name="سود تحقق‌یافته" stroke={CHART_COLORS.brass} strokeWidth={1.6} fill="none" dot={false} strokeDasharray="4 3" isAnimationActive={false} />
          ) : null}
          <Area type="monotone" dataKey="totalPnL" name="سود و زیان کل" stroke={color} strokeWidth={2.2} fill={`url(#pnl-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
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
  const narrow = useIsNarrow();
  const byDate = new Map<string, Record<string, number | string>>();
  const allValues: number[] = [];
  for (const s of series) {
    for (const p of s.points) {
      let row = byDate.get(p.date);
      if (!row) {
        row = { date: p.date };
        byDate.set(p.date, row);
      }
      row[s.key] = p.value;
      allValues.push(p.value);
    }
  }
  const chartData = Array.from(byDate.values()).sort((a, b) => (String(a.date) < String(b.date) ? -1 : 1));
  if (chartData.length === 0) return null;
  const ext = extent(allValues);
  const axis = niceLinearAxis(Math.min(ext.min, 100), Math.max(ext.max, 100), narrow ? 4 : 5);
  const formatTick = (v: number) => toPersianDigits(formatDecimal(Number(v), { maxFractionDigits: axis.decimals }));
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData} margin={{ top: 10, right: 4, left: 4, bottom: 0 }}>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 56 : 45}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={narrow ? 34 : 44}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={formatTick}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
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
  const narrow = useIsNarrow();
  const chartData = useMemo(
    () =>
      data.map((d) => {
        const inflow = rialToChartNumber(d.inflow, unit);
        const outflow = rialToChartNumber(d.outflow, unit);
        return { date: d.date, inflow, outflow: outflow > 0 ? -outflow : 0, net: inflow - outflow };
      }),
    [data, unit],
  );
  const hasNeg = chartData.some((d) => d.outflow < 0);
  const hasPos = chartData.some((d) => d.inflow > 0);
  const axis = useMemo(() => {
    const vals = chartData.flatMap((d) => [d.inflow, d.outflow]);
    const ext = extent(vals);
    return buildAmountAxis(hasNeg ? ext.min : 0, hasPos ? Math.max(ext.max, 0) : 0, narrow ? 4 : 5);
  }, [chartData, hasNeg, hasPos, narrow]);
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }} barGap={2} barCategoryGap="24%">
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 46 : 35}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={62}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={(v) => axis.format(Number(v))}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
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
  const narrow = useIsNarrow();
  const chartData = useMemo(() => data.map((d) => ({ date: d.date, value: rialToChartNumber(d.value, unit) })), [data, unit]);
  const hasNeg = chartData.some((d) => d.value < 0);
  const last = chartData.length > 0 ? chartData[chartData.length - 1].value : 0;
  const color = last < 0 || (hasNeg && last <= 0) ? CHART_COLORS.loss : CHART_COLORS.navy;
  const axis = useMemo(() => {
    const ext = extent(chartData.map((d) => d.value));
    return buildAmountAxis(hasNeg ? ext.min : Math.min(0, ext.min), ext.max, narrow ? 4 : 5);
  }, [chartData, hasNeg, narrow]);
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
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 56 : 45}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={62}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={(v) => axis.format(Number(v))}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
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
/*                      نمودار افت سرمایه (Drawdown)                  */
/* ------------------------------------------------------------------ */

function PercentTooltip({ active, payload, label, name, dateLabel = true }: any) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
      {dateLabel ? <div className="mb-1 text-[11px] text-ink-200">{tooltipDateLabel(String(label))}</div> : null}
      {payload
        .filter((p: any) => p.value !== null && p.value !== undefined && !Number.isNaN(p.value))
        .map((p: any) => (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-5">
            <span className="flex items-center gap-1.5 text-ink-100">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color || p.fill || p.stroke }} />
              {p.name ?? name}
            </span>
            <span className="num font-semibold">{Number(p.value) > 0 ? '+' : Number(p.value) < 0 ? '−' : ''}{formatDecimal(Math.abs(Number(p.value)), { maxFractionDigits: 2 })}٪</span>
          </div>
        ))}
    </div>
  );
}

export function DrawdownChart({
  data,
  height = 230,
}: {
  /** نقاط روزانه: تاریخ ISO و افت از سقف به‌صورت کسر (۰ یا منفی، مثلاً −۰٫۱۲) */
  data: Array<{ date: string; drawdown: number }>;
  height?: number;
}) {
  const gid = useId().replace(/:/g, '');
  const narrow = useIsNarrow();
  const chartData = useMemo(() => data.map((d) => ({ date: d.date, drawdown: d.drawdown * 100 })), [data]);
  const min = chartData.reduce((m, d) => Math.min(m, d.drawdown), 0);
  const axis = useMemo(() => niceLinearAxis(min < 0 ? min * 1.15 : -1, 0, narrow ? 4 : 5), [min, narrow]);
  const formatTick = (v: number) => `${toPersianDigits(formatDecimal(Number(v), { maxFractionDigits: axis.decimals }))}٪`;
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id={`dd-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CHART_COLORS.loss} stopOpacity={0.04} />
              <stop offset="100%" stopColor={CHART_COLORS.loss} stopOpacity={0.34} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => axisDateTick(String(v))}
            tick={AXIS_FONT_X}
            axisLine={false}
            tickLine={false}
            minTickGap={narrow ? 56 : 45}
            tickMargin={8}
            interval="preserveStartEnd"
          />
          <YAxis
            orientation="right"
            width={54}
            ticks={axis.ticks}
            domain={axis.domain}
            tickFormatter={formatTick}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <ReferenceLine y={0} stroke="rgba(22,36,44,0.28)" strokeDasharray="4 4" />
          <Tooltip content={<PercentTooltip name="افت از سقف" />} cursor={{ stroke: 'rgba(22,36,44,0.18)', strokeDasharray: '3 3' }} />
          <Area type="monotone" dataKey="drawdown" name="افت از سقف" stroke={CHART_COLORS.loss} strokeWidth={2} fill={`url(#dd-${gid})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*          نمودار بازده مازاد هر خرید نسبت به شاخص (میله‌ای)         */
/* ------------------------------------------------------------------ */

export interface ExcessReturnBar {
  key: string;
  symbol: string;
  /** تاریخ خرید ISO */
  date: string;
  /** بازده لات (کسر) */
  lotReturn: number;
  /** بازده شاخص مرجع در همان بازه (کسر) */
  benchReturn: number;
  /** بازده مازاد = بازده لات − بازده شاخص (کسر) */
  excess: number;
}

function ExcessTooltip({ active, payload }: any) {
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0]?.payload as (ExcessReturnBar & { label: string }) | undefined;
  if (!p) return null;
  const fmt = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${formatDecimal(Math.abs(v) * 100, { maxFractionDigits: 1 })}٪`;
  return (
    <div dir="rtl" className="rounded-xl border border-white/10 bg-ink-950/95 px-3 py-2 text-[12px] text-paper shadow-pop">
      <div className="mb-1 text-[11px] text-ink-200">
        {p.symbol} · خرید {tooltipDateLabel(p.date)}
      </div>
      <div className="flex items-center justify-between gap-5">
        <span className="text-ink-100">بازده این خرید</span>
        <span className="num font-semibold">{fmt(p.lotReturn)}</span>
      </div>
      <div className="flex items-center justify-between gap-5">
        <span className="text-ink-100">بازده شاخص مرجع</span>
        <span className="num font-semibold">{fmt(p.benchReturn)}</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-5 border-t border-white/10 pt-1">
        <span className="text-ink-200">بازده مازاد</span>
        <span className="num font-semibold">{fmt(p.excess)}</span>
      </div>
    </div>
  );
}

export function ExcessReturnBarsChart({ data }: { data: ExcessReturnBar[] }) {
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const narrow = useIsNarrow();
  if (data.length === 0) return null;
  const chartData = data.map((d) => ({
    ...d,
    label: `${d.symbol} · ${axisDateTick(d.date)}`,
    excessPct: d.excess * 100,
  }));
  const height = Math.max(170, chartData.length * 36 + 28);
  const hasPos = chartData.some((d) => d.excessPct > 0);
  const hasNeg = chartData.some((d) => d.excessPct < 0);
  const ext = extent(chartData.map((d) => d.excessPct));
  const axis = niceLinearAxis(hasNeg ? Math.min(ext.min, 0) : 0, hasPos ? Math.max(ext.max, 0) : 0, narrow ? 4 : 5);
  const formatTick = (v: number) => `${toPersianDigits(formatDecimal(Number(v), { maxFractionDigits: axis.decimals }))}٪`;
  return (
    <div style={{ width: '100%', height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} layout="vertical" margin={{ top: 4, right: 8, left: 4, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke={CHART_COLORS.grid} horizontal={false} />
          <XAxis
            type="number"
            ticks={axis.ticks}
            domain={axis.domain}
            interval={0}
            tickFormatter={formatTick}
            tick={AXIS_FONT}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            type="category"
            dataKey="label"
            reversed
            width={narrow ? 104 : 140}
            tick={{ fontSize: 10.5, fill: CHART_COLORS.inkSoft, fontFamily: 'Vazirmatn Variable' }}
            axisLine={false}
            tickLine={false}
          />
          <ReferenceLine x={0} stroke="rgba(22,36,44,0.35)" />
          <Tooltip content={<ExcessTooltip />} cursor={{ fill: 'rgba(22,36,44,0.05)' }} />
          <Bar
            dataKey="excessPct"
            name="بازده مازاد"
            maxBarSize={18}
            radius={[0, 3, 3, 0]}
            isAnimationActive={false}
            onClick={(entry: any) => setHoverKey(entry?.key ?? null)}
            onMouseEnter={(entry: any) => setHoverKey(entry?.key ?? null)}
            onMouseLeave={() => setHoverKey(null)}
          >
            {chartData.map((d) => {
              const base = d.excessPct >= 0 ? CHART_COLORS.gain : CHART_COLORS.loss;
              return <Cell key={d.key} fill={base} fillOpacity={hoverKey === null || hoverKey === d.key ? 1 : 0.35} />;
            })}
          </Bar>
        </BarChart>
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
