import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckCircle2,
  CloudDownload,
  Database,
  Download,
  FileJson,
  FileSpreadsheet,
  FileUp,
  Info,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { APP_NAME, APP_VERSION, MARKET_INDICES, TSETMC_BASE_URL } from '@/core/constants';
import { formatDateTimeTehran, formatJalaliLong, formatQuantity, toPersianDigits } from '@/core/formatting';
import type { BackupData } from '@/db/backup';
import { importBackup } from '@/db/backup';
import { clearAllLocalData, getTableCounts, updateDisplayUnit, updatePortfolioName } from '@/db/repositories';
import { exportExcelBackup, exportJsonBackup, parseExcelBackupFile, parseJsonBackupFile } from '@/services/backupService';
import { MARKET_PRICE_CSV_TEMPLATE, parseMarketPriceCsv } from '@/services/marketData/marketService';
import { importMarketPricesFromFile } from '@/db/repositories';
import { useMarketRefresh } from '@/state/refresh';
import { useToast } from '@/state/toast';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import type { CurrencyUnit } from '@/core/types';
import { Badge, Button, Card, ConfirmDialog, Divider, Field, Notice, SectionHeader, SegmentedControl, TextInput } from '../components/primitives';
import { cn } from '../cn';

const TABLE_LABELS: Record<string, string> = {
  portfolios: 'پرتفوی‌ها',
  assets: 'دارایی‌ها (نمادها)',
  transactions: 'معاملات',
  cashTransactions: 'گردش‌های نقدی',
  corporateActions: 'رویدادهای شرکتی',
  dailyHistory: 'تاریخچهٔ روزانه (Snapshot)',
  marketData: 'قیمت‌های روزانه',
  indexData: 'تاریخچهٔ شاخص‌ها',
  priceAdjustments: 'تعدیل‌های قیمت',
};

interface PendingBackup {
  fileName: string;
  kind: 'excel' | 'json';
  data: BackupData;
  stats: Record<string, number>;
  warnings: string[];
}

interface PendingCsv {
  fileName: string;
  prices: Array<{ assetId: string; date: string; closingPrice: string; lastPrice: string | null }>;
  matchedRows: number;
}

function downloadText(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}

