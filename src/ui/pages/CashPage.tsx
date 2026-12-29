import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, BarChart3, Coins, HandCoins, LineChart, Pencil, Plus, Receipt, Scale, Trash2, Wallet } from 'lucide-react';
import { Dec, decToString } from '@/core/decimal';
import { buildCashFlowSeries, buildCashLedger } from '@/core/financial/ledger';
import { externalFlowSummary } from '@/core/financial/performance';
import { CASH_TYPE_LABELS } from '@/core/constants';
import { formatJalaliLong, formatMoney, formatQuantity, displayUnitLabel, toPersianDigits } from '@/core/formatting';
import { deleteManualCash } from '@/db/repositories';
import { useToast } from '@/state/toast';
import { sortCashEntriesDesc, type PortfolioModel } from '@/state/usePortfolioModel';
import type { CashTransaction, CashTransactionType, ManualCashType } from '@/core/types';
import { CashBalanceChart, CashFlowBarsChart } from '../charts/charts';
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Select, SectionHeader } from '../components/primitives';
import { cn } from '../cn';
import { CashDialog } from '../dialogs/CashDialog';

const TYPE_ICON: Record<CashTransactionType, typeof Wallet> = {
  deposit: ArrowDownLeft,
  withdrawal: ArrowUpRight,
  dividend: HandCoins,
  initial_balance: Scale,
  buy: Receipt,
  sell: Banknote,
  capital_increase_payment: Coins,
};

const MANUAL_SET: ManualCashType[] = ['deposit', 'withdrawal', 'dividend', 'initial_balance'];

function isDerived(c: CashTransaction): boolean {
  return !!(c.relatedTransactionId || c.relatedCorporateActionId);
}

