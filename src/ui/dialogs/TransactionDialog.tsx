import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, Wallet } from 'lucide-react';
import { useToast } from '@/state/toast';
import { addTransaction, updateTransaction } from '@/db/repositories';
import { DEFAULT_PORTFOLIO_ID } from '@/core/constants';
import { replayLedger } from '@/core/financial/ledger';
import { validateTransactionDraft, type TransactionDraft } from '@/core/validation';
import { formatMoney, formatPrice, formatQuantity, displayUnitLabel } from '@/core/formatting';
import type { CurrencyUnit, Transaction, TransactionType } from '@/core/types';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { decToString } from '@/core/decimal';
import { displayInputToRial, rialToDisplayInput } from '../formUtils';
import { JalaliDatePicker } from '../components/JalaliDatePicker';
import { Button, Field, Modal, Notice, SegmentedControl, Select, TextInput } from '../components/primitives';

export function TransactionDialog({
  open,
  onClose,
  model,
  editTransaction,
  defaultAssetId,
  defaultType,
  onRequestAddSymbol,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  model: PortfolioModel;
  editTransaction?: Transaction | null;
  defaultAssetId?: string | null;
  defaultType?: TransactionType;
  onRequestAddSymbol?: () => void;
  onSaved?: () => void;
}) {
  const toast = useToast();
  const unit: CurrencyUnit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);

  const portfolioAssets = useMemo(() => model.assets.filter((a) => a.inPortfolio).sort((a, b) => a.symbol.localeCompare(b.symbol, 'fa')), [model.assets]);

  const [type, setType] = useState<TransactionType>('buy');
  const [assetId, setAssetId] = useState('');
  const [date, setDate] = useState(model.today);
  const [qtyText, setQtyText] = useState('');
  const [priceText, setPriceText] = useState('');
  const [commText, setCommText] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors([]);
    setBusy(false);
    if (editTransaction) {
      setType(editTransaction.transactionType);
      setAssetId(editTransaction.assetId);
      setDate(editTransaction.transactionDate);
      setQtyText(editTransaction.quantity);
      setPriceText(rialToDisplayInput(editTransaction.price, unit));
      setCommText(editTransaction.commission && editTransaction.commission !== '0' ? rialToDisplayInput(editTransaction.commission, unit) : '');
      setDescription(editTransaction.description ?? '');
    } else {
      setType(defaultType ?? 'buy');
      setAssetId(defaultAssetId ?? (portfolioAssets.length === 1 ? portfolioAssets[0].id : ''));
      setDate(model.today);
      setQtyText('');
      setPriceText('');
      setCommText('');
      setDescription('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editTransaction?.id]);

  // پیش‌نمایش اثر معامله با موتور مالی (محاسبه در UI انجام نمی‌شود)
  const preview = useMemo(() => {
    if (!open || !assetId || !qtyText.trim() || !priceText.trim()) return null;
    const priceRial = displayInputToRial(priceText, unit);
    const commRial = commText.trim() === '' ? '0' : displayInputToRial(commText, unit);
    const draft: TransactionDraft = {
      id: editTransaction?.id ?? '__draft__',
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId,
      transactionType: type,
      quantity: qtyText,
      price: priceRial ?? priceText,
      commission: commRial ?? commText,
      transactionDate: date,
      description,
    };
    const res = validateTransactionDraft(draft, {
      assetsById: model.assetsById,
      today: model.today,
      existing: model.dataset,
    });
    if (!res.ok || !res.normalized) return { res, position: null, cash: null, currentQty: null, currentAvg: null };
    const candidate = {
      ...model.dataset,
      transactions: model.dataset.transactions.filter((t) => t.id !== res.normalized!.id).concat([res.normalized!]),
    };
    const state = replayLedger(candidate);
    const pos = state.positions.get(assetId);
    return { res, position: pos ?? null, cash: state.cash, currentQty: pos?.quantity ?? null, currentAvg: pos?.costBasis && pos.quantity.greaterThan(0) ? pos.costBasis.div(pos.quantity) : null };
  }, [open, assetId, qtyText, priceText, commText, date, type, description, editTransaction?.id, model, unit]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrors([]);
    const priceRial = displayInputToRial(priceText, unit);
    const commRial = commText.trim() === '' ? '0' : displayInputToRial(commText, unit);
    if (priceRial === null) {
      setErrors(['قیمت هر واحد را به‌صورت عددی مثبت وارد کنید.']);
      return;
    }
    if (commRial === null) {
      setErrors(['کارمزد را به‌صورت عددی نامنفی وارد کنید (یا خالی بگذارید).']);
      return;
    }
    const draft: TransactionDraft = {
      portfolioId: DEFAULT_PORTFOLIO_ID,
      assetId,
      transactionType: type,
      quantity: qtyText,
      price: priceRial,
      commission: commRial,
      transactionDate: date,
      description,
    };
    setBusy(true);
    try {
      const res = editTransaction ? await updateTransaction(editTransaction.id, draft) : await addTransaction(draft);
      if (!res.ok) {
        setErrors(res.errors);
        toast.error(res.errors[0] ?? 'ثبت معامله ناموفق بود.');
        return;
      }
      if (res.warnings.length > 0) {
        toast.warning(`${editTransaction ? 'معامله ویرایش شد' : 'معامله ثبت شد'} — ${res.warnings[0]}`);
      } else {
        toast.success(editTransaction ? 'معامله ویرایش شد و محاسبات به‌روز شد.' : 'معامله ثبت شد و محاسبات به‌روز شد.');
      }
      onSaved?.();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const symbol = model.assetsById.get(assetId);
  const qtyInvalid = qtyText.trim() !== '' && !/^-?\d+$/.test(qtyText.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/[^\d.-]/g, ''));

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={editTransaction ? 'ویرایش معامله' : type === 'buy' ? 'ثبت خرید' : 'ثبت فروش'}
      subtitle={
        editTransaction
          ? 'پس از ویرایش، میانگین بهای تمام‌شده، سود و زیان، موجودی نقد و تاریخچه از تاریخ معامله به بعد بازمحاسبه می‌شوند.'
          : 'خرید موجودی نقد را کاهش و تعداد دارایی را افزایش می‌دهد؛ فروش برعکس. کارمزد خرید به بهای تمام‌شده اضافه و از کارمزد فروش از مبلغ دریافتی کسر می‌شود.'
      }
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="hidden text-[11.5px] text-ink-400 sm:block">مبالغ به {unitLabel} وارد می‌شوند و به ریال ذخیره می‌گردند.</span>
          <div className="flex flex-1 justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              انصراف
            </Button>
            <Button variant={type === 'sell' && !editTransaction ? 'danger' : 'primary'} onClick={() => void submit()} loading={busy}>
              {editTransaction ? 'ذخیرهٔ تغییرات' : type === 'buy' ? 'ثبت خرید' : 'ثبت فروش'}
            </Button>
          </div>
        </div>
      }
    >
      <form onSubmit={submit} className="space-y-3.5">
        {!editTransaction ? (
          <SegmentedControl
            ariaLabel="نوع معامله"
            className="w-full"
            options={[
              { value: 'buy', label: 'خرید' },
              { value: 'sell', label: 'فروش' },
            ]}
            value={type}
            onChange={(v) => setType(v as TransactionType)}
          />
        ) : null}

        <Field
          label="نماد"
          hint={
            portfolioAssets.length === 0 ? 'هنوز نمادی به پرتفوی افزوده نشده است؛ ابتدا نماد را اضافه کنید.' : undefined
          }
        >
          <div className="flex items-center gap-2">
            <Select value={assetId} onChange={(e) => setAssetId(e.target.value)} wrapperClassName="flex-1" disabled={portfolioAssets.length === 0}>
              <option value="">انتخاب نماد…</option>
              {portfolioAssets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.symbol} — {a.name}
                </option>
              ))}
            </Select>
            {onRequestAddSymbol ? (
              <Button variant="secondary" icon={<Plus size={15} />} onClick={onRequestAddSymbol} className="shrink-0">
                نماد جدید
              </Button>
            ) : null}
          </div>
        </Field>

        <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
          <Field label="تاریخ معامله (شمسی)" hint="حداکثر تا امروز">
            <JalaliDatePicker value={date} onChange={setDate} maxDate={model.today} />
          </Field>
          <Field label="تعداد" error={qtyInvalid ? 'تعداد باید عدد صحیح باشد.' : undefined} hint="تعداد سهم/واحد (عدد صحیح)">
            <TextInput numeric value={qtyText} onChange={(e) => setQtyText(e.target.value)} placeholder="مثلاً ۱۰۰" invalid={qtyInvalid} inputMode="numeric" />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
          <Field label={`قیمت هر واحد (${unitLabel})`} hint="قیمت معامله‌شده به ازای یک سهم/واحد">
            <TextInput numeric value={priceText} onChange={(e) => setPriceText(e.target.value)} placeholder="مثلاً ۵۰٬۰۰۰" />
          </Field>
          <Field label={`کارمزد کل (${unitLabel})`} hint="کارمزد خریدار/فروشنده + هزینه‌های معامله؛ اختیاری">
            <TextInput numeric value={commText} onChange={(e) => setCommText(e.target.value)} placeholder="۰" />
          </Field>
        </div>

        <Field label="توضیحات (اختیاری)">
          <TextInput value={description} onChange={(e) => setDescription(e.target.value)} placeholder="مثلاً خرید پله‌ای، کد پیگیری…" maxLength={500} />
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
            <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-ink-600">
              <Wallet size={14} className="text-brass-600" />
              پیش‌نمایش پس از ثبت {symbol ? `«${symbol.symbol}»` : ''}
            </div>
            {preview.res.ok && preview.position !== null && preview.cash !== null ? (
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-paper-soft px-2 py-2">
                  <div className="text-[10.5px] text-ink-400">تعداد دارایی</div>
                  <div className="num text-[13.5px] font-bold text-ink-900">{formatQuantity(preview.position.quantity)}</div>
                </div>
                <div className="rounded-xl bg-paper-soft px-2 py-2">
                  <div className="text-[10.5px] text-ink-400">میانگین بهای تمام‌شده</div>
                  <div className="num text-[13.5px] font-bold text-ink-900">{preview.position.quantity.greaterThan(0) ? formatPrice(preview.currentAvg, unit) : '—'}</div>
                </div>
                <div className="rounded-xl bg-paper-soft px-2 py-2">
                  <div className="text-[10.5px] text-ink-400">موجودی نقد</div>
                  <div className={`num text-[13.5px] font-bold ${preview.cash.lessThan(0) ? 'text-loss' : 'text-ink-900'}`}>{formatMoney(decToString(preview.cash), unit)}</div>
                </div>
                {preview.res.warnings.length > 0 ? (
                  <div className="col-span-3 mt-1 text-[11.5px] leading-5 text-brass-800">{preview.res.warnings.join(' ')}</div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-1 text-[12px] leading-6 text-loss">
                {preview.res.errors.slice(0, 3).map((er, i) => (
                  <div key={i}>• {er}</div>
                ))}
                {editTransaction ? (
                  <div className="pt-1 text-[11.5px] text-ink-500">
                    تعداد فعلی دارایی: {model.state.positions.get(assetId) ? formatQuantity(model.state.positions.get(assetId)!.quantity) : '۰'}
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}
