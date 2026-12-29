import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownRight, CalendarCog, Clock, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { db } from '@/db/db';
import { deleteAssetIfUnused, deleteCorporateAction, saveManualPrice } from '@/db/repositories';
import { useToast } from '@/state/toast';
import { useMarketRefresh } from '@/state/refresh';
import { useHashRoute } from '@/state/useHashRoute';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { CA_TYPE_LABELS, ASSET_TYPE_LABELS } from '@/core/constants';
import { Dec, decToString } from '@/core/decimal';
import { displayUnitLabel, formatDateTimeTehran, formatJalaliLong, formatJalaliNumeric, formatMoney, formatPercent, formatPrice, formatQuantity, toPersianDigits } from '@/core/formatting';
import type { CorporateAction, CorporateActionType } from '@/core/types';
import { displayInputToRial } from '../formUtils';
import { Badge, Button, ConfirmDialog, Field, IconButton, Notice, SectionHeader, TextInput } from '../components/primitives';
import { SymbolAvatar } from '../components/SymbolAvatar';
import { signToneClass } from '../components/displayHelpers';
import { JalaliDatePicker } from '../components/JalaliDatePicker';
import { PortfolioValueChart } from '../charts/charts';
import { cn } from '../cn';
import { TransactionDialog } from '../dialogs/TransactionDialog';
import { CorporateActionDialog } from '../dialogs/CorporateActionDialog';

const FRESHNESS: Record<string, { label: string; tone: 'gain' | 'warn' | 'brass' | 'outline' | 'loss' }> = {
  fresh: { label: 'به‌روز', tone: 'gain' },
  stale: { label: 'قیمت قدیمی', tone: 'warn' },
  manual: { label: 'قیمت دستی', tone: 'brass' },
  unknown: { label: 'تازگی نامشخص', tone: 'outline' },
  none: { label: 'بدون قیمت', tone: 'loss' },
};

export function PriceFreshnessBadge({ freshness }: { freshness: string }) {
  const f = FRESHNESS[freshness] ?? FRESHNESS.unknown;
  return <Badge tone={f.tone}>{f.label}</Badge>;
}

