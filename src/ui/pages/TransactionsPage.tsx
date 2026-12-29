import { useEffect, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CalendarCog, Filter, Pencil, Plus, ReceiptText, RotateCcw, Trash2, X } from 'lucide-react';
import { decToString } from '@/core/decimal';
import { summarizeTransactions, transactionNetCashEffect } from '@/core/financial/ledger';
import { displayUnitLabel, formatJalaliLong, formatJalaliNumeric, formatMoney, formatPrice, formatQuantity } from '@/core/formatting';
import { CA_TYPE_LABELS, TX_TYPE_LABELS } from '@/core/constants';
import { sortTransactionsNewestFirst, type PortfolioModel } from '@/state/usePortfolioModel';
import { useHashRoute } from '@/state/useHashRoute';
import { deleteCorporateAction, deleteTransaction } from '@/db/repositories';
import { useToast } from '@/state/toast';
import type { CorporateAction, Transaction, TransactionType } from '@/core/types';
import { JalaliDatePicker } from '../components/JalaliDatePicker';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Notice, SegmentedControl, Select } from '../components/primitives';
import { SymbolAvatar } from '../components/SymbolAvatar';
import { cn } from '../cn';
import { TransactionDialog } from '../dialogs/TransactionDialog';
import { CorporateActionDialog } from '../dialogs/CorporateActionDialog';

type Tab = 'transactions' | 'actions';
type TypeFilter = 'all' | TransactionType;

