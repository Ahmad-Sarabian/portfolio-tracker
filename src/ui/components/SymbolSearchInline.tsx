import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ExternalLink, Search } from 'lucide-react';
import { searchSymbols } from '@/services/marketData/marketService';
import type { TsetmcSearchItem } from '@/services/marketData/tsetmc';
import { ASSET_TYPE_LABELS } from '@/core/constants';
import { cn } from '../cn';
import { Badge, Spinner, TextInput } from './primitives';

/**
 * جست‌وجوی زندهٔ نماد در TSETMC با تأخیر کوتاه (debounce) و لغو درخواست‌های قبلی.
 * منبع داده فقط سرویس عمومی TSETMC است؛ در صورت قطع اینترنت پیام روشن نمایش داده می‌شود.
 */
export function SymbolSearchInline({
  onPick,
  pickLabel = 'افزودن',
  existingInstrumentIds,
  existingLabel,
  pickableExistingStates,
  autoFocus,
}: {
  onPick: (item: TsetmcSearchItem) => void | Promise<void>;
  pickLabel?: string;
  /** نمادهایی که قبلاً افزوده شده‌اند (instrumentId → وضعیت) */
  existingInstrumentIds?: Map<string, 'portfolio' | 'benchmark'>;
  existingLabel?: (state: 'portfolio' | 'benchmark') => string;
  /**
   * وضعیت‌هایی از نمادهای موجود که با وجود نمایش برچسب وضعیت، دکمهٔ انتخاب هم داشته باشند
   * (مثلاً «portfolio» در حالت افزودن نماد مقایسه تا نماد داخل پرتفوی هم قابل انتخاب باشد).
   */
  pickableExistingStates?: ReadonlyArray<'portfolio' | 'benchmark'>;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<TsetmcSearchItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const q = query.trim();
    abortRef.current?.abort();
    if (q.length < 2) {
      setItems(null);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(async () => {
      const res = await searchSymbols(q, controller.signal);
      if (controller.signal.aborted) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.error ?? 'جست‌وجو ناموفق بود.');
        setItems([]);
      } else {
        setItems(res.items);
      }
    }, 380);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const handlePick = async (item: TsetmcSearchItem) => {
    setBusyId(item.instrumentId);
    try {
      await onPick(item);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <div className="relative">
        <TextInput
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="نام یا نماد را جست‌وجو کنید (مثلاً فولاد، اهرم، عیار)"
          className="pl-10"
          aria-label="جست‌وجوی نماد"
        />
        <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <span className="text-ink-400">جست‌وجوی سریع:</span>
        {[
          { label: 'طلا', q: 'طلا' },
          { label: 'نقره', q: 'نقره' },
          { label: 'همهٔ صندوق‌های کالایی', q: 'کالای' },
        ].map((c) => (
          <button
            key={c.label}
            type="button"
            onClick={() => setQuery(c.q)}
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors',
              query.trim() === c.q ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-600 hover:border-ink-300 hover:text-ink-900',
            )}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 flex items-center gap-1 text-[11.5px] text-ink-400">
        <ExternalLink size={12} />
        منبع اطلاعات نمادها و قیمت‌ها: سرویس عمومی TSETMC (حداقل ۲ نویسه وارد کنید) — شامل سهام، صندوق‌های سرمایه‌گذاری و صندوق‌های کالایی طلا و نقره
      </p>

      {loading ? (
        <div className="mt-4 flex items-center justify-center gap-2 py-6 text-[12.5px] text-ink-500">
          <Spinner size={16} /> در حال جست‌وجو در TSETMC…
        </div>
      ) : null}

      {error && !loading ? (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-brass-300 bg-brass-50 px-3.5 py-2.5 text-[12.5px] leading-6 text-brass-900">
          <AlertCircle size={15} className="mt-1 shrink-0" />
          <span>
            {error}
            <span className="mt-1 block text-[11.5px] text-brass-800/80">جست‌وجوی نماد به اینترنت نیاز دارد؛ نمادهای قبلاً افزوده‌شده در حالت آفلاین قابل مدیریت‌اند.</span>
          </span>
        </div>
      ) : null}

      {items && items.length === 0 && !loading && !error ? (
        <div className="mt-4 rounded-xl border border-dashed border-paper-line px-4 py-6 text-center text-[12.5px] text-ink-500">
          نمادی با این عبارت در سرویس TSETMC یافت نشد. املای نماد را بررسی کنید (مثلاً «فولاد»، «خودرو»، «اهرم» یا برای صندوق‌های کالایی «طلا» و «نقره»).
        </div>
      ) : null}

      {items && items.length > 0 && !loading ? (
        <ul className="mt-3 divide-y divide-paper-line/70 overflow-hidden rounded-2xl border border-paper-line bg-white">
          {items.map((item) => {
            const existing = existingInstrumentIds?.get(item.instrumentId);
            const canPick = !existing || (pickableExistingStates?.includes(existing) ?? false);
            const busy = busyId === item.instrumentId;
            return (
              <li key={item.instrumentId} className="flex items-center gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-ink-900">{item.symbol}</span>
                    <Badge tone={item.assetType === 'fund' ? 'brass' : 'neutral'}>{ASSET_TYPE_LABELS[item.assetType]}</Badge>
                  </div>
                  <div className="truncate text-[12px] text-ink-500">{item.name}</div>
                  <div className="text-[11px] text-ink-400">
                    {item.market}
                    {item.board && item.board !== item.market ? ` — ${item.board}` : ''}
                  </div>
                </div>
                {existing ? (
                  <span className={cn('shrink-0 text-[12px] font-medium', existing === 'portfolio' ? 'text-gain' : 'text-ink-400')}>
                    {existingLabel ? existingLabel(existing) : existing === 'portfolio' ? 'در پرتفوی' : 'در مقایسه'}
                  </span>
                ) : null}
                {canPick ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handlePick(item)}
                    className="btn inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-ink-900 bg-ink-900 px-3.5 text-[12.5px] font-medium text-paper transition hover:bg-ink-800 disabled:opacity-60"
                  >
                    {busy ? <Spinner size={14} className="text-paper" /> : null}
                    {pickLabel}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