export function AssetDetailDrawer({ assetId, model, onClose }: { assetId: string | null; model: PortfolioModel; onClose: () => void }) {
  const toast = useToast();
  const { refreshOne, busy: globalBusy } = useMarketRefresh();
  const { navigate } = useHashRoute();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const asset = assetId ? model.assetsById.get(assetId) : undefined;
  const valuation = assetId ? model.valuation.positions.find((p) => p.assetId === assetId) ?? null : null;
  const statePos = assetId ? model.state.positions.get(assetId) ?? null : null;
  const latestRow = assetId ? model.latestMarketData[assetId] : undefined;

  const [busyRefresh, setBusyRefresh] = useState(false);
  const [txDialog, setTxDialog] = useState<{ open: boolean; type: 'buy' | 'sell' }>({ open: false, type: 'buy' });
  const [caDialog, setCaDialog] = useState<{ open: boolean; edit?: CorporateAction | null; type?: CorporateActionType }>({ open: false });
  const [deletingCa, setDeletingCa] = useState<CorporateAction | null>(null);
  const [confirmDeleteAsset, setConfirmDeleteAsset] = useState(false);
  const [deleteAssetBusy, setDeleteAssetBusy] = useState(false);

  // فرم قیمت دستی
  const [priceOpen, setPriceOpen] = useState(false);
  const [priceDate, setPriceDate] = useState(model.today);
  const [closingText, setClosingText] = useState('');
  const [lastText, setLastText] = useState('');
  const [priceErrors, setPriceErrors] = useState<string[]>([]);
  const [priceBusy, setPriceBusy] = useState(false);

  useEffect(() => {
    setPriceOpen(false);
    setPriceErrors([]);
    setClosingText('');
    setLastText('');
    setPriceDate(model.today);
    setTxDialog({ open: false, type: 'buy' });
    setCaDialog({ open: false });
    setDeletingCa(null);
    setConfirmDeleteAsset(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId]);

  useEffect(() => {
    if (!assetId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !txDialog.open && !caDialog.open && !deletingCa && !confirmDeleteAsset) onClose();
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [assetId, onClose, txDialog.open, caDialog.open, deletingCa, confirmDeleteAsset]);

  const history = useLiveQuery(async () => {
    if (!assetId) return [];
    const rows = await db.marketData.where('assetId').equals(assetId).sortBy('date');
    return rows.map((r) => ({ date: r.date, value: r.closingPrice, source: r.source }));
  }, [assetId]);

  const assetActions = useMemo(() => model.corporateActions.filter((c) => c.assetId === assetId || c.newAssetId === assetId).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), [model.corporateActions, assetId]);
  const assetTx = useMemo(() => model.transactions.filter((t) => t.assetId === assetId), [model.transactions, assetId]);

  if (!assetId || !asset) return null;

  const historySeries = (history ?? []).slice(-160).map((h) => ({ date: h.date, value: h.value }));
  const price = valuation?.price ?? null;
  const freshness = valuation?.freshness ?? 'none';

  const submitManualPrice = async (e?: FormEvent) => {
    e?.preventDefault();
    const closingRial = displayInputToRial(closingText, unit);
    if (closingRial === null) {
      setPriceErrors(['قیمت پایانی را به‌صورت عددی مثبت وارد کنید.']);
      return;
    }
    const lastRial = lastText.trim() === '' ? undefined : displayInputToRial(lastText, unit);
    if (lastText.trim() !== '' && lastRial === null) {
      setPriceErrors(['آخرین قیمت معامله باید عددی مثبت باشد.']);
      return;
    }
    setPriceErrors([]);
    setPriceBusy(true);
    try {
      const res = await saveManualPrice(asset.id, priceDate, closingRial, lastRial ?? undefined);
      if (!res.ok) {
        setPriceErrors(res.errors);
        toast.error(res.errors[0] ?? 'ثبت قیمت ناموفق بود.');
        return;
      }
      toast.success('قیمت دستی ثبت شد و ارزش‌گذاری و تاریخچه به‌روز شد.');
      setPriceOpen(false);
      setClosingText('');
      setLastText('');
    } finally {
      setPriceBusy(false);
    }
  };

  const handleDeleteAsset = async () => {
    setDeleteAssetBusy(true);
    try {
      const res = await deleteAssetIfUnused(asset.id);
      if (!res.ok) {
        toast.error(res.errors[0] ?? 'حذف نماد ناموفق بود.');
        setConfirmDeleteAsset(false);
        return;
      }
      toast.success(`نماد «${asset.symbol}» حذف شد.`);
      setConfirmDeleteAsset(false);
      onClose();
    } finally {
      setDeleteAssetBusy(false);
    }
  };

  const handleDeleteCa = async () => {
    if (!deletingCa) return;
    const res = await deleteCorporateAction(deletingCa.id);
    if (!res.ok) toast.error(res.errors[0] ?? 'حذف رویداد ناموفق بود.');
    else toast.success('رویداد شرکتی حذف و محاسبات بازمحاسبه شد.');
    setDeletingCa(null);
  };

  return createPortal(
    <div className="fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={`جزئیات ${asset.symbol}`}>
      <div className="absolute inset-0 bg-ink-950/50 backdrop-blur-[2px] animate-fade-in" onClick={onClose} />
      <aside className="absolute inset-y-0 left-0 flex w-full flex-col border-l border-paper-line bg-paper-soft shadow-pop animate-slide-in sm:w-[440px]">
        <div className="flex items-start justify-between gap-3 border-b border-paper-line bg-white/80 px-5 pb-4 pt-5">
          <div className="flex min-w-0 items-center gap-3">
            <SymbolAvatar symbol={asset.symbol} size="lg" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-[18px] font-extrabold text-ink-900">{asset.symbol}</h2>
                <Badge tone={asset.assetType === 'fund' ? 'brass' : 'neutral'}>{ASSET_TYPE_LABELS[asset.assetType]}</Badge>
                {!asset.inPortfolio ? <Badge tone="outline">فقط مقایسه</Badge> : null}
              </div>
              <p className="mt-0.5 truncate text-[12px] text-ink-500">{asset.name}</p>
              <p className="mt-0.5 text-[11px] text-ink-400">
                {asset.market}
                {asset.sector ? ` · ${asset.sector}` : ''} · کد ابزار: <span className="num">{toPersianDigits(asset.instrumentId)}</span>
              </p>
            </div>
          </div>
          <IconButton label="بستن جزئیات" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-24">
          {/* قیمت */}
          <section className="rounded-2xl border border-paper-line bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11.5px] text-ink-400">قیمت پایانی (مبنای ارزش‌گذاری)</div>
                <div className="num mt-0.5 text-[24px] font-extrabold text-ink-900">{price ? formatPrice(decToString(price), unit) : '—'}</div>
                <div className="num text-[11.5px] text-ink-500">{price ? `${unitLabel} · ${formatJalaliLong(valuation?.priceDate, { withWeekday: false })}` : 'قیمتی ثبت نشده است'}</div>
              </div>
              <PriceFreshnessBadge freshness={freshness} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-paper-line/70 pt-3 text-[12px]">
              <div>
                <div className="text-[11px] text-ink-400">آخرین قیمت معامله</div>
                <div className="num font-bold text-ink-800">{latestRow?.lastPrice ? formatPrice(latestRow.lastPrice, unit) : asset.lastPrice ? formatPrice(asset.lastPrice, unit) : '—'}</div>
                <div className="num text-[10.5px] text-ink-400">{latestRow ? formatJalaliNumeric(latestRow.date) : asset.lastPriceDate ? formatJalaliNumeric(asset.lastPriceDate) : ''}</div>
              </div>
              <div>
                <div className="text-[11px] text-ink-400">آخرین به‌روزرسانی داده</div>
                <div className="num flex items-center gap-1 font-bold text-ink-800">
                  <Clock size={12} className="text-ink-400" />
                  {latestRow ? formatDateTimeTehran(latestRow.updatedAt) : '—'}
                </div>
                <div className="text-[10.5px] text-ink-400">
                  منبع: {latestRow?.source === 'tsetmc' ? 'TSETMC' : latestRow?.source === 'manual' ? 'ورود دستی' : latestRow?.source === 'file' ? 'فایل بازار' : '—'} · NAV: {latestRow?.nav ? formatPrice(latestRow.nav, unit) : 'در دسترس نیست'}
                </div>
              </div>
            </div>
            {freshness === 'stale' ? (
              <div className="mt-3">
                <Notice tone="warning">این قیمت از آخرین روز معاملاتی بازار قدیمی‌تر است؛ به‌عنوان قیمت به‌روز نمایش داده نمی‌شود.</Notice>
              </div>
            ) : null}
            {freshness === 'manual' ? (
              <div className="mt-3">
                <Notice tone="info">این قیمت به‌صورت دستی ثبت شده و قیمت لحظه‌ای TSETMC نیست.</Notice>
              </div>
            ) : null}
          </section>

          {/* آمار موقعیت */}
          <section className="grid grid-cols-2 gap-2.5">
            {[
              { label: 'تعداد دارایی', value: valuation ? formatQuantity(decToString(valuation.quantity)) : '۰' },
              { label: 'میانگین بهای تمام‌شده', value: valuation && valuation.quantity.greaterThan(0) ? formatPrice(decToString(valuation.avgCost), unit, { withUnit: true }) : '—' },
              { label: 'بهای تمام‌شدهٔ کل', value: valuation ? formatMoney(decToString(valuation.costBasis), unit, { withUnit: true }) : '—' },
              { label: 'ارزش روز', value: valuation ? formatMoney(decToString(valuation.marketValue), unit, { withUnit: true }) : '—' },
              {
                label: 'سود و زیان تحقق‌نیافته',
                value: valuation ? formatMoney(decToString(valuation.unrealizedPnL), unit, { signed: true, withUnit: true }) : '—',
                tone: valuation ? signToneClass(decToString(valuation.unrealizedPnL)) : '',
              },
              {
                label: 'درصد بازده تحقق‌نیافته',
                value: valuation ? formatPercent(valuation.unrealizedPnLPercent, { signed: true }) : '—',
                tone: valuation ? signToneClass(decToString(valuation.unrealizedPnL)) : '',
              },
              {
                label: 'سود تحقق‌یافته (تجمعی)',
                value: statePos ? formatMoney(decToString(statePos.realizedPnL), unit, { signed: true, withUnit: true }) : '—',
                tone: statePos ? signToneClass(decToString(statePos.realizedPnL)) : '',
              },
              { label: 'وزن در پرتفوی', value: valuation ? formatPercent(valuation.weight) : '—' },
            ].map((item) => (
              <div key={item.label} className="rounded-2xl border border-paper-line bg-white/80 px-3 py-2.5">
                <div className="text-[11px] text-ink-400">{item.label}</div>
                <div className={cn('num mt-0.5 text-[13px] font-bold text-ink-900', item.tone)}>{item.value}</div>
              </div>
            ))}
          </section>

          {/* اقدامات */}
          <div className="grid grid-cols-2 gap-2">
            <Button icon={<Plus size={15} />} onClick={() => setTxDialog({ open: true, type: 'buy' })} disabled={!asset.inPortfolio}>
              ثبت خرید
            </Button>
            <Button variant="secondary" icon={<ArrowDownRight size={15} />} onClick={() => setTxDialog({ open: true, type: 'sell' })} disabled={!asset.inPortfolio || !statePos || statePos.quantity.isZero()}>
              ثبت فروش
            </Button>
            <Button variant="secondary" icon={<CalendarCog size={15} />} onClick={() => setCaDialog({ open: true, type: 'cash_dividend' })} disabled={!asset.inPortfolio}>
              رویداد شرکتی
            </Button>
            <Button
              variant="secondary"
              icon={<RefreshCw size={15} className={busyRefresh ? 'animate-spin' : ''} />}
              disabled={busyRefresh || globalBusy}
              onClick={async () => {
                setBusyRefresh(true);
                try {
                  await refreshOne(asset.id, true);
                } finally {
                  setBusyRefresh(false);
                }
              }}
            >
              {busyRefresh ? 'در حال دریافت…' : 'به‌روزرسانی از TSETMC'}
            </Button>
          </div>

          {/* قیمت دستی */}
          <section className="rounded-2xl border border-paper-line bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-bold text-ink-900">ثبت دستی قیمت پایانی</h3>
                <p className="mt-0.5 text-[11.5px] leading-5 text-ink-500">برای زمانی که دسترسی به TSETMC ممکن نیست؛ مبلغ به {unitLabel} وارد می‌شود.</p>
              </div>
              <Button variant={priceOpen ? 'ghost' : 'secondary'} size="sm" onClick={() => setPriceOpen((o) => !o)} disabled={!asset.inPortfolio}>
                {priceOpen ? 'بستن' : 'ثبت قیمت'}
              </Button>
            </div>
            {!asset.inPortfolio ? <p className="mt-2 text-[11.5px] text-ink-400">ثبت قیمت دستی فقط برای دارایی‌های پرتفوی مجاز است.</p> : null}
            {priceOpen && asset.inPortfolio ? (
              <form onSubmit={submitManualPrice} className="mt-3 space-y-3 border-t border-paper-line/70 pt-3">
                <div className="grid grid-cols-1 gap-3 min-[400px]:grid-cols-2">
                  <Field label="تاریخ قیمت (شمسی)">
                    <JalaliDatePicker value={priceDate} onChange={setPriceDate} maxDate={model.today} />
                  </Field>
                  <Field label={`قیمت پایانی (${unitLabel})`}>
                    <TextInput numeric value={closingText} onChange={(e) => setClosingText(e.target.value)} placeholder="مثلاً 6,180" />
                  </Field>
                </div>
                <Field label={`آخرین قیمت معامله (${unitLabel}) — اختیاری`} hint="اگر خالی بماند برابر قیمت پایانی در نظر گرفته می‌شود.">
                  <TextInput numeric value={lastText} onChange={(e) => setLastText(e.target.value)} placeholder="اختیاری" />
                </Field>
                {priceErrors.length > 0 ? (
                  <Notice tone="danger">
                    <div>
                      {priceErrors.map((er, i) => (
                        <div key={i}>{er}</div>
                      ))}
                    </div>
                  </Notice>
                ) : null}
                <Button type="submit" loading={priceBusy} fullWidth>
                  ثبت قیمت
                </Button>
              </form>
            ) : null}
          </section>

          {/* نمودار قیمت */}
          <section>
            <SectionHeader title="نمودار قیمت پایانی" subtitle={history && history.length > 0 ? `${formatQuantity(String(history.length))} روز معاملاتی ذخیره‌شده` : undefined} />
            {historySeries.length >= 2 ? (
              <div className="rounded-2xl border border-paper-line bg-white p-3">
                <PortfolioValueChart data={historySeries} unit={unit} height={170} />
              </div>
            ) : (
              <p className="rounded-2xl border border-dashed border-paper-line px-4 py-5 text-center text-[12px] text-ink-500">
                تاریخچهٔ قیمت کافی ذخیره نشده است. با «به‌روزرسانی از TSETMC» تاریخچهٔ روزانهٔ نماد دریافت می‌شود.
              </p>
            )}
          </section>

          {/* رویدادهای شرکتی */}
          <section>
            <SectionHeader
              title="رویدادهای شرکتی"
              subtitle="افزایش سرمایه، سهام جایزه، سود نقدی، تجزیه/تجمیع و تغییر نماد"
              action={
                <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => setCaDialog({ open: true })} disabled={!asset.inPortfolio}>
                  رویداد جدید
                </Button>
              }
            />
            {assetActions.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-paper-line px-4 py-4 text-center text-[12px] text-ink-500">
                رویداد شرکتی برای این نماد ثبت نشده است. رویدادها جدا از خرید و فروش ثبت می‌شوند و بر تعداد، بهای تمام‌شده و نقد اثر می‌گذارند.
              </p>
            ) : (
              <ul className="space-y-2">
                {assetActions.map((ca) => (
                  <li key={ca.id} className="flex items-start gap-2 rounded-2xl border border-paper-line bg-white px-3.5 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="brass">{CA_TYPE_LABELS[ca.actionType]}</Badge>
                        <span className="num text-[11.5px] text-ink-500">{formatJalaliLong(ca.date)}</span>
                      </div>
                      <div className="num mt-1 text-[12px] text-ink-700">
                        {ca.actionType === 'cash_dividend' && ca.dividendPerShare
                          ? `${formatPrice(ca.dividendPerShare, unit)} به ازای هر سهم`
                          : ca.actionType === 'stock_split'
                            ? `ضریب ${toPersianDigits(ca.ratio ?? '')}`
                            : ca.actionType === 'bonus_shares'
                              ? `${toPersianDigits(decToString(Dec(ca.ratio ?? '0').times(100)))}٪ سهام جایزه`
                              : ca.actionType === 'capital_increase'
                                ? `${toPersianDigits(decToString(Dec(ca.ratio ?? '0').times(100)))}٪ — ${ca.subscriptionPrice && Dec(ca.subscriptionPrice).greaterThan(0) ? `${formatPrice(ca.subscriptionPrice, unit)} هر سهم جدید` : 'رایگان'}`
                                : ca.actionType === 'symbol_change'
                                  ? `انتقال به ${model.assetsById.get(ca.newAssetId ?? '')?.symbol ?? ca.newSymbol ?? '—'}`
                                  : ''}
                      </div>
                      {ca.description ? <div className="mt-0.5 text-[11.5px] text-ink-500">{ca.description}</div> : null}
                    </div>
                    <div className="flex shrink-0 items-center">
                      <IconButton label="ویرایش رویداد" onClick={() => setCaDialog({ open: true, edit: ca })} className="h-10 w-10 sm:h-8 sm:w-8">
                        <Pencil size={14} />
                      </IconButton>
                      <IconButton label="حذف رویداد" tone="danger" onClick={() => setDeletingCa(ca)} className="h-10 w-10 sm:h-8 sm:w-8">
                        <Trash2 size={14} />
                      </IconButton>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* معاملات و حذف نماد */}
          <section className="space-y-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('transactions', { asset: asset.id });
              }}
              className="flex w-full items-center justify-between rounded-2xl border border-paper-line bg-white px-4 py-3 text-[12.5px] font-medium text-ink-700 transition-colors hover:border-ink-300"
            >
              <span>مشاهدهٔ همهٔ معاملات این نماد</span>
              <span className="num rounded-full bg-paper-deep px-2 py-0.5 text-[11.5px]">{formatQuantity(String(assetTx.length))} معامله</span>
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteAsset(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-loss/20 bg-loss-soft/60 px-4 py-2.5 text-[12.5px] font-medium text-loss-strong transition-colors hover:bg-loss-soft"
            >
              <Trash2 size={14} /> حذف نماد از فهرست (فقط در صورت نداشتن معامله)
            </button>
          </section>

          <p className="text-center text-[10.5px] leading-5 text-ink-400">قیمت‌های ثبت‌شده در این صفحه اطلاعات تاریخی ذخیره‌شده‌اند و تا زمان به‌روزرسانی بعدی تغییر نمی‌کنند.</p>
        </div>
      </aside>

      <TransactionDialog
        open={txDialog.open}
        onClose={() => setTxDialog({ open: false, type: txDialog.type })}
        model={model}
        defaultAssetId={asset.id}
        defaultType={txDialog.type}
      />
      <CorporateActionDialog
        open={caDialog.open}
        onClose={() => setCaDialog({ open: false })}
        model={model}
        defaultAssetId={asset.id}
        defaultType={caDialog.type}
        editAction={caDialog.edit ?? null}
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
      <ConfirmDialog
        open={confirmDeleteAsset}
        title="حذف نماد از فهرست دارایی‌ها"
        message={
          <span>
            نماد «{asset.symbol}» و قیمت‌های ذخیره‌شدهٔ آن حذف می‌شوند. این کار فقط وقتی مجاز است که هیچ معامله یا رویداد شرکتی برای آن ثبت نشده باشد. حذف دارایی‌های دارای سابقه رد می‌شود.
          </span>
        }
        confirmLabel="حذف نماد"
        tone="danger"
        busy={deleteAssetBusy}
        onCancel={() => setConfirmDeleteAsset(false)}
        onConfirm={() => void handleDeleteAsset()}
      />
    </div>,
    document.body,
  );
}