export function TransactionsPage({ model }: { model: PortfolioModel }) {
  const { params, navigate } = useHashRoute();
  const toast = useToast();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);

  const [tab, setTab] = useState<Tab>('transactions');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [assetFilter, setAssetFilter] = useState<string>(params.asset ?? 'all');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [txDialog, setTxDialog] = useState<{ open: boolean; edit?: Transaction | null; type?: TransactionType; assetId?: string | null }>({ open: false });
  const [caDialog, setCaDialog] = useState<{ open: boolean; edit?: CorporateAction | null }>({ open: false });
  const [deletingTx, setDeletingTx] = useState<Transaction | null>(null);
  const [deleteErr, setDeleteErr] = useState<string[]>([]);
  const [deletingCa, setDeletingCa] = useState<CorporateAction | null>(null);

  useEffect(() => {
    if (params.asset && model.assetsById.has(params.asset)) {
      setAssetFilter(params.asset);
      setTab('transactions');
    }
  }, [params.asset, model.assetsById]);

  const txAssets = useMemo(() => model.assets.filter((a) => a.inPortfolio).sort((a, b) => a.symbol.localeCompare(b.symbol, 'fa')), [model.assets]);

  const filtered = useMemo(() => {
    const list = model.transactions.filter((t) => {
      if (typeFilter !== 'all' && t.transactionType !== typeFilter) return false;
      if (assetFilter !== 'all' && t.assetId !== assetFilter) return false;
      if (fromDate && t.transactionDate < fromDate) return false;
      if (toDate && t.transactionDate > toDate) return false;
      return true;
    });
    return sortTransactionsNewestFirst(list);
  }, [model.transactions, typeFilter, assetFilter, fromDate, toDate]);

  const summary = useMemo(() => summarizeTransactions(filtered), [filtered]);
  const actions = useMemo(
    () => [...model.corporateActions].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1)),
    [model.corporateActions],
  );

  const activeFilters = (typeFilter !== 'all' ? 1 : 0) + (assetFilter !== 'all' ? 1 : 0) + (fromDate ? 1 : 0) + (toDate ? 1 : 0);
  const clearFilters = () => {
    setTypeFilter('all');
    setAssetFilter('all');
    setFromDate('');
    setToDate('');
    if (params.asset) navigate('transactions');
  };

  const openNewTx = (type: TransactionType) => setTxDialog({ open: true, type, assetId: assetFilter !== 'all' ? assetFilter : null });

  const handleDeleteTx = async () => {
    if (!deletingTx) return;
    const res = await deleteTransaction(deletingTx.id);
    if (!res.ok) {
      setDeleteErr(res.errors);
      toast.error(res.errors[0] ?? 'حذف معامله ناموفق بود.');
      return;
    }
    toast.success('معامله حذف شد؛ گردش نقدی متناظر و تاریخچه از تاریخ معامله بازمحاسبه شد.');
    if (res.warnings.length > 0) toast.warning(res.warnings[0]);
    setDeletingTx(null);
    setDeleteErr([]);
  };

  const handleDeleteCa = async () => {
    if (!deletingCa) return;
    const res = await deleteCorporateAction(deletingCa.id);
    if (!res.ok) {
      toast.error(res.errors[0] ?? 'حذف رویداد ناموفق بود.');
      return;
    }
    toast.success('رویداد شرکتی حذف و محاسبات بازمحسوب شد.');
    setDeletingCa(null);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <SegmentedControl<Tab>
          ariaLabel="بخش"
          className="w-full sm:w-auto"
          options={[
            { value: 'transactions', label: `معاملات (${formatQuantity(String(model.transactions.length))})` },
            { value: 'actions', label: `رویدادهای شرکتی (${formatQuantity(String(actions.length))})` },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'transactions' ? (
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <Button icon={<ArrowUpRight size={16} />} onClick={() => openNewTx('buy')}>
              ثبت خرید
            </Button>
            <Button variant="secondary" icon={<ArrowDownRight size={16} />} onClick={() => openNewTx('sell')}>
              ثبت فروش
            </Button>
          </div>
        ) : (
          <Button icon={<CalendarCog size={16} />} onClick={() => setCaDialog({ open: true })} disabled={txAssets.length === 0}>
            ثبت رویداد شرکتی
          </Button>
        )}
      </div>

      {tab === 'transactions' ? (
        <>
          {/* فیلترها */}
          <Card className="p-3 sm:p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <Select value={assetFilter} onChange={(e) => setAssetFilter(e.target.value)} wrapperClassName="w-full sm:min-w-[150px] sm:flex-1 sm:max-w-[220px]" aria-label="فیلتر نماد">
                <option value="all">همهٔ نمادها</option>
                {txAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.symbol} — {a.name}
                  </option>
                ))}
              </Select>
              <div className="flex flex-1 items-center justify-between gap-2 sm:flex-none">
                <SegmentedControl<TypeFilter>
                  ariaLabel="فیلتر نوع معامله"
                  size="sm"
                  options={[
                    { value: 'all', label: 'همه' },
                    { value: 'buy', label: 'خرید' },
                    { value: 'sell', label: 'فروش' },
                  ]}
                  value={typeFilter}
                  onChange={setTypeFilter}
                />
                <Button
                  variant={filtersOpen || fromDate || toDate ? 'dark' : 'secondary'}
                  size="sm"
                  icon={<Filter size={14} />}
                  onClick={() => setFiltersOpen((o) => !o)}
                  className="sm:hidden"
                >
                  فیلتر تاریخ
                </Button>
              </div>
              {activeFilters > 0 ? (
                <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={clearFilters} className="w-full justify-center sm:w-auto">
                  پاک کردن فیلترها
                </Button>
              ) : null}
            </div>
            <div className={cn('mt-3 gap-2.5 border-t border-paper-line/70 pt-3 sm:grid sm:grid-cols-[1fr_1fr_auto] sm:items-end', filtersOpen ? 'grid' : 'hidden')}>
              <Field label="از تاریخ (شمسی)">
                <JalaliDatePicker value={fromDate || model.today} onChange={(iso) => setFromDate(iso === model.today && !fromDate ? '' : iso)} maxDate={model.today} />
                {fromDate ? (
                  <button type="button" className="mt-1 inline-flex items-center gap-1 text-[11px] text-ink-500 hover:text-loss" onClick={() => setFromDate('')}>
                    <X size={11} /> حذف تاریخ شروع (فعلاً {formatJalaliNumeric(fromDate)})
                  </button>
                ) : null}
              </Field>
              <Field label="تا تاریخ (شمسی)">
                <JalaliDatePicker value={toDate || model.today} onChange={(iso) => setToDate(iso === model.today && !toDate ? '' : iso)} maxDate={model.today} />
                {toDate ? (
                  <button type="button" className="mt-1 inline-flex items-center gap-1 text-[11px] text-ink-500 hover:text-loss" onClick={() => setToDate('')}>
                    <X size={11} /> حذف تاریخ پایان (فعلاً {formatJalaliNumeric(toDate)})
                  </button>
                ) : null}
              </Field>
              <div className="hidden text-[11.5px] text-ink-400 sm:block">
                برای اعمال بازهٔ تاریخ، ابتدا «از تاریخ» و سپس «تا تاریخ» را انتخاب کنید.
              </div>
            </div>
          </Card>

          {/* خلاصهٔ فیلتر */}
          <div className="grid grid-cols-2 gap-2 sm:gap-2.5 sm:grid-cols-4">
            <Card className="min-w-0 px-3 py-2.5 sm:px-3.5 sm:py-3">
              <div className="text-[11px] leading-4 text-ink-500 sm:text-[11.5px]">معاملات نمایش‌داده‌شده</div>
              <div className="num mt-0.5 text-[14px] font-bold text-ink-900">
                {formatQuantity(String(summary.count))} <span className="text-[11px] font-normal text-ink-500">({formatQuantity(String(summary.buyCount))} خرید · {formatQuantity(String(summary.sellCount))} فروش)</span>
              </div>
            </Card>
            <Card className="min-w-0 px-3 py-2.5 sm:px-3.5 sm:py-3">
              <div className="text-[11px] leading-4 text-ink-500 sm:text-[11.5px]">مجموع خرید (با کارمزد)</div>
              <div className="num mt-0.5 text-[13px] font-bold text-ink-900 min-[380px]:text-[14px]">{formatMoney(decToString(summary.buyAmount), unit, { withUnit: true })}</div>
            </Card>
            <Card className="min-w-0 px-3 py-2.5 sm:px-3.5 sm:py-3">
              <div className="text-[11px] leading-4 text-ink-500 sm:text-[11.5px]">مجموع فروش (خالص)</div>
              <div className="num mt-0.5 text-[13px] font-bold text-ink-900 min-[380px]:text-[14px]">{formatMoney(decToString(summary.sellAmount), unit, { withUnit: true })}</div>
            </Card>
            <Card className="min-w-0 px-3 py-2.5 sm:px-3.5 sm:py-3">
              <div className="text-[11px] leading-4 text-ink-500 sm:text-[11.5px]">مجموع کارمزدها</div>
              <div className="num mt-0.5 text-[13px] font-bold text-ink-900 min-[380px]:text-[14px]">{formatMoney(decToString(summary.commission), unit, { withUnit: true })}</div>
            </Card>
          </div>

          {filtered.length === 0 ? (
            <Card>
              <EmptyState
                icon={<ReceiptText size={22} />}
                title={model.transactions.length === 0 ? 'هنوز معامله‌ای ثبت نشده است' : 'معامله‌ای با این فیلترها یافت نشد'}
                description={
                  model.transactions.length === 0
                    ? 'خرید و فروش‌های خود را دستی ثبت کنید؛ موجودی نقد، تعداد دارایی، میانگین بهای تمام‌شده و سود و زیان خودکار محاسبه می‌شوند.'
                    : 'فیلترها را تغییر دهید یا آن‌ها را پاک کنید.'
                }
                action={
                  model.transactions.length === 0 ? (
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button icon={<ArrowUpRight size={16} />} onClick={() => openNewTx('buy')}>
                        ثبت خرید
                      </Button>
                      <Button variant="secondary" icon={<ArrowDownRight size={16} />} onClick={() => openNewTx('sell')}>
                        ثبت فروش
                      </Button>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={clearFilters}>
                      پاک کردن فیلترها
                    </Button>
                  )
                }
              />
            </Card>
          ) : (
            <>
              {/* جدول دسکتاپ */}
              <Card className="hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] border-collapse text-right">
                    <thead>
                      <tr className="border-b border-paper-line bg-paper-deep/50 text-[11.5px] font-semibold text-ink-500">
                        <th className="px-4 py-3 font-semibold">تاریخ</th>
                        <th className="px-3 py-3 font-semibold">نوع</th>
                        <th className="px-3 py-3 font-semibold">نماد</th>
                        <th className="px-3 py-3 font-semibold">تعداد</th>
                        <th className="px-3 py-3 font-semibold">قیمت واحد</th>
                        <th className="px-3 py-3 font-semibold">کارمزد</th>
                        <th className="px-3 py-3 font-semibold">مبلغ خالص</th>
                        <th className="px-3 py-3 font-semibold">توضیحات</th>
                        <th className="px-4 py-3 font-semibold">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-paper-line/70">
                      {filtered.map((t) => {
                        const asset = model.assetsById.get(t.assetId);
                        const isBuy = t.transactionType === 'buy';
                        const net = transactionNetCashEffect(t);
                        return (
                          <tr key={t.id} className="transition-colors hover:bg-paper-soft/60">
                            <td className="num whitespace-nowrap px-4 py-3 text-[12.5px] text-ink-700">{formatJalaliNumeric(t.transactionDate)}</td>
                            <td className="px-3 py-3">
                              <Badge tone={isBuy ? 'gain' : 'loss'}>{TX_TYPE_LABELS[t.transactionType]}</Badge>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-2">
                                <SymbolAvatar symbol={asset?.symbol ?? '؟'} size="sm" />
                                <span className="font-bold text-ink-900">{asset?.symbol ?? '—'}</span>
                              </div>
                            </td>
                            <td className="num px-3 py-3 text-[13px] font-semibold text-ink-800">{formatQuantity(t.quantity)}</td>
                            <td className="num px-3 py-3 text-[13px] text-ink-700">{formatPrice(t.price, unit)}</td>
                            <td className="num px-3 py-3 text-[12.5px] text-ink-500">{t.commission && t.commission !== '0' ? formatMoney(t.commission, unit) : '—'}</td>
                            <td className={cn('num px-3 py-3 text-[13px] font-bold', isBuy ? 'text-loss' : 'text-gain')}>{formatMoney(decToString(net.abs()), unit)}</td>
                            <td className="max-w-[160px] truncate px-3 py-3 text-[12px] text-ink-500" title={t.description}>
                              {t.description || '—'}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center">
                                <IconButton
                                  label="ویرایش معامله"
                                  className="h-10 w-10 sm:h-8 sm:w-8"
                                  onClick={() => {
                                    setDeleteErr([]);
                                    setTxDialog({ open: true, edit: t });
                                  }}
                                >
                                  <Pencil size={14} />
                                </IconButton>
                                <IconButton
                                  label="حذف معامله"
                                  tone="danger"
                                  className="h-10 w-10 sm:h-8 sm:w-8"
                                  onClick={() => {
                                    setDeleteErr([]);
                                    setDeletingTx(t);
                                  }}
                                >
                                  <Trash2 size={14} />
                                </IconButton>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* کارت‌های موبایل */}
              <div className="space-y-2.5 md:hidden">
                {filtered.map((t) => {
                  const asset = model.assetsById.get(t.assetId);
                  const isBuy = t.transactionType === 'buy';
                  const net = transactionNetCashEffect(t);
                  return (
                    <Card key={t.id} className="p-3.5">
                      <div className="flex items-start gap-2.5">
                        <SymbolAvatar symbol={asset?.symbol ?? '؟'} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-ink-900">{asset?.symbol ?? '—'}</span>
                            <Badge tone={isBuy ? 'gain' : 'loss'}>{TX_TYPE_LABELS[t.transactionType]}</Badge>
                          </div>
                          <div className="num mt-0.5 text-[11.5px] text-ink-500">{formatJalaliLong(t.transactionDate, { withWeekday: true })}</div>
                        </div>
                        <div className="shrink-0 text-left">
                          <div className={cn('num whitespace-nowrap text-[14px] font-extrabold', isBuy ? 'text-loss' : 'text-gain')}>{formatMoney(decToString(net.abs()), unit)}</div>
                          <div className="text-[10.5px] text-ink-500">{unitLabel}</div>
                        </div>
                      </div>
                      <div className="num mt-2.5 grid grid-cols-3 gap-2 rounded-xl bg-paper-soft px-2.5 py-2 text-[10.5px] text-ink-500">
                        <div>
                          <div>تعداد</div>
                          <div className="mt-0.5 text-[12px] font-bold text-ink-800">{formatQuantity(t.quantity)}</div>
                        </div>
                        <div>
                          <div>قیمت واحد</div>
                          <div className="mt-0.5 text-[12px] font-bold text-ink-800">{formatPrice(t.price, unit)}</div>
                        </div>
                        <div>
                          <div>کارمزد</div>
                          <div className="mt-0.5 text-[12px] font-bold text-ink-800">{t.commission && t.commission !== '0' ? formatMoney(t.commission, unit) : '۰'}</div>
                        </div>
                      </div>
                      {t.description ? <p className="mt-1.5 text-[11.5px] text-ink-500">{t.description}</p> : null}
                      <div className="mt-1.5 flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Pencil size={13} />}
                          onClick={() => {
                            setDeleteErr([]);
                            setTxDialog({ open: true, edit: t });
                          }}
                        >
                          ویرایش
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Trash2 size={13} />}
                          className="text-loss hover:bg-loss-soft"
                          onClick={() => {
                            setDeleteErr([]);
                            setDeletingTx(t);
                          }}
                        >
                          حذف
                        </Button>
                      </div>
                    </Card>
                  );
                })}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          {actions.length === 0 ? (
            <Card>
              <EmptyState
                icon={<CalendarCog size={22} />}
                title="رویداد شرکتی ثبت نشده است"
                description="افزایش سرمایه، سهام جایزه، سود نقدی مجامع، تجزیه/تجمیع و تغییر نماد را این‌جا ثبت کنید. این رویدادها هرگز به‌جای خرید یا فروش ثبت نمی‌شوند."
                action={
                  txAssets.length > 0 ? (
                    <Button icon={<Plus size={16} />} onClick={() => setCaDialog({ open: true })}>
                      ثبت رویداد شرکتی
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          ) : (
            <div className="space-y-2.5">
              {actions.map((ca) => {
                const asset = model.assetsById.get(ca.assetId);
                return (
                  <Card key={ca.id} className="flex items-start gap-3 p-3.5">
                    <SymbolAvatar symbol={asset?.symbol ?? '؟'} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-ink-900">{asset?.symbol ?? '—'}</span>
                        <Badge tone="brass">{CA_TYPE_LABELS[ca.actionType]}</Badge>
                        <span className="num text-[11.5px] text-ink-500">{formatJalaliLong(ca.date)}</span>
                      </div>
                      <div className="num mt-1 text-[12.5px] text-ink-700">
                        {ca.actionType === 'cash_dividend' && ca.dividendPerShare
                          ? `سود نقدی ${formatPrice(ca.dividendPerShare, unit, { withUnit: true })} به ازای هر سهم`
                          : ca.actionType === 'stock_split'
                            ? `ضریب جدید به قدیم: ${formatQuantity(ca.ratio ?? '')}`
                            : ca.actionType === 'bonus_shares'
                              ? `سهام جایزه: ${formatQuantity(caRatioPercent(ca.ratio))}٪`
                              : ca.actionType === 'capital_increase'
                                ? `افزایش سرمایه ${formatQuantity(caRatioPercent(ca.ratio))}٪ — ${ca.subscriptionPrice && Number(ca.subscriptionPrice) > 0 ? `${formatPrice(ca.subscriptionPrice, unit, { withUnit: true })} هر سهم جدید` : 'رایگان (بدون پرداخت)'}`
                                : ca.actionType === 'symbol_change'
                                  ? `تغییر نماد به ${model.assetsById.get(ca.newAssetId ?? '')?.symbol ?? ca.newSymbol ?? '—'}`
                                  : ''}
                      </div>
                      {ca.description ? <p className="mt-0.5 text-[11.5px] text-ink-500">{ca.description}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center">
                      <IconButton label="ویرایش رویداد" className="h-10 w-10 sm:h-8 sm:w-8" onClick={() => setCaDialog({ open: true, edit: ca })}>
                        <Pencil size={14} />
                      </IconButton>
                      <IconButton label="حذف رویداد" tone="danger" className="h-10 w-10 sm:h-8 sm:w-8" onClick={() => setDeletingCa(ca)}>
                        <Trash2 size={14} />
                      </IconButton>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}

      <TransactionDialog
        open={txDialog.open}
        onClose={() => setTxDialog({ open: false })}
        model={model}
        editTransaction={txDialog.edit ?? null}
        defaultType={txDialog.type ?? 'buy'}
        defaultAssetId={txDialog.assetId ?? null}
      />
      <CorporateActionDialog open={caDialog.open} onClose={() => setCaDialog({ open: false })} model={model} editAction={caDialog.edit ?? null} />

      <ConfirmDialog
        open={!!deletingTx}
        title="حذف معامله"
        message={
          deletingTx ? (
            <div className="space-y-2">
              <p>
                معاملهٔ <strong>{TX_TYPE_LABELS[deletingTx.transactionType]}</strong> نماد <strong>{model.assetsById.get(deletingTx.assetId)?.symbol ?? ''}</strong> در تاریخ{' '}
                <strong>{formatJalaliLong(deletingTx.transactionDate)}</strong> ({formatQuantity(deletingTx.quantity)} واحد × {formatPrice(deletingTx.price, unit)}) حذف شود؟
              </p>
              <p className="text-[12.5px] text-ink-500">گردش نقدی خودکار این معامله نیز حذف می‌شود و میانگین بهای تمام‌شده، سود و زیان، نقد و تاریخچهٔ روزانه از این تاریخ به بعد بازمحاسبه می‌شوند.</p>
              {deleteErr.length > 0 ? (
                <Notice tone="danger">
                  <div>
                    {deleteErr.map((er, i) => (
                      <div key={i}>{er}</div>
                    ))}
                  </div>
                </Notice>
              ) : null}
            </div>
          ) : (
            ''
          )
        }
        confirmLabel="حذف معامله"
        tone="danger"
        onCancel={() => {
          setDeletingTx(null);
          setDeleteErr([]);
        }}
        onConfirm={() => void handleDeleteTx()}
      />
      <ConfirmDialog
        open={!!deletingCa}
        title="حذف رویداد شرکتی"
        message={
          deletingCa
            ? `رویداد «${CA_TYPE_LABELS[deletingCa.actionType]}» در تاریخ ${formatJalaliLong(deletingCa.date)} حذف شود؟ اثر آن بر تعداد، بهای تمام‌شده، نقد و تاریخچه از همان تاریخ بازمحاسبه می‌شود.`
            : ''
        }
        confirmLabel="حذف رویداد"
        tone="danger"
        onCancel={() => setDeletingCa(null)}
        onConfirm={() => void handleDeleteCa()}
      />
    </div>
  );
}

function caRatioPercent(ratio: string | null): string {
  if (!ratio) return '۰';
  const n = Number(ratio) * 100;
  return Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : '۰';
}
