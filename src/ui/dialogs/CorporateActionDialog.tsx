import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useToast } from '@/state/toast';
import { addCorporateAction, updateCorporateAction } from '@/db/repositories';
import { addSymbolToApp } from '@/services/marketData/marketService';
import { DEFAULT_PORTFOLIO_ID, CA_TYPE_LABELS, CA_TYPE_HINTS } from '@/core/constants';
import { replayLedger } from '@/core/financial/ledger';
import { validateCorporateActionDraft, type CorporateActionDraft } from '@/core/validation';
import { decToString } from '@/core/decimal';
import { displayUnitLabel, formatMoney, formatPrice, formatQuantity } from '@/core/formatting';
import type { CorporateAction, CorporateActionType, CurrencyUnit } from '@/core/types';
import type { TsetmcSearchItem } from '@/services/marketData/tsetmc';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { displayInputToRial, numericInputToCanonical, percentInputToRatio, ratioToPercentInput, rialToDisplayInput } from '../formUtils';
import { JalaliDatePicker } from '../components/JalaliDatePicker';
import { Button, Field, Modal, Notice, Select, TextInput } from '../components/primitives';
import { SymbolSearchInline } from '../components/SymbolSearchInline';
import { cn } from '../cn';

const CA_TYPES: CorporateActionType[] = ['cash_dividend', 'bonus_shares', 'capital_increase', 'stock_split', 'symbol_change'];

