import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useToast } from '@/state/toast';
import { addManualCash, updateManualCash } from '@/db/repositories';
import { DEFAULT_PORTFOLIO_ID, CASH_TYPE_LABELS } from '@/core/constants';
import { replayLedger } from '@/core/financial/ledger';
import { validateCashDraft, type CashDraft } from '@/core/validation';
import { displayUnitLabel, formatMoney, toPersianDigits } from '@/core/formatting';
import { Dec, decToString } from '@/core/decimal';
import type { CashTransaction, CurrencyUnit, ManualCashType } from '@/core/types';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { displayInputToRial, rialToDisplayInput } from '../formUtils';
import { JalaliDatePicker } from '../components/JalaliDatePicker';
import { Button, Field, Modal, Notice, SegmentedControl, TextInput } from '../components/primitives';
import { cn } from '../cn';

const MANUAL_TYPES: ManualCashType[] = ['deposit', 'withdrawal', 'dividend', 'initial_balance'];
const SHORT_LABELS: Record<ManualCashType, string> = {
  deposit: 'واریز وجه',
  withdrawal: 'برداشت وجه',
  dividend: 'دریافت سود نقدی',
  initial_balance: 'اصلاح موجودی اولیه',
};

export function CashDialog({
  open,
  onClose,
  model,
  editEntry,
  defaultType,
}: {
  open: boolean;
  onClose: () => void;
  model: PortfolioModel;
  editEntry?: CashTransaction | null;
  defaultType?: ManualCashType;
}) {
  const toast = useToast();
  const unit: CurrencyUnit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);

  const [type, setType] = useState<ManualCashType>('deposit');
  const [amountText, setAmountText] = useState('');
  const [date, setDate] = useState(model.today);
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors([]);
    setBusy(false);
    if (editEntry) {
      setType(editEntry.transactionType as ManualCashType);
      const amount = Dec(editEntry.amount);
      // برداشت‌ها منفی ذخیره می‌شوند؛ در فرم قدر مطلق نمایش داده می‌شود
      const shown = editEntry.transactionType === 'withdrawal' ? amount.abs() : amount;
      setAmountText(rialToDisplayInput(decToString(shown), unit));
      setDate(editEntry.date);
      setDescription(editEntry.description ?? '');
    } else {
      setType(defaultType ?? 'deposit');
      setAmountText('');
      setDate(model.today);
      setDescription('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editEntry?.id]);

  const draft: CashDraft = useMemo(
    () => ({
      id: editEntry?.id ?? '__draft__',
      portfolioId: DEFAULT_PORTFOLIO_ID,
      transactionType: type,
      amount: amountText.trim() === '' ? '' : (displayInputToRial(amountText, unit) ?? amountText),
      date,
      description,
    }),
    [editEntry?.id, type, amountText, unit, date, description],
  );

  const preview = useMemo(() => {
    if (!open) return null;
    const res = validateCashDraft(draft, { assetsById: model.assetsById, today: model.today, existing: model.dataset });
    if (!res.ok || !res.normalized) return { res, before: null, after: null };
    const before = replayLedger(model.dataset).cash;
    const candidate = {
      ...model.dataset,
      cashTransactions: model.dataset.cashTransactions.filter((c) => c.id !== res.normalized!.id).concat([res.normalized!]),
    };
    const after = replayLedger(candidate).cash;
    return { res, before, after };
  }, [open, draft, model]);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setErrors([]);
    if (displayInputToRial(amountText, unit) === null) {
      setErrors(['مبلغ را به‌صورت عددی وارد کنید.']);
      return;
    }
    setBusy(true);
    try {
      const res = editEntry ? await updateManualCash(editEntry.id, draft) : await addManualCash(draft);
      if (!res.ok) {
        setErrors(res.errors);
        toast.error(res.errors[0] ?? 'ثبت گردش نقدی ناموفق بود.');
        return;
      }
      if (res.warnings.length > 0) toast.warning(`${editEntry ? 'گردش نقدی ویرایش شد' : 'گردش نقدی ثبت شد'} — ${res.warnings[0]}`);
      else toast.success(editEntry ? 'گردش نقدی ویرایش شد.' : 'گردش نقدی ثبت و موجودی نقد به‌روز شد.');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={editEntry ? `ویرایش: ${CASH_TYPE_LABELS[editEntry.transactionType]}` : 'ثبت گردش نقدی'}
      subtitle="موجودی نقد از مجموع گردش‌های دفتر نقدی محاسبه می‌شود و عدد مستقل قابل ویرایش نیست."
      footer={
        <div className="flex items-center justify-between gap-2">
          <span className="hidden text-[11.5px] text-ink-400 sm:block">مبلغ به {unitLabel} وارد و به ریال ذخیره می‌شود.</span>
          <div className="flex flex-1 justify-end gap-2">
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              انصراف
            </Button>
            <Button onClick={() => void submit()} loading={busy} disabled={amountText.trim() === ''}>
              {editEntry ? 'ذخیرهٔ تغییرات' : 'ثبت گردش نقدی'}
            </Button>
          </div>
        </div>
      }
    >
      <form onSubmit={submit} className="space-y-3.5">
        <div>
          <span className="field-label">نوع عملیات</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {MANUAL_TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                disabled={!!editEntry}
                className={cn(
                  'rounded-xl border px-2 py-2 text-[12.5px] font-medium transition-colors disabled:opacity-70',
                  type === t ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-600 hover:border-ink-300',
                )}
              >
                {SHORT_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 min-[440px]:grid-cols-2">
          <Field
            label={`مبلغ (${unitLabel})`}
            error={errors.length > 0 ? undefined : undefined}
            hint={
              type === 'initial_balance'
                ? 'برای کاهش موجودی اولیه، مبلغ را با علامت منفی وارد کنید (مثلاً ‎-500000).'
                : type === 'withdrawal'
                  ? 'مبلغ برداشت؛ باید از موجودی نقد کافی باشد.'
                  : type === 'dividend'
                    ? 'سود نقدی دریافتی از مجامع (به‌جز سود نقدی ثبت‌شده در رویدادهای شرکتی).'
                    : 'مبلغ واریزی به حساب پرتفوی.'
            }
          >
            <TextInput numeric value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder={type === 'initial_balance' ? 'مثلاً 10000000' : 'مثلاً 5000000'} />
          </Field>
          <Field label="تاریخ (شمسی)" hint="حداکثر تا امروز">
            <JalaliDatePicker value={date} onChange={setDate} maxDate={model.today} />
          </Field>
        </div>

        <Field label="توضیحات (اختیاری)">
          <TextInput value={description} onChange={(e) => setDescription(e.target.value)} placeholder="مثلاً واریز ماهانه، برداشت برای خرید خانه…" maxLength={500} />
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

        {preview && amountText.trim() !== '' ? (
          <div className="rounded-2xl border border-paper-line bg-white/80 p-3.5">
            <div className="text-[12px] font-semibold text-ink-600">پیش‌نمایش موجودی نقد</div>
            {preview.res.ok && preview.before !== null && preview.after !== null ? (
              <div className="mt-2 space-y-1.5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="text-ink-500">موجودی نقد فعلی</span>
                  <span className="num font-semibold text-ink-700">{formatMoney(decToString(preview.before), unit, { withUnit: true })}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-ink-500">موجودی نقد پس از ثبت</span>
                  <span className={cn('num font-bold', preview.after.lessThan(0) ? 'text-loss' : 'text-ink-900')}>{formatMoney(decToString(preview.after), unit, { withUnit: true })}</span>
                </div>
                {preview.res.warnings.length > 0 ? <div className="text-[11.5px] text-brass-800">{preview.res.warnings.join(' ')}</div> : null}
              </div>
            ) : (
              <div className="mt-1.5 space-y-1 text-[12px] leading-6 text-loss">
                {preview.res.errors.map((er, i) => (
                  <div key={i}>• {er}</div>
                ))}
              </div>
            )}
          </div>
        ) : null}
        <div className="text-[11px] text-ink-400">
          موجودی نقد فعلی: <span className="num font-semibold text-ink-600">{toPersianDigits(formatMoney(decToString(model.valuation.cashBalance), unit, { withUnit: true }))}</span>
        </div>
      </form>
    </Modal>
  );
}
