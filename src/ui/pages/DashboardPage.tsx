import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Briefcase, ChevronLeft, CircleDollarSign, HandCoins, Plus, ReceiptText, TrendingUp, Wallet } from 'lucide-react';
import { Dec, decToString } from '@/core/decimal';
import { formatJalaliLong, formatJalaliNumeric, formatMoney, formatPercent, formatPrice, formatQuantity, displayUnitLabel } from '@/core/formatting';
import { CASH_TYPE_LABELS, TX_TYPE_LABELS } from '@/core/constants';
import { sortTransactionsNewestFirst, type PortfolioModel } from '@/state/usePortfolioModel';
import { useHashRoute } from '@/state/useHashRoute';
import { PortfolioValueChart, PnlChart, Sparkline } from '../charts/charts';
import { CHART_COLORS } from '../charts/palette';
import { rialToChartNumber } from '../charts/chartUtils';
import { SymbolAvatar } from '../components/SymbolAvatar';
import { Badge, Button, Card, EmptyState, SectionHeader } from '../components/primitives';
import { signToneClass } from '../components/displayHelpers';
import { cn } from '../cn';
import { AddSymbolDialog } from '../dialogs/AddSymbolDialog';
import { TransactionDialog } from '../dialogs/TransactionDialog';
import { CashDialog } from '../dialogs/CashDialog';

type DialogState =
  | { kind: 'none' }
  | { kind: 'tx'; type: 'buy' | 'sell' }
  | { kind: 'cash' }
  | { kind: 'symbol' };