export function CorporateActionDialog({
  open,
  onClose,
  model,
  editAction,
  defaultAssetId,
  defaultType,
}: {
  open: boolean;
  onClose: () => void;
  model: PortfolioModel;
  editAction?: CorporateAction | null;
  defaultAssetId?: string | null;
  defaultType?: CorporateActionType;
}) {
  const toast = useToast();
  const unit: CurrencyUnit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const portfolioAssets = useMemo(() => model.assets.filter((a) => a.inPortfolio).sort((a, b) => a.symbol.localeCompare(b.symbol, 'fa')), [model.assets]);

  const [type, setType] = useState<CorporateActionType>('cash_dividend');
  const [assetId, setAssetId] = useState('');
  const [date, setDate] = useState(model.today);
  const [percentText, setPercentText] = useState('');
  const [splitText, setSplitText] = useState('');
  const [subPriceText, setSubPriceText] = useState('');
  const [dpsText, setDpsText] = useState('');
  const [newAssetId, setNewAssetId] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors([]);
    setBusy(false);
    setSearchMode(false);
    if (editAction) {
      setType(editAction.actionType);
      setAssetId(editAction.assetId);
      setDate(editAction.date);
      const isPercent = editAction.actionType === 'bonus_shares' || editAction.actionType === 'capital_increase';
      setPercentText(isPercent ? ratioToPercentInput(editAction.ratio) : '');
      setSplitText(editAction.actionType === 'stock_split' ? editAction.ratio ?? '' : '');
      setSubPriceText(editAction.actionType === 'capital_increase' && editAction.subscriptionPrice ? rialToDisplayInput(editAction.subscriptionPrice, unit) : '');
      setDpsText(editAction.actionType === 'cash_dividend' ? rialToDisplayInput(editAction.dividendPerShare, unit) : '');
      setNewAssetId(editAction.newAssetId ?? '');
      setDescription(editAction.description ?? '');
    } else {
      setType(defaultType ?? 'cash_dividend');
      setAssetId(defaultAssetId ?? (portfolioAssets.length === 1 ? portfolioAssets[0].id : ''));
      setDate(model.today);
      setPercentText('');
      setSplitText('');
      setSubPriceText('');
      setDpsText('');
      setNewAssetId('');
      setDescription('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editAction?.id]);

  const draft: CorporateActionDraft = useMemo(
    () => ({
      id: editAction?.id ?? '__draft__',
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId,
      actionType: type,
      date,
      ratio:
        type === 'stock_split'
          ? numericInputToCanonical(splitText) ?? ''
          : type === 'bonus_shares' || type === 'capital_increase'
            ? percentInputToRatio(percentText) ?? ''
            : null,
      subscriptionPrice: type === 'capital_increase' ? (subPriceText.trim() === '' ? '0' : displayInputToRial(subPriceText, unit) ?? subPriceText) : null,
      dividendPerShare: type === 'cash_dividend' ? displayInputToRial(dpsText, unit) ?? dpsText : null,
      newAssetId: type === 'symbol_change' ? newAssetId : null,
      description,
    }),
    [editAction?.id, assetId, type, date, splitText, percentText, subPriceText, unit, dpsText, newAssetId, description],
  );

  const preview = useMemo(() => {
    if (!open || !assetId) return null;
    const res = validateCorporateActionDraft(draft, { assetsById: model.assetsById, today: model.today, existing: model.dataset });
    if (!res.ok || !res.normalized) return { res, afterQty: null, afterAvg: null, cashDelta: null };
    const ca = res.normalized;
    const candidate = {
      ...model.dataset,
      corporateActions: model.dataset.corporateActions.filter((c) => c.id !== ca.id).concat([ca]),
    };
    const before = replayLedger(model.dataset, { throughDate: date }).cash;
    const state = replayLedger(candidate, { throughDate: date });
    const target = ca.actionType === 'symbol_change' && ca.newAssetId ? ca.newAssetId : ca.assetId;
    const pos = state.positions.get(target);
    return {
      res,
      afterQty: pos?.quantity ?? null,
      afterAvg: pos && pos.quantity.greaterThan(0) ? pos.costBasis.div(pos.quantity) : null,
      cashDelta: state.cash.minus(before),
    };
  }, [open, draft, model, assetId, date]);

  const handlePickNewSymbol = async (item: TsetmcSearchItem) => {
    const res = await addSymbolToApp(
      { instrumentId: item.instrumentId, symbol: item.symbol, name: item.name, assetType: item.assetType, market: item.market },
      { inPortfolio: true },
    );
    if (!res.ok || !res.asset) {
      toast.error(res.errors[0] ?? 'افزودن نماد جدید ناموفق بود.');
      return;
    }
    setNewAssetId(res.asset.id);
    setSearchMode(false);
    toast.success(`نماد جدید «${res.asset.symbol}» ایجاد شد؛ اکنون رویداد تغییر نماد را از «${model.assetsById.get(assetId)?.symbol ?? ''}» به «${res.asset.symbol}» ثبت کنید.`);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrors([]);
    setBusy(true);
    try {
      const res = editAction ? await updateCorporateAction(editAction.id, draft) : await addCorporateAction(draft);
      if (!res.ok) {
        setErrors(res.errors);
        toast.error(res.errors[0] ?? 'ثبت رویداد شرکتی ناموفق بود.');
        return;
      }
      if (res.warnings.length > 0) toast.warning(`رویداد ثبت شد — ${res.warnings[0]}`);
      else toast.success(editAction ? 'رویداد شرکتی ویرایش شد و محاسبات بازمحاسبه شد.' : 'رویداد شرکتی ثبت و در تعداد، بهای تمام‌شده و نقد اعمال شد.');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const asset = model.assetsById.get(assetId);
  const newAsset = model.assetsById.get(newAssetId);
  const targetOptions = portfolioAssets.filter((a) => a.id !== assetId);

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={editAction ? 'ویرایش رویداد شرکتی' : 'ثبت رویداد شرکتی'}
      subtitle="رویدادهای شرکتی جدا از خرید و فروش ثبت می‌شوند و اثر آن‌ها بر تعداد، بهای تمام‌شده، نقد و تاریخچه به‌صورت خودکار محاسبه می‌شود."
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            انصراف
          </Button>
          <Button onClick={() => void submit()} loading={busy}>
            {editAction ? 'ذخیرهٔ تغییرات' : 'ثبت رویداد'}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <span className="field-label">نوع رویداد</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CA_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  'rounded-xl border px-2 py-2 text-[12.5px] font-medium transition-colors',
                  type === t ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-600 hover:border-ink-300',
                )}
              >
                {CA_TYPE_LABELS[t]}
              </button>
            ))}
          </div>
          <p className="mt-2 rounded-xl bg-ink-900/[0.04] px-3 py-2 text-[11.5px] leading-5 text-ink-600">{CA_TYPE_HINTS[type]}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={type === 'symbol_change' ? 'نماد فعلی (قدیم)' : 'نماد'}>
            <Select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              <option value="">انتخاب نماد…</option>
              {portfolioAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.symbol} — {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="تاریخ اعمال رویداد (شمسی)" hint="حداکثر تا امروز؛ رویداد پیش از معاملات همان روز اعمال می‌شود.">
            <JalaliDatePicker value={date} onChange={setDate} maxDate={model.today} />
          </Field>
        </div>

        {type === 'bonus_shares' ? (
          <Field label="درصد سهام جایزه (٪)" hint="مثلاً ۲۰ یعنی به ازای هر ۱۰۰ سهم موجود، ۲۰ سهم جایزه اضافه می‌شود.">
            <TextInput numeric value={percentText} onChange={(e) => setPercentText(e.target.value)} placeholder="مثلاً 20" />
          </Field>
        ) : null}

        {type === 'capital_increase' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="درصد افزایش سرمایه (٪)" hint="سهم جدید به ازای هر سهم موجود؛ مثلاً ۳۰ یعنی ۰٫۳ سهم جدید برای هر سهم.">
              <TextInput numeric value={percentText} onChange={(e) => setPercentText(e.target.value)} placeholder="مثلاً 30" />
            </Field>
            <Field label={`مبلغ پرداختی هر سهم جدید (${unitLabel})`} hint="خالی یا صفر = افزایش سرمایهٔ رایگان (از محل تجدید ارزیابی/اندوخته). در حالت پرداختی، مبلغ از نقد کسر و به بهای تمام‌شده اضافه می‌شود.">
              <TextInput numeric value={subPriceText} onChange={(e) => setSubPriceText(e.target.value)} placeholder="۰ (رایگان)" />
            </Field>
          </div>
        ) : null}

        {type === 'stock_split' ? (
          <Field label="ضریب جدید به قدیم" hint="تجزیه: ضریب بزرگ‌تر از ۱ (مثلاً ۲ یعنی هر سهم به دو سهم تبدیل می‌شود) — تجمیع: ضریب کوچک‌تر از ۱ (مثلاً ۰٫۱ یعنی ده سهم به یک سهم).">
            <TextInput numeric value={splitText} onChange={(e) => setSplitText(e.target.value)} placeholder="مثلاً 2 یا 0.1" />
          </Field>
        ) : null}

        {type === 'cash_dividend' ? (
          <Field label={`سود نقدی به ازای هر سهم (${unitLabel})`} hint="کل سود نقدی = تعداد سهام موجود در تاریخ اعمال × مبلغ هر سهم؛ به موجودی نقد اضافه می‌شود.">
            <TextInput numeric value={dpsText} onChange={(e) => setDpsText(e.target.value)} placeholder="مثلاً 1,500" />
          </Field>
        ) : null}

        {type === 'symbol_change' ? (
          <div className="rounded-2xl border border-paper-line bg-white/80 p-3.5">
            <span className="field-label">نماد جدید (ادامهٔ همان دارایی با حفظ تعداد و بهای تمام‌شده)</span>
            {!searchMode ? (
              <div className="space-y-2.5">
                <Select value={newAssetId} onChange={(e) => setNewAssetId(e.target.value)}>
                  <option value="">انتخاب از نمادهای موجود…</option>
                  {targetOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.symbol} — {a.name}
                    </option>
                  ))}
                </Select>
                <div className="flex flex-wrap items-center gap-2 text-[12px]">
                  <Button variant="secondary" size="sm" onClick={() => setSearchMode(true)}>
                    جست‌وجو و افزودن نماد جدید از TSETMC
                  </Button>
                  {newAsset ? (
                    <span className="text-ink-600">
                      نماد جدید انتخاب‌شده: <strong className="text-ink-900">{newAsset.symbol}</strong> — {newAsset.name}
                    </span>
                  ) : null}
                </div>
                <p className="text-[11.5px] leading-5 text-ink-400">
                  اگر نماد جدید هنوز در فهرست نیست، آن را از TSETMC جست‌وجو کنید؛ نماد جدید به پرتفوی افزوده می‌شود و سپس رویداد تغییر نماد ثبت می‌گردد.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Button variant="ghost" size="sm" onClick={() => setSearchMode(false)}>
                  بازگشت
                </Button>
                <SymbolSearchInline onPick={handlePickNewSymbol} pickLabel="ایجاد نماد جدید" existingInstrumentIds={new Map(model.assets.map((a) => [a.instrumentId, a.inPortfolio ? 'portfolio' as const : 'benchmark' as const]))} />
              </div>
            )}
          </div>
        ) : null}

        <Field label="توضیحات (اختیاری)">
          <TextInput value={description} onChange={(e) => setDescription(e.target.value)} placeholder="مثلاً افزایش سرمایه از محل سود انباشته، مجمع عادی سالانه…" maxLength={500} />
        </Field>

        {errors.length > 0 ? (
          <Notice tone="danger">
            <div>
              {errors.map((er, i) => (
                <div key={i}>{er}</div>
              ))}
            </div>
          </Notice>
        ) : null}

        {preview ? (
          <div className="rounded-2xl border border-paper-line bg-white/80 p-3.5">
            <div className="mb-2 text-[12px] font-semibold text-ink-600">پیش‌نمایش اثر رویداد {asset ? `روی «${asset.symbol}»` : ''}</div>
            {preview.res.ok ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-paper-soft px-2 py-2">
                    <div className="text-[10.5px] text-ink-400">تعداد پس از اعمال</div>
                    <div className="num text-[13.5px] font-bold text-ink-900">{preview.afterQty ? formatQuantity(decToString(preview.afterQty)) : '—'}</div>
                  </div>
                  <div className="rounded-xl bg-paper-soft px-2 py-2">
                    <div className="text-[10.5px] text-ink-400">میانگین بهای تمام‌شده</div>
                    <div className="num text-[13.5px] font-bold text-ink-900">{preview.afterAvg ? formatPrice(decToString(preview.afterAvg), unit) : '—'}</div>
                  </div>
                  <div className="rounded-xl bg-paper-soft px-2 py-2">
                    <div className="text-[10.5px] text-ink-400">اثر بر موجودی نقد</div>
                    <div className={cn('num text-[13.5px] font-bold', preview.cashDelta?.isZero() ? 'text-ink-900' : (preview.cashDelta?.isNegative() ? 'text-loss' : 'text-gain'))}>
                      {preview.cashDelta ? formatMoney(decToString(preview.cashDelta), unit, { signed: true }) : '—'}
                    </div>
                  </div>
                </div>
                {preview.res.warnings.length > 0 ? <div className="text-[11.5px] leading-5 text-brass-800">{preview.res.warnings.join(' ')}</div> : null}
              </div>
            ) : (
              <div className="space-y-1 text-[12px] leading-6 text-loss">
                {preview.res.errors.slice(0, 3).map((er, i) => (
                  <div key={i}>• {er}</div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