export function CashPage({ model }: { model: PortfolioModel }) {
  const toast = useToast();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const [dialog, setDialog] = useState<{ open: boolean; edit?: CashTransaction | null; type?: ManualCashType }>({ open: false });
  const [deleting, setDeleting] = useState<CashTransaction | null>(null);
  const [deleteErr, setDeleteErr] = useState<string[]>([]);
  const [typeFilter, setTypeFilter] = useState<'all' | CashTransactionType>('all');

  const entries = useMemo(() => sortCashEntriesDesc(model.cashTransactions), [model.cashTransactions]);
  const filtered = useMemo(() => (typeFilter === 'all' ? entries : entries.filter((c) => c.transactionType === typeFilter)), [entries, typeFilter]);
  const flows = useMemo(() => externalFlowSummary(model.dataset), [model.dataset]);

  const txById = useMemo(() => new Map(model.transactions.map((t) => [t.id, t])), [model.transactions]);
  const caById = useMemo(() => new Map(model.corporateActions.map((c) => [c.id, c])), [model.corporateActions]);

  const cash = model.valuation.cashBalance;

  // دفتر نقدی با ماندهٔ تجمعی: ماندهٔ نقد پس از هر گردش (به همان ترتیب اعمال در موتور مالی)
  const cashLedger = useMemo(() => buildCashLedger(model.dataset), [model.dataset]);
  const balanceById = useMemo(() => new Map(cashLedger.map((r) => [r.id, r.balanceAfter])), [cashLedger]);

  // سری نمودار ورود/خروج وجه: بدون خرید و فروش دارایی، تجمیع روزانه
  const flowSeries = useMemo(
    () => buildCashFlowSeries(cashLedger).map((d) => ({ date: d.date, inflow: decToString(d.inflow), outflow: decToString(d.outflow) })),
    [cashLedger],
  );

  // سری نمودار مانده نقدی: از Snapshotهای روزانهٔ ذخیره‌شده؛ اگر تاریخچهٔ روزانه هنوز ساخته نشده، از خود دفتر نقدی
  const balanceSeries = useMemo(() => {
    if (model.snapshots.length >= 2) {
      return model.snapshots.map((s) => ({ date: s.date, value: s.cashBalance }));
    }
    const lastByDate = new Map<string, string>();
    for (const r of cashLedger) lastByDate.set(r.date, decToString(r.balanceAfter));
    return Array.from(lastByDate.entries())
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([date, value]) => ({ date, value }));
  }, [model.snapshots, cashLedger]);

  const handleDelete = async () => {
    if (!deleting) return;
    const res = await deleteManualCash(deleting.id);
    if (!res.ok) {
      setDeleteErr(res.errors);
      toast.error(res.errors[0] ?? 'حذف گردش نقدی ناموفق بود.');
      return;
    }
    toast.success('گردش نقدی حذف شد و موجودی نقد و تاریخچه بازمحاسبه شد.');
    setDeleting(null);
    setDeleteErr([]);
  };

  const openDialog = (type: ManualCashType) => setDialog({ open: true, type });

  return (
    <div className="space-y-5">
      {/* کارت موجودی نقد */}
      <section className="ink-pattern relative overflow-hidden rounded-3xl p-4 text-paper shadow-lift sm:p-6">
        <div className="pointer-events-none absolute -left-14 -top-16 h-48 w-48 rounded-full border border-white/10" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] text-brass-200/90 sm:text-[12.5px]">موجودی نقد پرتفوی</div>
              <div className={cn('num mt-1 whitespace-nowrap text-[28px] font-extrabold leading-tight min-[380px]:text-[30px] sm:text-[36px]', cash.isNegative() ? 'text-[#ffc4bd]' : 'text-paper')}>
                {formatMoney(decToString(cash), unit, { maxFractionDigits: 0 })}
                <span className="mr-2 text-[12.5px] font-normal text-paper/60 sm:text-[13px]">{unitLabel}</span>
              </div>
            </div>
            <div className="flex w-full gap-2 min-[420px]:w-auto">
              <Button variant="brass" icon={<Plus size={16} />} onClick={() => openDialog('deposit')} className="flex-1 min-[420px]:flex-none">
                واریز وجه
              </Button>
              <Button variant="dark" icon={<ArrowUpRight size={16} />} onClick={() => openDialog('withdrawal')} className="flex-1 border-white/20 min-[420px]:flex-none">
                برداشت وجه
              </Button>
            </div>
          </div>

          {cash.isNegative() ? (
            <div className="mt-3 rounded-xl border border-loss-bright/40 bg-loss/25 px-3 py-2 text-[12px] leading-6 text-[#ffd5d0]">
              موجودی نقد منفی است؛ یعنی خریدهایی بیش از وجه واریزی ثبت شده‌اند. برای رفع این وضعیت، واریز وجه یا بررسی معاملات را انجام دهید.
            </div>
          ) : null}

          <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-2.5 sm:grid-cols-4">
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2.5 py-2.5 sm:px-3">
              <div className="text-[10.5px] leading-4 text-paper/55 sm:text-[11px]">مجموع واریزها و موجودی اولیهٔ مثبت</div>
              <div className="num mt-1 text-[13px] font-bold text-paper min-[380px]:text-[14px]">{formatMoney(decToString(flows.deposits), unit, { withUnit: true })}</div>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2.5 py-2.5 sm:px-3">
              <div className="text-[10.5px] leading-4 text-paper/55 sm:text-[11px]">مجموع برداشت‌ها</div>
              <div className="num mt-1 text-[13px] font-bold text-paper min-[380px]:text-[14px]">{formatMoney(decToString(flows.withdrawals), unit, { withUnit: true })}</div>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2.5 py-2.5 sm:px-3">
              <div className="text-[10.5px] leading-4 text-paper/55 sm:text-[11px]">سرمایهٔ خالص ورودی</div>
              <div className="num mt-1 text-[13px] font-bold text-paper min-[380px]:text-[14px]">{formatMoney(decToString(flows.net), unit, { withUnit: true })}</div>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.05] px-2.5 py-2.5 sm:px-3">
              <div className="text-[10.5px] leading-4 text-paper/55 sm:text-[11px]">سودهای نقدی دریافت‌شده</div>
              <div className="num mt-1 text-[13px] font-bold text-paper min-[380px]:text-[14px]">{formatMoney(decToString(model.state.dividendsReceived), unit, { withUnit: true })}</div>
            </div>
          </div>
        </div>
      </section>

      {/* اقدامات: در موبایل دو ستونه (واریز و برداشت درون کارت بالا هستند) */}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button variant="secondary" icon={<HandCoins size={16} />} onClick={() => openDialog('dividend')} className="min-w-0">
          دریافت سود نقدی
        </Button>
        <Button variant="secondary" icon={<Scale size={16} />} onClick={() => openDialog('initial_balance')} className="min-w-0">
          اصلاح موجودی اولیه
        </Button>
      </div>

      <p className="text-[11.5px] leading-6 text-ink-400">
        موجودی نقد یک عدد مستقل قابل ویرایش نیست و همیشه از مجموع گردش‌های دفتر نقدی (واریز، برداشت، موجودی اولیه، سود نقدی، خرید و فروش دارایی و پرداخت افزایش سرمایه) محاسبه می‌شود. گردش‌های خودکارِ خرید و فروش فقط از طریق همان معامله قابل ویرایش یا حذف‌اند.
      </p>

      {/* نمودارهای نقدینگی */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <SectionHeader
            title="نمودار ورود و خروج وجه"
            subtitle="واریز، برداشت، موجودی اولیه، سود نقدی و پرداخت افزایش سرمایه — بدون احتساب خرید و فروش دارایی"
            action={
              <div className="flex items-center gap-3 text-[11px] text-ink-500">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-gain" />
                  ورود
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-2 rounded-full bg-loss" />
                  خروج
                </span>
              </div>
            }
          />
          {flowSeries.length > 0 ? (
            <CashFlowBarsChart data={flowSeries} unit={unit} height={240} />
          ) : (
            <EmptyState
              icon={<BarChart3 size={20} />}
              title="هنوز ورود یا خروج وجهی ثبت نشده است"
              description="با ثبت واریز، برداشت، سود نقدی یا پرداخت افزایش سرمایه، این نمودار ورود و خروج وجه را (بدون خرید و فروش دارایی) نمایش می‌دهد."
            />
          )}
        </Card>
        <Card className="p-4 sm:p-5">
          <SectionHeader title="نمودار مانده نقدی" subtitle="موجودی نقد در پایان هر روز معاملاتی، با احتساب اثر خرید، فروش و همهٔ گردش‌های نقدی" />
          {balanceSeries.length >= 2 ? (
            <CashBalanceChart data={balanceSeries} unit={unit} height={240} />
          ) : (
            <EmptyState
              icon={<LineChart size={20} />}
              title="برای نمایش نمودار مانده نقدی به دادهٔ بیشتری نیاز است"
              description="پس از ثبت گردش‌های نقدی در چند تاریخ (و دریافت قیمت‌ها از TSETMC)، روند موجودی نقد در این‌جا نمایش داده می‌شود."
            />
          )}
        </Card>
      </div>

      {/* دفتر گردش نقدی */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          title="دفتر گردش نقدی"
          subtitle={`${formatQuantity(String(model.cashTransactions.length))} گردش ثبت‌شده · ماندهٔ نقد پس از هر گردش زیر آن نمایش داده می‌شود`}
          action={
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | CashTransactionType)} wrapperClassName="w-[170px]" aria-label="فیلتر نوع گردش نقدی">
              <option value="all">همهٔ انواع</option>
              {(Object.keys(CASH_TYPE_LABELS) as CashTransactionType[]).map((t) => (
                <option key={t} value={t}>
                  {CASH_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
          }
        />

        {filtered.length === 0 ? (
          <EmptyState
            icon={<Wallet size={22} />}
            title={model.cashTransactions.length === 0 ? 'هنوز گردش نقدی ثبت نشده است' : 'گردش نقدی با این فیلتر یافت نشد'}
            description={
              model.cashTransactions.length === 0
                ? 'با ثبت واریز وجه، موجودی اولیه یا خرید دارایی، دفتر گردش نقدی ساخته می‌شود.'
                : 'فیلتر نوع گردش را تغییر دهید.'
            }
            action={
              model.cashTransactions.length === 0 ? (
                <Button icon={<Plus size={16} />} onClick={() => openDialog('deposit')}>
                  واریز وجه
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-paper-line/70">
            {filtered.map((c) => {
              const Icon = TYPE_ICON[c.transactionType];
              const amount = Dec(c.amount);
              const positive = amount.greaterThan(0);
              const derived = isDerived(c);
              const parentTx = c.relatedTransactionId ? txById.get(c.relatedTransactionId) : undefined;
              const parentCa = c.relatedCorporateActionId ? caById.get(c.relatedCorporateActionId) : undefined;
              const parentSymbol = parentTx ? model.assetsById.get(parentTx.assetId)?.symbol : parentCa ? model.assetsById.get(parentCa.assetId)?.symbol : undefined;
              const canEdit = !derived && (MANUAL_SET as string[]).includes(c.transactionType);
              const balanceAfter = balanceById.get(c.id) ?? null;
              return (
                <li key={c.id} className="py-3">
                  <div className="flex items-start gap-3">
                    <span
                      className={cn(
                        'mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                        positive ? 'bg-gain-soft text-gain-strong' : 'bg-loss-soft text-loss-strong',
                        c.transactionType === 'initial_balance' && 'bg-brass-100 text-brass-800',
                      )}
                    >
                      <Icon size={17} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-bold text-ink-900">{CASH_TYPE_LABELS[c.transactionType]}</span>
                        {derived ? (
                          <Badge tone="outline">
                            خودکار{parentSymbol ? ` · ${parentSymbol}` : ''}
                          </Badge>
                        ) : null}
                      </div>
                      {c.description ? <div className="mt-0.25 text-[12px] text-ink-500">{toPersianDigits(c.description)}</div> : null}
                      <div className="num mt-0.5 text-[11px] text-ink-400">{formatJalaliLong(c.date, { withWeekday: true })}</div>
                    </div>
                    <div className="shrink-0 text-left">
                      <div className={cn('num text-[13.5px] font-extrabold', positive ? 'text-gain' : 'text-loss')}>
                        {formatMoney(decToString(amount), unit, { signed: true, maxFractionDigits: unit === 'IRT' ? 1 : 0 })}
                      </div>
                      <div className="text-[10.5px] text-ink-400">{positive ? 'ورود وجه' : 'خروج وجه'} · {unitLabel}</div>
                    </div>
                    {canEdit ? (
                      <div className="flex shrink-0 items-center">
                        <IconButton
                          label="ویرایش گردش نقدی"
                          className="h-10 w-10 sm:h-8 sm:w-8"
                          onClick={() => {
                            setDeleteErr([]);
                            setDialog({ open: true, edit: c });
                          }}
                        >
                          <Pencil size={14} />
                        </IconButton>
                        <IconButton
                          label="حذف گردش نقدی"
                          tone="danger"
                          className="h-10 w-10 sm:h-8 sm:w-8"
                          onClick={() => {
                            setDeleteErr([]);
                            setDeleting(c);
                          }}
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </div>
                    ) : null}
                  </div>
                  <div className="mr-[3.3rem] mt-1.5 flex items-center gap-1.5 text-[11px] leading-5 text-ink-400">
                    <span className="inline-block h-1 w-1 shrink-0 rounded-full bg-ink-300" />
                    <span>ماندهٔ نقد پس از این گردش:</span>
                    {balanceAfter !== null ? (
                      <span className={cn('num font-semibold', balanceAfter.isNegative() ? 'text-loss' : 'text-ink-700')}>{formatMoney(decToString(balanceAfter), unit, { withUnit: true })}</span>
                    ) : (
                      <span className="num font-semibold text-ink-500">—</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <p className="text-center text-[11px] text-ink-400">
        مبالغ به‌صورت علامت‌دار نمایش داده می‌شوند: ورود وجه با رنگ سبز و خروج وجه با رنگ قرمز · همهٔ مبالغ در دیتابیس به ریال ذخیره می‌شوند و نمایش به {unitLabel} است · {toPersianDigits(unit === 'IRT' ? '۱ تومان = ۱۰ ریال' : 'واحد نمایش: ریال')}
      </p>

      <CashDialog open={dialog.open} onClose={() => setDialog({ open: false })} model={model} editEntry={dialog.edit ?? null} defaultType={dialog.type} />

      <ConfirmDialog
        open={!!deleting}
        title="حذف گردش نقدی"
        message={
          deleting ? (
            <div className="space-y-2">
              <p>
                گردش «{CASH_TYPE_LABELS[deleting.transactionType]}» به مبلغ {formatMoney(decToString(Dec(deleting.amount).abs()), unit, { withUnit: true })} در تاریخ {formatJalaliLong(deleting.date)} حذف شود؟ موجودی نقد و تاریخچهٔ روزانه از این تاریخ بازمحاسبه می‌شوند.
              </p>
              {deleteErr.length > 0 ? (
                <div className="rounded-xl border border-loss/30 bg-loss-soft px-3.5 py-2.5 text-[12.5px] text-loss-strong">
                  {deleteErr.map((er, i) => (
                    <div key={i}>{er}</div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            ''
          )
        }
        confirmLabel="حذف گردش"
        tone="danger"
        onCancel={() => {
          setDeleting(null);
          setDeleteErr([]);
        }}
        onConfirm={() => void handleDelete()}
      />
    </div>
  );
}