export function DashboardPage({ model }: { model: PortfolioModel }) {
  const { navigate } = useHashRoute();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const v = model.valuation;
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });

  const snapshots = model.snapshots;
  const lastSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const twrSinceInception = lastSnapshot?.twr ? Dec(lastSnapshot.twr) : null;
  const returnRatio = twrSinceInception ?? v.simpleReturnRatio;
  const returnIsTwr = twrSinceInception !== null;
  const pnlTone = signToneClass(decToString(v.totalPnL));
  const isEmptyPortfolio = model.transactions.length === 0 && model.cashTransactions.length === 0;

  const chartSnapshots = useMemo(() => (snapshots.length > 140 ? snapshots.slice(-140) : snapshots), [snapshots]);
  const valueSeries = useMemo(() => chartSnapshots.map((s) => ({ date: s.date, value: s.totalPortfolioValue })), [chartSnapshots]);
  const pnlSeries = useMemo(() => chartSnapshots.map((s) => ({ date: s.date, totalPnL: s.totalPnL, realizedPnL: s.realizedPnL })), [chartSnapshots]);
  const sparkValues = useMemo(() => chartSnapshots.map((s) => rialToChartNumber(s.totalPortfolioValue, unit)), [chartSnapshots, unit]);

  const recentTransactions = useMemo(() => sortTransactionsNewestFirst(model.transactions).slice(0, 5), [model.transactions]);
  const topPositions = v.positions.slice(0, 6);
  const hasPartialTvr = returnIsTwr === false && lastSnapshot && snapshots.some((s) => s.isPartial);

  return (
    <div className="space-y-5">
      {/* کارت اصلی ارزش پرتفوی */}
      <section className="ink-pattern relative overflow-hidden rounded-3xl p-5 text-paper shadow-lift sm:p-7">
        <div className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -left-8 -top-10 h-36 w-36 rounded-full border border-brass-400/25" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] font-medium text-brass-200/90">ارزش کل پرتفوی</span>
            <span className="text-[11.5px] text-paper/55">
              {model.marketStatus.lastMarketDate ? `آخرین روز معاملاتی: ${formatJalaliLong(model.marketStatus.lastMarketDate)}` : 'دادهٔ بازار هنوز دریافت نشده'}
            </span>
          </div>

          <div className="mt-1.5">
            <div className="num whitespace-nowrap text-[29px] font-extrabold leading-tight tracking-tight min-[380px]:text-[32px] sm:text-[42px]">
              {formatMoney(decToString(v.totalPortfolioValue), unit, { maxFractionDigits: 0 })}
              <span className="mr-1.5 text-[12.5px] font-medium tracking-normal text-paper/60 sm:text-[13px]">{unitLabel}</span>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <span
              className={cn(
                'num inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-bold',
                v.totalPnL.isNegative()
                  ? 'border-loss-bright/40 bg-loss/25 text-[#ffc4bd]'
                  : v.totalPnL.isPositive()
                    ? 'border-gain-bright/40 bg-gain/30 text-[#a8f0d8]'
                    : 'border-white/15 bg-white/10 text-paper/85',
              )}
            >
              {v.totalPnL.isNegative() ? <ArrowDownRight size={15} /> : <ArrowUpRight size={15} />}
              <span className="text-[11.5px] font-medium opacity-80">سود و زیان کل</span>
              {formatMoney(decToString(v.totalPnL), unit, { signed: true, withUnit: true })}
            </span>
            <span className="num rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[12.5px] font-semibold text-paper/90">
              {returnRatio !== null ? formatPercent(returnRatio, { signed: true }) : 'بازده: دادهٔ کافی نیست'}
              <span className="mr-1 text-[10.5px] font-normal text-paper/55">{returnIsTwr ? 'بازده TWR' : 'بازده ساده'}</span>
            </span>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-4">
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-2.5 sm:px-3">
              <div className="flex min-h-[1.9rem] items-start gap-1 text-[10.5px] leading-4 text-paper/55 sm:min-h-0 sm:items-center sm:gap-1.5 sm:text-[11px]">
                <Wallet size={13} className="mt-0.5 hidden shrink-0 text-brass-300 min-[380px]:block sm:mt-0" /> <span>موجودی نقد</span>
              </div>
              <div className={cn('num mt-1 whitespace-nowrap text-[12.5px] font-bold min-[380px]:text-[13.5px] sm:text-[16px]', v.cashBalance.isNegative() ? 'text-[#ffc4bd]' : 'text-paper')}>
                {formatMoney(decToString(v.cashBalance), unit)}
                <span className="mr-1 hidden text-[10px] font-normal text-paper/45 sm:inline">{unitLabel}</span>
              </div>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-2.5 sm:px-3">
              <div className="flex min-h-[1.9rem] items-start gap-1 text-[10.5px] leading-4 text-paper/55 sm:min-h-0 sm:items-center sm:gap-1.5 sm:text-[11px]">
                <Briefcase size={13} className="mt-0.5 hidden shrink-0 text-brass-300 min-[380px]:block sm:mt-0" /> <span>ارزش دارایی‌ها</span>
              </div>
              <div className="num mt-1 whitespace-nowrap text-[12.5px] font-bold text-paper min-[380px]:text-[13.5px] sm:text-[16px]">
                {formatMoney(decToString(v.totalAssetValue), unit)}
                <span className="mr-1 hidden text-[10px] font-normal text-paper/45 sm:inline">{unitLabel}</span>
              </div>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2 py-2.5 sm:px-3">
              <div className="flex min-h-[1.9rem] items-start gap-1 text-[10.5px] leading-4 text-paper/55 sm:min-h-0 sm:items-center sm:gap-1.5 sm:text-[11px]">
                <CircleDollarSign size={13} className="mt-0.5 hidden shrink-0 text-brass-300 min-[380px]:block sm:mt-0" /> <span>سرمایهٔ خالص ورودی</span>
              </div>
              <div className="num mt-1 whitespace-nowrap text-[12.5px] font-bold text-paper min-[380px]:text-[13.5px] sm:text-[16px]">
                {formatMoney(decToString(v.netInvested), unit)}
                <span className="mr-1 hidden text-[10px] font-normal text-paper/45 sm:inline">{unitLabel}</span>
              </div>
            </div>
          </div>

          {sparkValues.length > 1 ? (
            <div className="mt-4 -mb-2 opacity-90">
              <Sparkline values={sparkValues} color={CHART_COLORS.brassLight} height={46} />
            </div>
          ) : null}

          {v.unpricedAssetIds.length > 0 ? (
            <div className="mt-4 rounded-xl border border-brass-400/40 bg-brass-500/15 px-3 py-2 text-[11.5px] leading-5 text-brass-100">
              قیمت پایانی برای {v.unpricedAssetIds.map((id) => model.assetsById.get(id)?.symbol ?? id).join('، ')} ثبت نشده است؛ ارزش این دارایی‌ها در محاسبه لحاظ نشده. قیمت‌ها را به‌روزرسانی کنید یا دستی وارد نمایید.
            </div>
          ) : null}
          {v.stalePriceAssetIds.length > 0 ? (
            <div className="mt-2 rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-[11.5px] leading-5 text-paper/80">
              قیمت {v.stalePriceAssetIds.map((id) => model.assetsById.get(id)?.symbol ?? id).join('، ')} قدیمی‌تر از آخرین روز معاملاتی است و به‌عنوان قیمت به‌روز نمایش داده نمی‌شود.
            </div>
          ) : null}
        </div>
      </section>

      {hasPartialTvr ? (
        <div className="text-[11.5px] leading-5 text-ink-400">
          بازده TWR به‌دلیل نبود قیمت برای همهٔ دارایی‌ها در برخی روزها معتبر نیست؛ بازده ساده روی سرمایهٔ ورودی نمایش داده شده است.
        </div>
      ) : null}

      {/* اقدامات سریع: در موبایل دو ستونهٔ تمام‌عرض */}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button icon={<Plus size={16} />} onClick={() => setDialog({ kind: 'tx', type: 'buy' })}>
          ثبت خرید
        </Button>
        <Button variant="secondary" icon={<ArrowDownRight size={16} />} onClick={() => setDialog({ kind: 'tx', type: 'sell' })}>
          ثبت فروش
        </Button>
        <Button variant="secondary" icon={<Wallet size={16} />} onClick={() => setDialog({ kind: 'cash' })}>
          واریز / برداشت
        </Button>
        <Button variant="secondary" icon={<Briefcase size={16} />} onClick={() => setDialog({ kind: 'symbol' })}>
          افزودن نماد
        </Button>
      </div>

      {isEmptyPortfolio ? (
        <Card className="p-5 sm:p-6">
          <div className="mb-4">
            <h2 className="text-[16px] font-bold text-ink-900">شروع در سه گام</h2>
            <p className="mt-1 text-[12.5px] leading-6 text-ink-500">همهٔ اطلاعات فقط در همین مرورگر ذخیره می‌شود؛ بدون ثبت‌نام و بدون ارسال به سرور.</p>
          </div>
          <ol className="grid gap-3 sm:grid-cols-3">
            {[
              { n: '۱', title: 'موجودی نقد را مشخص کنید', desc: 'واریز وجه یا ثبت موجودی اولیه تا خریدها از همان حساب نقدی ثبت شوند.', icon: <Wallet size={18} />, action: () => setDialog({ kind: 'cash' }), cta: 'ثبت واریز وجه' },
              { n: '۲', title: 'نماد را اضافه و قیمت را دریافت کنید', desc: 'نماد سهام یا صندوق را از TSETMC جست‌وجو کنید تا قیمت پایانی و تاریخچه ذخیره شود.', icon: <Briefcase size={18} />, action: () => setDialog({ kind: 'symbol' }), cta: 'افزودن نماد' },
              { n: '۳', title: 'معاملات خود را ثبت کنید', desc: 'خرید و فروش‌ها را دستی وارد کنید؛ میانگین بهای تمام‌شده، سود و زیان و بازده خودکار محاسبه می‌شوند.', icon: <TrendingUp size={18} />, action: () => setDialog({ kind: 'tx', type: 'buy' }), cta: 'ثبت خرید' },
            ].map((s) => (
              <li key={s.n} className="flex flex-col rounded-2xl border border-paper-line bg-paper-soft/70 p-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-ink-900 text-[13px] font-bold text-brass-300">{s.n}</span>
                  <span className="text-ink-600">{s.icon}</span>
                </div>
                <h3 className="mt-3 text-[13.5px] font-bold text-ink-900">{s.title}</h3>
                <p className="mt-1 flex-1 text-[12px] leading-6 text-ink-500">{s.desc}</p>
                <Button variant="secondary" size="sm" className="mt-3 self-start" onClick={s.action}>
                  {s.cta}
                </Button>
              </li>
            ))}
          </ol>
        </Card>
      ) : null}

      {/* نمودارها */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <SectionHeader title="نمودار ارزش پرتفوی" subtitle="ارزش کل پرتفوی (دارایی‌ها + نقد) در پایان روزهای معاملاتی" />
          {valueSeries.length >= 2 ? (
            <PortfolioValueChart data={valueSeries} unit={unit} height={230} />
          ) : (
            <EmptyState icon={<TrendingUp size={20} />} title="هنوز تاریخچهٔ کافی وجود ندارد" description="با ثبت معاملات و دریافت قیمت‌های روزانه از TSETMC، Snapshot روزانه ساخته می‌شود و نمودار این‌جا نمایش داده می‌شود." />
          )}
        </Card>
        <Card className="p-4 sm:p-5">
          <SectionHeader title="نمودار سود و زیان" subtitle="سود و زیان کل (تحقق‌یافته + تحقق‌نیافته + سود نقدی دریافتی)" />
          {pnlSeries.length >= 2 ? (
            <PnlChart data={pnlSeries} unit={unit} height={230} showRealized />
          ) : (
            <EmptyState icon={<HandCoins size={20} />} title="هنوز تاریخچهٔ کافی وجود ندارد" description="پس از ثبت معاملات و ساخت تاریخچهٔ روزانه، روند سود و زیان این‌جا نمایش داده می‌شود." />
          )}
        </Card>
      </div>

      {/* فهرست دارایی‌ها و آخرین معاملات */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <SectionHeader
            title="دارایی‌های پرتفوی"
            subtitle={v.positions.length > 0 ? `${formatQuantity(String(v.positions.length))} نماد فعال` : undefined}
            action={
              <button type="button" onClick={() => navigate('portfolio')} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brass-700 hover:text-brass-900">
                همهٔ دارایی‌ها <ChevronLeft size={14} />
              </button>
            }
          />
          {topPositions.length === 0 ? (
            <EmptyState icon={<Briefcase size={20} />} title="دارایی فعالی ندارید" description="پس از افزودن نماد و ثبت خرید، دارایی‌های شما این‌جا فهرست می‌شوند." />
          ) : (
            <ul className="divide-y divide-paper-line/70">
              {topPositions.map((p) => (
                <li key={p.assetId}>
                  <button type="button" onClick={() => navigate('portfolio', { asset: p.assetId })} className="flex w-full items-center gap-3 rounded-xl px-1 py-2.5 text-right transition-colors hover:bg-ink-900/[0.03]">
                    <SymbolAvatar symbol={p.symbol} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 font-bold text-ink-900">{p.symbol}</div>
                      <div className="num text-[11.5px] text-ink-500">
                        {formatQuantity(decToString(p.quantity))} واحد × {p.isPriced ? formatPrice(decToString(p.price!), unit) : 'بدون قیمت'}
                      </div>
                    </div>
                    <div className="text-left">
                      <div className="num text-[13.5px] font-bold text-ink-900">{formatMoney(decToString(p.marketValue), unit)}</div>
                      <div className={cn('num text-[11.5px] font-semibold', !p.isPriced ? 'text-ink-400' : signToneClass(decToString(p.unrealizedPnL)))}>
                        {p.isPriced ? `${formatMoney(decToString(p.unrealizedPnL), unit, { signed: true })} (${formatPercent(p.unrealizedPnLPercent, { signed: true })})` : 'در انتظار قیمت'}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4 sm:p-5">
          <SectionHeader
            title="آخرین معاملات"
            subtitle="خرید و فروش‌های ثبت‌شده"
            action={
              <button type="button" onClick={() => navigate('transactions')} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brass-700 hover:text-brass-900">
                همهٔ معاملات <ChevronLeft size={14} />
              </button>
            }
          />
          {recentTransactions.length === 0 ? (
            <EmptyState icon={<ReceiptText size={20} />} title="معامله‌ای ثبت نشده" description="خرید و فروش‌های خود را دستی ثبت کنید تا این‌جا نمایش داده شوند." />
          ) : (
            <ul className="divide-y divide-paper-line/70">
              {recentTransactions.map((t) => {
                const asset = model.assetsById.get(t.assetId);
                const isBuy = t.transactionType === 'buy';
                return (
                  <li key={t.id} className="flex items-center gap-3 py-2.5">
                    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', isBuy ? 'bg-gain-soft text-gain-strong' : 'bg-loss-soft text-loss-strong')}>
                      {isBuy ? <ArrowUpRight size={17} /> : <ArrowDownRight size={17} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-ink-900">{asset?.symbol ?? '—'}</span>
                        <Badge tone={isBuy ? 'gain' : 'loss'}>{TX_TYPE_LABELS[t.transactionType]}</Badge>
                      </div>
                      <div className="num text-[11.5px] text-ink-500">
                        {formatQuantity(t.quantity)} واحد × {formatPrice(t.price, unit)}
                      </div>
                    </div>
                    <div className="text-left">
                      <div className="num text-[13px] font-semibold text-ink-800">
                        {formatMoney(Dec(t.quantity).times(t.price).plus(t.commission).toString(), unit)}
                      </div>
                      <div className="num text-[11px] text-ink-400">{formatJalaliNumeric(t.transactionDate)}</div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {model.cashTransactions.some((c) => c.transactionType === 'dividend') ? (
        <p className="text-center text-[11.5px] text-ink-400">
          آخرین گردش‌های نقدی از جمله «{CASH_TYPE_LABELS.dividend}» در بخش{' '}
          <button type="button" className="font-medium text-brass-700 underline-offset-2 hover:underline" onClick={() => navigate('cash')}>
            نقدینگی
          </button>{' '}
          قابل مشاهده است.
        </p>
      ) : null}

      <AddSymbolDialog open={dialog.kind === 'symbol'} onClose={() => setDialog({ kind: 'none' })} mode="portfolio" assets={model.assets} />
      <TransactionDialog open={dialog.kind === 'tx'} onClose={() => setDialog({ kind: 'none' })} model={model} defaultType={dialog.kind === 'tx' ? dialog.type : 'buy'} />
      <CashDialog open={dialog.kind === 'cash'} onClose={() => setDialog({ kind: 'none' })} model={model} defaultType="deposit" />
    </div>
  );
}