export function SettingsPage({ model }: { model: PortfolioModel }) {
  const toast = useToast();
  const { refreshAll, busy: refreshBusy, progress, lastOutcome } = useMarketRefresh();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const portfolioId = model.portfolio?.id ?? 'default';

  /* ---------------------------- نمایش ---------------------------- */
  const [nameInput, setNameInput] = useState(model.portfolio?.name ?? '');
  const [nameSaving, setNameSaving] = useState(false);
  const [unitSaving, setUnitSaving] = useState(false);
  const nameDirty = nameInput.trim() !== (model.portfolio?.name ?? '') && nameInput.trim().length > 0;

  const handleUnitChange = async (next: CurrencyUnit) => {
    if (next === unit) return;
    setUnitSaving(true);
    try {
      const res = await updateDisplayUnit(portfolioId, next);
      if (res.ok) toast.success(`واحد نمایش به «${next === 'IRT' ? 'تومان' : 'ریال'}» تغییر کرد. ارقام ذخیره‌شده تغییری نکردند.`);
      else toast.error(res.errors[0] ?? 'تغییر واحد نمایش ناموفق بود.');
    } finally {
      setUnitSaving(false);
    }
  };

  const handleNameSave = async () => {
    if (!nameDirty) return;
    setNameSaving(true);
    try {
      const res = await updatePortfolioName(portfolioId, nameInput.trim());
      if (res.ok) toast.success('نام پرتفوی ذخیره شد.');
      else toast.error(res.errors[0] ?? 'ذخیرهٔ نام ناموفق بود.');
    } finally {
      setNameSaving(false);
    }
  };

  /* ------------------------- پشتیبان‌گیری ------------------------- */
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingJson, setExportingJson] = useState(false);
  const [lastExport, setLastExport] = useState<string | null>(null);

  const handleExcelExport = async () => {
    setExportingExcel(true);
    try {
      const out = await exportExcelBackup();
      if (out.ok && out.filename) {
        setLastExport(`فایل Excel «${out.filename}» با ۷ شیت ساخته و دانلود شد.`);
        toast.success('فایل Excel پشتیبان با ۷ شیت دانلود شد.');
      } else {
        toast.error(out.errors[0] ?? 'خروجی Excel ناموفق بود.');
      }
    } finally {
      setExportingExcel(false);
    }
  };

  const handleJsonExport = async () => {
    setExportingJson(true);
    try {
      const out = await exportJsonBackup();
      if (out.ok && out.filename) {
        setLastExport(`فایل پشتیبان کامل «${out.filename}» دانلود شد (شامل تاریخچهٔ شاخص‌ها و تعدیل‌ها).`);
        toast.success('پشتیبان کامل JSON دانلود شد.');
      } else {
        toast.error(out.errors[0] ?? 'خروجی پشتیبان ناموفق بود.');
      }
    } finally {
      setExportingJson(false);
    }
  };

  /* ------------------------- بازیابی / ورود ------------------------ */
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [parsingBackup, setParsingBackup] = useState(false);
  const [backupErrors, setBackupErrors] = useState<string[]>([]);
  const [backupWarnings, setBackupWarnings] = useState<string[]>([]);
  const [backupStats, setBackupStats] = useState<Record<string, number> | null>(null);
  const [pendingBackup, setPendingBackup] = useState<PendingBackup | null>(null);
  const [confirmBackupOpen, setConfirmBackupOpen] = useState(false);
  const [importing, setImporting] = useState(false);

  const handleBackupFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setParsingBackup(true);
    setBackupErrors([]);
    setBackupWarnings([]);
    setBackupStats(null);
    setPendingBackup(null);
    try {
      const lower = file.name.toLowerCase();
      const isJson = lower.endsWith('.json');
      const isExcel = lower.endsWith('.xlsx');
      if (!isJson && !isExcel) {
        setBackupErrors(['فرمت فایل پشتیبانی نمی‌شود. فایل Excel با پسوند xlsx یا فایل پشتیبان کامل با پسوند json انتخاب کنید.']);
        return;
      }
      const res = isJson ? await parseJsonBackupFile(file) : await parseExcelBackupFile(file);
      if (res.warnings.length > 0) setBackupWarnings(res.warnings);
      if (!res.ok || !res.data) {
        setBackupErrors(res.errors.length > 0 ? res.errors : ['ساختار فایل پشتیبان معتبر نیست.']);
        if (res.stats) setBackupStats(res.stats);
        return;
      }
      setBackupStats(res.stats ?? null);
      setPendingBackup({
        fileName: file.name,
        kind: isJson ? 'json' : 'excel',
        data: res.data,
        stats: res.stats ?? {},
        warnings: res.warnings,
      });
      setConfirmBackupOpen(true);
    } catch (err) {
      setBackupErrors([`خواندن فایل ناموفق بود: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setParsingBackup(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!pendingBackup) return;
    setImporting(true);
    try {
      const out = await importBackup(pendingBackup.data);
      if (out.ok) {
        toast.success('داده‌های پرتفوی با فایل پشتیبان جایگزین شد.');
        setLastExport(`بازیابی از «${pendingBackup.fileName}» با موفقیت انجام شد.`);
        setPendingBackup(null);
        setConfirmBackupOpen(false);
        setBackupStats(null);
        setBackupWarnings([]);
      } else {
        toast.error(out.errors[0] ?? 'بازیابی ناموفق بود؛ داده‌های قبلی دست‌نخورده ماندند.');
        setBackupErrors(out.errors);
        setConfirmBackupOpen(false);
      }
    } finally {
      setImporting(false);
    }
  };

  /* ---------------------- ورود قیمت از فایل بازار ------------------ */
  const csvInputRef = useRef<HTMLInputElement>(null);
  const [csvParsing, setCsvParsing] = useState(false);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [pendingCsv, setPendingCsv] = useState<PendingCsv | null>(null);
  const [csvImporting, setCsvImporting] = useState(false);

  const handleCsvFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCsvParsing(true);
    setCsvErrors([]);
    setPendingCsv(null);
    try {
      const text = await file.text();
      const parsed = parseMarketPriceCsv(text, model.assets);
      if (!parsed.ok) {
        setCsvErrors(parsed.errors.slice(0, 12));
        return;
      }
      setPendingCsv({ fileName: file.name, prices: parsed.prices, matchedRows: parsed.matchedRows });
    } catch (err) {
      setCsvErrors([`خواندن فایل ناموفق بود: ${err instanceof Error ? err.message : String(err)}`]);
    } finally {
      setCsvParsing(false);
    }
  };

  const handleCsvApply = async () => {
    if (!pendingCsv) return;
    setCsvImporting(true);
    try {
      const res = await importMarketPricesFromFile(pendingCsv.prices);
      if (res.ok) {
        toast.success(`${formatQuantity(String(res.value?.count ?? pendingCsv.matchedRows))} قیمت از فایل ذخیره و تاریخچه بازمحاسبه شد.`);
        setPendingCsv(null);
      } else {
        toast.error(res.errors[0] ?? 'ذخیرهٔ قیمت‌های فایل ناموفق بود.');
        setCsvErrors(res.errors);
      }
    } finally {
      setCsvImporting(false);
    }
  };

  /* -------------------------- حذف داده‌ها ------------------------- */
  const counts = useLiveQuery(() => getTableCounts(), [model.transactions.length, model.cashTransactions.length, model.assets.length, model.corporateActions.length, model.snapshots.length, model.marketStatus.fetchedAt]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const clearReady = confirmText.trim() === 'حذف';

  const handleClear = async () => {
    setClearing(true);
    try {
      const res = await clearAllLocalData();
      if (res.ok) {
        toast.success('تمام داده‌های محلی حذف شد. می‌توانید از نو شروع کنید یا فایل پشتیبان را بازیابی نمایید.');
        setConfirmClear(false);
        setConfirmText('');
      } else {
        toast.error(res.errors[0] ?? 'حذف داده‌های محلی ناموفق بود.');
      }
    } finally {
      setClearing(false);
    }
  };

  const status = model.marketStatus;
  const hasAnyData = useMemo(() => (counts ? (counts.transactions ?? 0) + (counts.cashTransactions ?? 0) > 0 : false), [counts]);

  return (
    <div className="space-y-5">
      {/* نمایش */}
      <Card className="p-4 sm:p-5">
        <SectionHeader title="نمایش و واحد پول" subtitle="همهٔ محاسبات و ذخیره‌سازی به ریال است؛ تومان فقط برای نمایش ارقام به ۱۰ تقسیم می‌شود." icon={<Wallet size={17} />} />
        <div className="grid gap-5 md:grid-cols-2">
          <div>
            <span className="field-label">واحد نمایش مبالغ</span>
            <SegmentedControl<CurrencyUnit>
              ariaLabel="واحد نمایش"
              className="w-full sm:w-auto"
              options={[
                { value: 'IRT', label: 'تومان' },
                { value: 'IRR', label: 'ریال' },
              ]}
              value={unit}
              onChange={(v) => void handleUnitChange(v)}
            />
            <p className="mt-2 text-[11.5px] leading-5 text-ink-400">
              {unitSaving ? 'در حال ذخیره…' : 'تغییر واحد نمایش فقط روی نمایش اثر دارد و هیچ عددی را در دیتابیس تغییر نمی‌دهد.'}
            </p>
          </div>
          <div>
            <Field label="نام پرتفوی" htmlFor="portfolio-name" hint="این نام فقط برای نمایش در داشبورد و پشتیبان‌گیری است.">
              <div className="flex gap-2">
                <TextInput id="portfolio-name" value={nameInput} maxLength={60} onChange={(e) => setNameInput(e.target.value)} placeholder="پرتفوی من" onKeyDown={(e) => { if (e.key === 'Enter') void handleNameSave(); }} />
                <Button variant="secondary" icon={<Save size={15} />} loading={nameSaving} disabled={!nameDirty} onClick={() => void handleNameSave()}>
                  ذخیره
                </Button>
              </div>
            </Field>
          </div>
        </div>
      </Card>

      {/* وضعیت دادهٔ بازار */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          title="دادهٔ بازار و به‌روزرسانی"
          subtitle="قیمت‌ها، تاریخچهٔ روزانه و شاخص‌ها مستقیم از سرویس عمومی TSETMC در مرورگر دریافت می‌شوند؛ بدون سرور واسط."
          icon={<CloudDownload size={17} />}
          action={
            <Button variant="primary" size="sm" icon={<RefreshCw size={14} className={refreshBusy ? 'animate-spin' : ''} />} loading={refreshBusy} onClick={() => void refreshAll(true)}>
              {refreshBusy ? 'در حال دریافت…' : 'به‌روزرسانی اجباری'}
            </Button>
          }
        />
        <dl className="grid gap-3 text-[12.5px] sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-paper-line bg-paper-soft/70 p-3">
            <dt className="text-[11.5px] text-ink-400">آخرین روز معاملاتی بازار</dt>
            <dd className="num mt-1 font-bold text-ink-900">{status.lastMarketDate ? formatJalaliLong(status.lastMarketDate) : 'نامشخص'}</dd>
          </div>
          <div className="rounded-2xl border border-paper-line bg-paper-soft/70 p-3">
            <dt className="text-[11.5px] text-ink-400">آخرین دریافت موفق</dt>
            <dd className="num mt-1 font-bold text-ink-900">{status.fetchedAt ? formatDateTimeTehran(status.fetchedAt) : 'هنوز انجام نشده'}</dd>
          </div>
          <div className="rounded-2xl border border-paper-line bg-paper-soft/70 p-3">
            <dt className="text-[11.5px] text-ink-400">منبع داده</dt>
            <dd className="mt-1 font-bold text-ink-900">TSETMC (سرویس عمومی CDN)</dd>
          </div>
          <div className="rounded-2xl border border-paper-line bg-paper-soft/70 p-3">
            <dt className="text-[11.5px] text-ink-400">نمادهای تحت پیگیری</dt>
            <dd className="num mt-1 font-bold text-ink-900">{formatQuantity(String(model.assets.length))} نماد</dd>
          </div>
        </dl>

        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {MARKET_INDICES.map((idx) => {
            const st = status.indexStatus[idx.code];
            return (
              <div key={idx.code} className="flex items-center justify-between gap-2 rounded-xl border border-paper-line bg-white px-3 py-2 text-[12px]">
                <span className="text-ink-700">{idx.name}</span>
                {st && st.count > 0 ? (
                  <span className="num text-ink-500">
                    تا {formatJalaliLong(st.lastDate)} · {formatQuantity(String(st.count))} روز
                  </span>
                ) : (
                  <Badge tone="warn">دریافت نشده</Badge>
                )}
              </div>
            );
          })}
        </div>

        {refreshBusy && progress ? (
          <Notice tone="info" className="mt-3">
            <RefreshCw size={14} className="mt-1 shrink-0 animate-spin" />
            <span>در حال دریافت داده از TSETMC… این عملیات ممکن است برای نمادهای زیاد چند دقیقه طول بکشد؛ می‌توانید صفحه را باز نگه دارید.</span>
          </Notice>
        ) : null}

        {status.lastError ? (
          <Notice tone="warning" className="mt-3">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <span>
              آخرین تلاش به‌روزرسانی با خطا مواجه شد: <span className="font-semibold">{status.lastError}</span> — آخرین قیمت‌های معتبر ذخیره‌شده همچنان نمایش داده می‌شوند و به‌عنوان قیمت به‌روز علامت نمی‌خورند.
            </span>
          </Notice>
        ) : null}

        {lastOutcome && !refreshBusy ? (
          <p className="mt-3 text-[11.5px] leading-5 text-ink-400">
            آخرین عملیات: {formatQuantity(String(lastOutcome.refreshedAssets))} نماد به‌روزرسانی شد، {formatQuantity(String(lastOutcome.savedRows))} ردیف قیمت ذخیره شد
            {lastOutcome.errors.length > 0 ? ` · ${toPersianDigits(String(lastOutcome.errors.length))} مورد دریافت نشد (${lastOutcome.errors[0]})` : ''}.
          </p>
        ) : null}

        <Divider className="my-4" />
        <ul className="list-disc space-y-1.5 pr-4 text-[11.5px] leading-6 text-ink-500">
          <li>قیمت هر نماد با تاریخ و ساعت دریافت ذخیره می‌شود؛ قیمتی که مربوط به آخرین روز معاملاتی نیست «قدیمی» علامت می‌خورد و قیمت به‌روز محسوب نمی‌شود.</li>
          <li>اگر اینترنت قطع باشد، فقط داده‌های ذخیره‌شده نمایش داده می‌شوند و هیچ درخواستی ارسال نمی‌شود.</li>
          <li>
            این سرویس یک API عمومی و غیررسمی TSETMC است (<span dir="ltr" className="font-mono text-[10.5px]">{TSETMC_BASE_URL}</span>) و ممکن است موقتاً در دسترس نباشد یا ساختار آن تغییر کند؛ در آن صورت آخرین دادهٔ معتبر حفظ می‌شود.
          </li>
        </ul>
      </Card>

      {/* پشتیبان‌گیری */}
      <Card className="p-4 sm:p-5">
        <SectionHeader title="پشتیبان‌گیری و خروجی" subtitle="داده‌ها فقط در همین مرورگر ذخیره می‌شوند؛ برای نگهداری بلندمدت یا انتقال به دستگاه دیگر، فایل پشتیبان بگیرید." icon={<Download size={17} />} />
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col rounded-2xl border border-paper-line bg-paper-soft/70 p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-ink-900 text-brass-300">
                <FileSpreadsheet size={19} />
              </span>
              <div>
                <div className="text-[13.5px] font-bold text-ink-900">خروجی Excel (۷ شیت)</div>
                <div className="text-[11.5px] text-ink-400">Portfolio · Assets · Transactions · Cash Transactions · Daily History · Market Data · Corporate Actions</div>
              </div>
            </div>
            <p className="mt-2.5 flex-1 text-[12px] leading-6 text-ink-500">
              همهٔ مقادیر اعشاری به‌صورت متن با دقت کامل ذخیره می‌شوند تا گرد کردن Excel محاسبات را به هم نزند. قابل مشاهده در Excel و قابل بازیابی در همین برنامه.
            </p>
            <Button className="mt-3 self-start" variant="primary" icon={<Download size={15} />} loading={exportingExcel} onClick={() => void handleExcelExport()}>
              دانلود فایل Excel
            </Button>
          </div>
          <div className="flex flex-col rounded-2xl border border-paper-line bg-paper-soft/70 p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brass-500 text-ink-950">
                <FileJson size={19} />
              </span>
              <div>
                <div className="text-[13.5px] font-bold text-ink-900">پشتیبان کامل JSON</div>
                <div className="text-[11.5px] text-ink-400">شامل همهٔ جداول + تاریخچهٔ شاخص‌ها + تعدیل قیمت‌ها + تنظیمات</div>
              </div>
            </div>
            <p className="mt-2.5 flex-1 text-[12px] leading-6 text-ink-500">
              نسخهٔ کامل‌تری از خروجی Excel است و برای انتقال یا بازگردانی کامل پرتفوی توصیه می‌شود. ساختار: <span dir="ltr" className="font-mono text-[10.5px]">ragir-portfolio-backup v1</span>
            </p>
            <Button className="mt-3 self-start" variant="secondary" icon={<Download size={15} />} loading={exportingJson} onClick={() => void handleJsonExport()}>
              دانلود پشتیبان JSON
            </Button>
          </div>
        </div>
        {lastExport ? (
          <Notice tone="success" className="mt-3">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
            <span>{lastExport}</span>
          </Notice>
        ) : null}
      </Card>

      {/* بازیابی */}
      <Card className="p-4 sm:p-5">
        <SectionHeader title="بازیابی از فایل پشتیبان" subtitle="فایل Excel یا JSON را انتخاب کنید؛ ابتدا ساختار و اعتبار داده‌ها بررسی می‌شود و هیچ چیزی تا تأیید نهایی شما تغییر نمی‌کند." icon={<Upload size={17} />} />
        <input ref={backupInputRef} type="file" accept=".xlsx,.json,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => void handleBackupFile(e)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<FileUp size={15} />} loading={parsingBackup} onClick={() => backupInputRef.current?.click()}>
            {parsingBackup ? 'در حال بررسی فایل…' : 'انتخاب فایل پشتیبان (xlsx / json)'}
          </Button>
          <span className="text-[11.5px] text-ink-400">حداکثر حجم پیشنهادی: ۲۰ مگابایت</span>
        </div>

        {backupStats && !pendingBackup && backupErrors.length > 0 ? (
          <p className="mt-3 text-[11.5px] text-ink-500">
            آمار فایل: {formatQuantity(String(backupStats.transactions ?? 0))} معامله، {formatQuantity(String(backupStats.cashTransactions ?? 0))} گردش نقدی، {formatQuantity(String(backupStats.assets ?? 0))} دارایی، {formatQuantity(String(backupStats.dailyHistory ?? 0))} Snapshot.
          </p>
        ) : null}

        {backupErrors.length > 0 ? (
          <Notice tone="danger" className="mt-3">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold">فایل پشتیبان معتبر نیست و هیچ داده‌ای تغییر نکرد. ({toPersianDigits(String(backupErrors.length))} خطا)</div>
              <ul className="mt-1 list-disc space-y-0.5 pr-4 text-[12px]">
                {backupErrors.slice(0, 8).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
              {backupErrors.length > 8 ? <div className="mt-1 text-[11.5px]">و {toPersianDigits(String(backupErrors.length - 8))} خطای دیگر…</div> : null}
            </div>
          </Notice>
        ) : null}

        {backupWarnings.length > 0 ? (
          <Notice tone="warning" className="mt-3">
            <AlertTriangle size={15} className="mt-0.5 shrink-0" />
            <ul className="list-disc space-y-0.5 pr-4 text-[12px]">
              {backupWarnings.slice(0, 6).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
              {backupWarnings.length > 6 ? <li>و {toPersianDigits(String(backupWarnings.length - 6))} هشدار دیگر…</li> : null}
            </ul>
          </Notice>
        ) : null}

        {pendingBackup ? (
          <div className="mt-3 rounded-2xl border border-gain/30 bg-gain-soft/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[13px] font-bold text-gain-strong">
                <CheckCircle2 size={16} />
                فایل «{pendingBackup.fileName}» معتبر است
              </div>
              <Badge tone="gain">{pendingBackup.kind === 'json' ? 'پشتیبان کامل JSON' : 'Excel ۷ شیتی'}</Badge>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ['دارایی‌ها', pendingBackup.stats.assets ?? 0],
                ['معاملات', pendingBackup.stats.transactions ?? 0],
                ['گردش نقدی', pendingBackup.stats.cashTransactions ?? 0],
                ['رویداد شرکتی', pendingBackup.stats.corporateActions ?? 0],
                ['تاریخچهٔ روزانه', pendingBackup.stats.dailyHistory ?? 0],
                ['قیمت‌های بازار', pendingBackup.stats.marketData ?? 0],
                ['شاخص‌ها', pendingBackup.stats.indexData ?? 0],
                ['تعدیل قیمت', pendingBackup.stats.priceAdjustments ?? 0],
              ].map(([label, n]) => (
                <div key={String(label)} className="rounded-xl bg-white/80 px-3 py-2">
                  <div className="text-[11px] text-ink-400">{label}</div>
                  <div className="num text-[15px] font-bold text-ink-900">{formatQuantity(String(n))}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" icon={<Database size={15} />} onClick={() => setConfirmBackupOpen(true)}>
                بازیابی و جایگزینی داده‌های فعلی
              </Button>
              <Button variant="ghost" onClick={() => { setPendingBackup(null); setBackupStats(null); setBackupWarnings([]); setBackupErrors([]); }}>
                انصراف
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* ورود قیمت از فایل بازار */}
      <Card className="p-4 sm:p-5">
        <SectionHeader
          title="ورود قیمت از فایل اطلاعات بازار"
          subtitle="اگر دریافت مستقیم از TSETMC ممکن نبود، قیمت‌های پایانی را از فایل CSV وارد کنید. تاریخ می‌تواند شمسی (۱۴۰۵/۰۹/۲۸) یا میلادی باشد؛ قیمت‌ها به ریال هستند."
          icon={<FileSpreadsheet size={17} />}
          action={
            <Button variant="ghost" size="sm" icon={<Download size={14} />} onClick={() => downloadText('\uFEFF' + MARKET_PRICE_CSV_TEMPLATE, 'market-prices-template.csv', 'text/csv;charset=utf-8')}>
              دانلود قالب CSV
            </Button>
          }
        />
        <input ref={csvInputRef} type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => void handleCsvFile(e)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<FileUp size={15} />} loading={csvParsing} onClick={() => csvInputRef.current?.click()}>
            {csvParsing ? 'در حال بررسی فایل…' : 'انتخاب فایل CSV قیمت‌ها'}
          </Button>
          <span className="text-[11.5px] text-ink-400">ستون‌ها: symbol, date, closingPriceRial, lastPriceRial (اختیاری) — نماد باید از نمادهای ثبت‌شده در برنامه باشد.</span>
        </div>

        {csvErrors.length > 0 ? (
          <Notice tone="danger" className="mt-3">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold">فایل قیمت‌ها پذیرفته نشد؛ هیچ داده‌ای ذخیره نکردیم.</div>
              <ul className="mt-1 list-disc space-y-0.5 pr-4 text-[12px]">
                {csvErrors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </div>
          </Notice>
        ) : null}

        {pendingCsv ? (
          <div className="mt-3 rounded-2xl border border-paper-line bg-white p-4">
            <p className="text-[12.5px] text-ink-700">
              فایل «{pendingCsv.fileName}»: <span className="num font-bold">{formatQuantity(String(pendingCsv.matchedRows))}</span> قیمت برای{' '}
              <span className="num font-bold">{formatQuantity(String(new Set(pendingCsv.prices.map((p) => p.assetId)).size))}</span> نماد شناسایی شد. قیمت‌های موجود برای همان نماد و همان تاریخ بازنویسی می‌شوند و تاریخچه بازمحاسبه خواهد شد.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="primary" icon={<Database size={15} />} loading={csvImporting} onClick={() => void handleCsvApply()}>
                ذخیرهٔ قیمت‌ها ({formatQuantity(String(pendingCsv.matchedRows))} ردیف)
              </Button>
              <Button variant="ghost" onClick={() => setPendingCsv(null)}>
                انصراف
              </Button>
            </div>
          </div>
        ) : null}
      </Card>

      {/* داده‌های محلی */}
      <Card className="p-4 sm:p-5">
        <SectionHeader title="داده‌های محلی" subtitle="همهٔ اطلاعات در IndexedDB همین مرورگر ذخیره می‌شود و به هیچ سروری ارسال نمی‌شود." icon={<Database size={17} />} />
        {counts ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {Object.entries(TABLE_LABELS).map(([key, label]) => (
              <div key={key} className="rounded-xl border border-paper-line bg-paper-soft/70 px-3 py-2.5">
                <div className="text-[11px] text-ink-400">{label}</div>
                <div className="num mt-0.5 text-[16px] font-bold text-ink-900">{formatQuantity(String(counts[key] ?? 0))}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-ink-400">در حال شمارش…</p>
        )}

        <Divider className="my-4" />

        <div className="flex flex-col gap-3 rounded-2xl border border-loss/25 bg-loss-soft/50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[13.5px] font-bold text-loss-strong">
              <Trash2 size={16} />
              حذف تمام داده‌های محلی
            </div>
            <p className="mt-1 text-[12px] leading-6 text-ink-600">
              همهٔ پرتفوی‌ها، معاملات، گردش‌های نقدی، رویدادهای شرکتی، قیمت‌ها، تاریخچهٔ روزانه و تنظیمات از این مرورگر پاک می‌شود. <span className="font-semibold">این عملیات بازگشت‌پذیر نیست</span>؛ پیش از حذف، فایل پشتیبان بگیرید.
            </p>
          </div>
          <Button variant="danger" icon={<Trash2 size={15} />} disabled={!hasAnyData && !(counts && (counts.marketData ?? 0) > 0)} onClick={() => { setConfirmText(''); setConfirmClear(true); }}>
            حذف داده‌های محلی
          </Button>
        </div>
      </Card>

      {/* درباره و محدودیت‌ها */}
      <Card className="p-4 sm:p-5">
        <SectionHeader title="درباره و محدودیت‌های نسخهٔ ۱" subtitle={`${APP_NAME} · نسخهٔ ${toPersianDigits(APP_VERSION)} · هیچ ثبت‌نام یا سروری وجود ندارد`} icon={<Info size={17} />} />
        <ul className="space-y-2.5 text-[12px] leading-6 text-ink-600">
          {[
            ['قیمت‌ها و تاریخچهٔ شاخص‌ها', 'از سرویس عمومی CDN تی‌اس‌ای‌تی‌ام‌سی (TSETMC) دریافت می‌شود. این سرویس رسمی تضمین‌شده نیست؛ در صورت خطا، آخرین دادهٔ معتبر ذخیره‌شده با برچسب تاریخ نمایش داده می‌شود.'],
            ['رویدادهای شرکتی', 'افزایش سرمایه، سهام جایزه، سود نقدی، تجزیه/ادغام و تغییر نماد به‌صورت خودکار از منبع رسمی دریافت نمی‌شود و در نسخهٔ ۱ به‌صورت دستی ثبت می‌شود.'],
            ['ارزش خالص دارایی (NAV) صندوق‌ها', 'منبع پایدار و قابل اتکایی در سرویس‌های عمومی در دسترس نبود؛ بنابراین NAV نمایش داده نمی‌شود و به‌جای آن «در دسترس نیست» نوشته می‌شود. قیمت پایانی صندوق‌ها از معاملات بازار گرفته می‌شود.'],
            ['شفافیت قیمت', 'هر قیمت با تاریخ و ساعت دریافت و منبع آن (TSETMC، دستی، فایل) ذخیره می‌شود؛ قیمت متعلق به روزهای گذشته «قدیمی» علامت می‌خورد.'],
            ['محاسبات', 'همهٔ محاسبات مالی با عدد اعشاری دقیق (Decimal) در موتور مالی مستقل انجام می‌شود؛ UI فقط نمایش می‌دهد. TWR و XIRR در صورت نبود دادهٔ کافی عدد نمایش نمی‌دهند.'],
          ].map(([title, body]) => (
            <li key={title} className="flex gap-2.5">
              <span className="mt-2 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brass-500" />
              <span>
                <span className="font-bold text-ink-800">{title}: </span>
                {body}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      {/* تأیید بازیابی */}
      <ConfirmDialog
        open={confirmBackupOpen && !!pendingBackup}
        title="جایگزینی داده‌های فعلی با فایل پشتیبان؟"
        message={
          <>
            با تأیید، <span className="font-bold">تمام داده‌های فعلی این مرورگر</span> (شامل پرتفوی، معاملات، گردش‌های نقدی، رویدادهای شرکتی، قیمت‌ها و تاریخچه) پاک و با محتوای فایل «{pendingBackup?.fileName}» جایگزین می‌شود. این عملیات در یک تراکنش اتمیک انجام می‌شود؛ اگر خطایی رخ دهد داده‌های قبلی دست‌نخورده می‌مانند.
            <span className="mt-2 block rounded-xl bg-brass-50 px-3 py-2 text-[12px] text-brass-900">اگر از داده‌های فعلی پشتیبان نگرفته‌اید، ابتدا انصراف دهید و از بخش «پشتیبان‌گیری» فایل بگیرید.</span>
          </>
        }
        confirmLabel="بله، جایگزین کن"
        cancelLabel="انصراف"
        tone="brass"
        busy={importing}
        onCancel={() => setConfirmBackupOpen(false)}
        onConfirm={() => void handleConfirmImport()}
      />

      {/* تأیید حذف */}
      <ConfirmDialog
        open={confirmClear}
        title="حذف تمام داده‌های محلی"
        message={
          <>
            این عملیات همهٔ اطلاعات پرتفوی شما را از حافظهٔ این مرورگر برای همیشه حذف می‌کند و قابل بازگشت نیست. برای اطمینان، عبارت <span className="rounded-md bg-ink-900 px-2 py-0.5 font-bold text-paper">حذف</span> را در کادر زیر بنویسید.
            <TextInput className={cn('mt-3')} value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="حذف" aria-label="عبارت تأیید حذف" autoFocus />
          </>
        }
        confirmLabel="حذف کامل داده‌ها"
        cancelLabel="انصراف"
        tone="danger"
        busy={clearing}
        onCancel={() => { if (!clearing) { setConfirmClear(false); setConfirmText(''); } }}
        onConfirm={() => { if (clearReady) void handleClear(); }}
      />
    </div>
  );
}
