import { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, Coins, HandCoins, Pencil, Plus, Receipt, Scale, Trash2, Wallet } from 'lucide-react';
import { Dec, decToString } from '@/core/decimal';
import { externalFlowSummary } from '@/core/financial/performance';
import { CASH_TYPE_LABELS } from '@/core/constants';
import { formatJalaliLong, formatMoney, formatQuantity, displayUnitLabel, toPersianDigits } from '@/core/formatting';
import { deleteManualCash } from '@/db/repositories';
import { useToast } from '@/state/toast';
import { sortCashEntriesDesc, type PortfolioModel } from '@/state/usePortfolioModel';
import type { CashTransaction, CashTransactionType, ManualCashType } from '@/core/types';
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
      <section className="ink-pattern relative overflow-hidden rounded-3xl p-5 text-paper shadow-lift sm:p-6">
        <div className="pointer-events-none absolute -left-14 -top-16 h-48 w-48 rounded-full border border-white/10" />
        <div className="relative">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[12.5px] text-brass-200/90">موجودی نقد پرتفوی</div>
              <div className={cn('num mt-1 text-[30px] font-extrabold leading-tight sm:text-[36px]', cash.isNegative() ? 'text-[#ffc4bd]' : 'text-paper')}>
                {formatMoney(decToString(cash), unit, { maxFractionDigits: 0 })}
                <span className="mr-2 text-[13px] font-normal text-paper/60">{unitLabel}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="brass" icon={<Plus size={16} />} onClick={() => openDialog('deposit')}>
                واریز وجه
              </Button>
              <Button variant="dark" icon={<ArrowUpRight size={16} />} onClick={() => openDialog('withdrawal')} className="border-white/20">
                برداشت وجه
              </Button>
            </div>
          </div>

          {cash.isNegative() ? (
            <div className="mt-3 rounded-xl border border-loss-bright/40 bg-loss/25 px-3 py-2 text-[12px] leading-6 text-[#ffd5d0]">
              موجودی نقد منفی است؛ یعنی خریدهایی بیش از وجه واریزی ثبت شده‌اند. برای رفع این وضعیت، واریز وجه یا بررسی معاملات را انجام دهید.
            </div>
          ) : null}

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-3 py-2.5">
              <div className="text-[11px] text-paper/55">مجموع واریزها و موجودی اولیهٔ مثبت</div>
              <div className="num mt-1 text-[14px] font-bold text-paper">{formatMoney(decToString(flows.deposits), unit, { withUnit: true })}</div>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-3 py-2.5">
              <div className="text-[11px] text-paper/55">مجموع برداشت‌ها</div>
              <div className="num mt-1 text-[14px] font-bold text-paper">{formatMoney(decToString(flows.withdrawals), unit, { withUnit: true })}</div>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-3 py-2.5">
              <div className="text-[11px] text-paper/55">سرمایهٔ خالص ورودی</div>
              <div className="num mt-1 text-[14px] font-bold text-paper">{formatMoney(decToString(flows.net), unit, { withUnit: true })}</div>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] px-3 py-2.5">
              <div className="text-[11px] text-paper/55">سودهای نقدی دریافت‌شده</div>
              <div className="num mt-1 text-[14px] font-bold text-paper">{formatMoney(decToString(model.state.dividendsReceived), unit, { withUnit: true })}</div>
            </div>
          </div>
        </div>
      </section>

      {/* اقدامات */}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon={<ArrowDownLeft size={16} />} onClick={() => openDialog('deposit')}>
          واریز وجه
        </Button>
        <Button variant="secondary" icon={<ArrowUpRight size={16} />} onClick={() => openDialog('withdrawal')}>
          برداشت وجه
        </Button>
        <Button variant="secondary" icon={<HandCoins size={16} />} onClick={() => openDialog('dividend')}>
          دریافت سود نقدی
        </Button>
        <Button variant="secondary" icon={<Scale size={16} />} onClick={() => openDialog('initial_balance')}>
          اصلاح موجودی اولیه
        </Button>
      </div>

      <p className="text-[11.5px] leading-6 text-ink-400">
        موجودی نقد یک عدد مستقل قابل ویرایش نیست و همیشه از مجموع گردش‌های دفتر نقدی (واریز، برداشت، موجودی اولیه، سود نقدی، خرید و فروش دارایی و پرداخت افزایش سرمایه) محاسبه می‌شود. گردش‌های خودکارِ خرید و فروش فقط از طریق همان معامله قابل ویرایش یا حذف‌اند.
      </p>

      {/* دفتر گردش نقدی */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          title="دفتر گردش نقدی"
          subtitle={`${formatQuantity(String(model.cashTransactions.length))} گردش ثبت‌شده`}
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
              return (
                <li key={c.id} className="flex items-start gap-3 py-3">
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
                        className="h-8 w-8"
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
                        className="h-8 w-8"
                        onClick={() => {
                          setDeleteErr([]);
                          setDeleting(c);
                        }}
                      >
                        <Trash2 size={14} />
                      </IconButton>
                    </div>
                  ) : null}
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
