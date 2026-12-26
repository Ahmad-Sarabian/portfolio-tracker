import { MARKET_INDICES, TSETMC_BASE_URL } from '@/core/constants';
import { Dec, decToString } from '@/core/decimal';
import { compactToIso } from '@/core/calendar';
import type { AssetType } from '@/core/types';

/**
 * کلاینت دادهٔ عمومی بازار سرمایهٔ ایران (TSETMC CDN).
 *  - تمام درخواست‌ها مستقیم از مرورگر کاربر انجام می‌شود؛ هیچ بک‌اند یا پراکسی واسطی وجود ندارد.
 *  - سرویس‌های cdn.tsetmc.com هدر Access-Control-Allow-Origin: * برمی‌گردانند و از مرورگر قابل فراخوانی‌اند.
 *  - این سرویس‌ها غیررسمی/عمومی هستند؛ خطاها (قطعی اینترنت، 5xx، محدودیت موقت) مدیریت و به کاربر گزارش می‌شوند
 *    و در صورت شکست، داده‌های قبلی ذخیره‌شده دست‌نخورده می‌مانند.
 */

export type TsetmcErrorKind = 'offline' | 'timeout' | 'http' | 'parse' | 'not_found' | 'unexpected';

export class TsetmcError extends Error {
  kind: TsetmcErrorKind;
  status?: number;
  constructor(kind: TsetmcErrorKind, message: string, status?: number) {
    super(message);
    this.name = 'TsetmcError';
    this.kind = kind;
    this.status = status;
  }
}

export function friendlyMarketError(e: unknown): string {
  if (e instanceof TsetmcError) {
    switch (e.kind) {
      case 'offline':
        return 'اتصال اینترنت برقرار نیست؛ قیمت‌های ذخیره‌شده قبلی قابل مشاهده و استفاده هستند.';
      case 'timeout':
        return 'سرویس TSETMC در زمان مجاز پاسخ نداد. لطفاً کمی بعد دوباره تلاش کنید.';
      case 'not_found':
        return 'نماد در سرویس TSETMC یافت نشد.';
      case 'http':
        return `سرویس TSETMC با خطای ${e.status ?? ''} پاسخ داد. داده‌های قبلی دست‌نخورده ماندند.`;
      case 'parse':
        return 'پاسخ سرویس TSETMC قابل تفسیر نبود (ساختار داده تغییر کرده است؟).';
      default:
        return e.message || 'خطای غیرمنتظره در دریافت دادهٔ بازار.';
    }
  }
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) {
    return 'اتصال به سرویس TSETMC برقرار نشد؛ ممکن است اینترنت قطع باشد یا سرویس در دسترس نباشد.';
  }
  return e instanceof Error ? e.message : 'خطای غیرمنتظره در دریافت دادهٔ بازار.';
}

const DEFAULT_TIMEOUT_MS = 15_000;
const HISTORY_TIMEOUT_MS = 30_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function fetchJson<T>(path: string, opts: { timeoutMs?: number; retries?: number; signal?: AbortSignal } = {}): Promise<T> {
  if (isOffline()) throw new TsetmcError('offline', 'offline');
  const url = `${TSETMC_BASE_URL}${path}`;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? 2;
  let lastError: TsetmcError | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw new TsetmcError('unexpected', 'عملیات لغو شد.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    opts.signal?.addEventListener('abort', onParentAbort, { once: true });
    try {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json, text/plain, */*' },
          signal: controller.signal,
          cache: 'no-store',
        });
      } catch (e) {
        if (controller.signal.aborted && !opts.signal?.aborted) {
          lastError = new TsetmcError('timeout', 'timeout');
        } else {
          lastError = new TsetmcError('offline', e instanceof Error ? e.message : 'network');
        }
        if (attempt < retries) {
          await sleep(700 * (attempt + 1));
          continue;
        }
        throw lastError;
      }
      if (res.status === 404 || res.status === 400) {
        throw new TsetmcError('not_found', 'not found', res.status);
      }
      if (!res.ok) {
        lastError = new TsetmcError('http', `HTTP ${res.status}`, res.status);
        // 5xx معمولاً موقتی است؛ 4xx (به‌جز ۴۰۴) تلاش دوباره ندارد
        if (res.status >= 500 && attempt < retries) {
          await sleep(800 * (attempt + 1));
          continue;
        }
        if (res.status === 403 || res.status === 429) throw lastError;
        throw lastError;
      }
      const text = await res.text();
      if (!text || text.trim() === '') {
        throw new TsetmcError('parse', 'empty response');
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new TsetmcError('parse', 'invalid json');
      }
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onParentAbort);
    }
  }
  throw lastError ?? new TsetmcError('unexpected', 'unknown');
}

function toDecString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  try {
    const d = Dec(String(num));
    if (!d.isFinite()) return null;
    return decToString(d);
  } catch {
    return null;
  }
}

function positiveDecString(value: unknown): string | null {
  const s = toDecString(value);
  if (s === null) return null;
  const d = Dec(s);
  return d.greaterThan(0) ? s : null;
}

/* ------------------------------------------------------------------ */
/*                              Search                                */
/* ------------------------------------------------------------------ */

export interface TsetmcSearchItem {
  instrumentId: string;
  symbol: string;
  name: string;
  assetType: AssetType;
  market: string;
  board: string;
  flow: number;
}

interface RawSearchItem {
  insCode?: string | number;
  lVal18AFC?: string;
  lVal30?: string;
  flow?: number;
  flowTitle?: string;
  cgrValCotTitle?: string;
}

const EXCLUDED_BOARD_RE = /مشتقه|اختیار|اوراق|بدهی|آتی|انرژی|کالا|حق تقدم/i;

/**
 * صندوق‌های کالایی قابل معامله (طلا، نقره و ...) در TSETMC با flow=7 و برد «صندوق های کالایی» برمی‌گردند.
 * flow=7 همچنین اقلام بورس کالا (پسته، ذرت، زعفران، اوراق سلف و ...) را شامل می‌شود که نماد قابل معامله در بورس نیستند
 * و باید کنار گذاشته شوند؛ بنابراین فقط اقلام برد «صندوق های کالایی» پذیرفته می‌شوند.
 */
export const COMMODITY_FUND_BOARD_RE = /صندوق\s*های\s*کالایی/;
const COMMODITY_NON_FUND_RE = /مشتقه|اختیار|اوراق|سلف|بدهی|حق تقدم/i;

/** یکسان‌سازی حروف عربی/فارسی و فاصله‌ها برای مقایسهٔ نام و نماد */
export function normalizeFaText(input: string): string {
  return input
    .replace(/ك/g, 'ک')
    .replace(/[يى]/g, 'ی')
    .replace(/[\u200c\u200f\u200e]/g, ' ')
    .replace(/[\u064b-\u065f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** آیا این قلم نتیجهٔ جست‌وجو یک صندوق کالایی قابل معامله است؟ */
function isCommodityFundItem(flow: number, board: string): boolean {
  return flow === 7 && COMMODITY_FUND_BOARD_RE.test(board);
}

export function classifySearchItem(item: RawSearchItem): TsetmcSearchItem | null {
  const insCode = item.insCode !== undefined && item.insCode !== null ? String(item.insCode).trim() : '';
  const symbol = (item.lVal18AFC ?? '').trim();
  const name = (item.lVal30 ?? '').trim();
  const flow = Number(item.flow ?? 0);
  const flowTitle = (item.flowTitle ?? '').trim();
  const board = (item.cgrValCotTitle ?? '').trim();
  if (!insCode || !/^\d+$/.test(insCode) || !symbol || !name) return null;
  if (flow !== 1 && flow !== 2 && flow !== 7) return null;
  const commodityFund = isCommodityFundItem(flow, board);
  if (flow === 7 && !commodityFund) return null; // اقلام بورس کالا (کالای فیزیکی، اوراق سلف و ...) قابل افزودن به پرتفوی نیستند
  if (commodityFund) {
    // گواهی/سلف/اوراق داخل برد نباید به‌عنوان صندوق پذیرفته شوند و نام باید «صندوق» باشد
    if (COMMODITY_NON_FUND_RE.test(board) || COMMODITY_NON_FUND_RE.test(flowTitle) || COMMODITY_NON_FUND_RE.test(name)) return null;
    if (!/صندوق/.test(name) && !/صندوق/.test(board)) return null;
  } else if (EXCLUDED_BOARD_RE.test(board) || EXCLUDED_BOARD_RE.test(flowTitle) || EXCLUDED_BOARD_RE.test(name)) {
    return null;
  }
  // حق تقدم سهام معمولاً با «ح .» در نام کامل مشخص می‌شود و نماد جداگانه دارد
  if (/^ح\s*\./.test(name) || /^ح\s*\./.test(symbol)) return null;
  const isFund = commodityFund || /صندوق|ETF|قابل معامله/i.test(name) || /صندوق/i.test(board);
  return {
    instrumentId: insCode,
    symbol,
    name,
    assetType: isFund ? 'fund' : 'stock',
    // برای صندوق‌های کالایی flowTitle خالی است؛ نام برد (صندوق های کالایی) به‌عنوان بازار نمایش داده می‌شود
    market: commodityFund ? board || 'صندوق‌های کالایی' : flowTitle || (flow === 1 ? 'بازار بورس' : 'بازار فرابورس'),
    board,
    flow,
  };
}

/** تبدیل پاسخ خام جست‌وجو به فهرست یکتای قابل استفاده */
function mapSearchResults(list: RawSearchItem[]): TsetmcSearchItem[] {
  const seen = new Set<string>();
  const out: TsetmcSearchItem[] = [];
  for (const raw of list) {
    const item = classifySearchItem(raw);
    if (!item || seen.has(item.instrumentId)) continue;
    seen.add(item.instrumentId);
    out.push(item);
  }
  return out;
}

async function fetchRawSearch(query: string, signal?: AbortSignal): Promise<RawSearchItem[]> {
  const data = await fetchJson<{ instrumentSearch?: RawSearchItem[] }>(
    `/Instrument/GetInstrumentSearch/${encodeURIComponent(query)}`,
    { signal, retries: 1 },
  );
  return Array.isArray(data.instrumentSearch) ? data.instrumentSearch : [];
}

const COMMODITY_LOOKUP_QUERY = 'کالای';

/**
 * جست‌وجوی نماد در TSETMC.
 * علاوه بر نتایج مستقیم، برای عبارت‌های «نقره» و «طلا» صندوق‌های کالایی مرتبط را هم از فهرست صندوق‌های کالایی اضافه می‌کند،
 * چون برخی از این صندوق‌ها (مثلاً نقران، نقراط، کهربا) در نام یا نماد خود واژهٔ «نقره» یا «طلا» را ندارند.
 */
export async function searchInstruments(query: string, signal?: AbortSignal): Promise<TsetmcSearchItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const mainRaw = await fetchRawSearch(q, signal);
  let out = mapSearchResults(mainRaw);

  const qFa = normalizeFaText(q).replace(/\s+/g, '');
  const wantsSilver = /نقر/.test(qFa);
  const wantsGold = !wantsSilver && /طلا|گلد/.test(qFa);
  if (wantsSilver || wantsGold) {
    try {
      const extra = mapSearchResults(await fetchRawSearch(COMMODITY_LOOKUP_QUERY, signal));
      const seen = new Set(out.map((it) => it.instrumentId));
      for (const it of extra) {
        if (seen.has(it.instrumentId) || !isCommodityFundItem(it.flow, it.board)) continue;
        const hay = normalizeFaText(`${it.symbol} ${it.name}`);
        const relevant = wantsSilver ? /نقر/.test(hay) : /طلا|گلد/.test(hay);
        if (!relevant) continue;
        seen.add(it.instrumentId);
        out.push(it);
      }
    } catch {
      // اگر جست‌وجوی تکمیلی ناموفق بود، نتایج اصلی جست‌وجو دست‌نخورده برمی‌گردند.
    }
  }

  const qNorm = normalizeFaText(q).replace(/\s+/g, '');
  const score = (it: TsetmcSearchItem) => {
    const s = normalizeFaText(it.symbol).replace(/\s+/g, '');
    const n = normalizeFaText(it.name).replace(/\s+/g, '');
    if (s === qNorm) return 0;
    if (s.startsWith(qNorm)) return 1;
    if (n.startsWith(qNorm)) return 2;
    if (s.includes(qNorm) || n.includes(qNorm)) return 3;
    return 4;
  };
  out.sort((a, b) => score(a) - score(b) || a.symbol.localeCompare(b.symbol, 'fa'));
  return out;
}

/* ------------------------------------------------------------------ */
/*                              Quotes                                */
/* ------------------------------------------------------------------ */

export interface TsetmcQuote {
  instrumentId: string;
  /** تاریخ دادهٔ قیمت (ISO میلادی) */
  date: string;
  closingPrice: string;
  lastPrice: string;
  previousClose: string | null;
  state: string | null;
  symbol: string | null;
  name: string | null;
}

interface RawClosingInfo {
  closingPriceInfo?: {
    dEven?: number;
    finalLastDate?: number;
    pClosing?: number;
    pDrCotVal?: number;
    priceYesterday?: number;
    instrumentState?: { lVal18AFC?: string; lVal30?: string; cEtavalTitle?: string; flow?: number } | null;
  } | null;
}

/** قیمت پایانی و آخرین قیمت معاملهٔ نماد (برای ارزش‌گذاری، قیمت پایانی ملاک است) */
export async function getClosingPriceInfo(instrumentId: string, signal?: AbortSignal): Promise<TsetmcQuote | null> {
  const data = await fetchJson<RawClosingInfo>(`/ClosingPrice/GetClosingPriceInfo/${encodeURIComponent(instrumentId)}`, { signal });
  const info = data.closingPriceInfo;
  if (!info) return null;
  const iso = compactToIso(info.dEven && info.dEven > 0 ? info.dEven : info.finalLastDate ?? 0);
  if (!iso) return null;
  const closing = positiveDecString(info.pClosing);
  const last = positiveDecString(info.pDrCotVal);
  if (closing === null && last === null) return null;
  return {
    instrumentId,
    date: iso,
    closingPrice: closing ?? last!,
    lastPrice: last ?? closing!,
    previousClose: positiveDecString(info.priceYesterday),
    state: info.instrumentState?.cEtavalTitle ?? null,
    symbol: info.instrumentState?.lVal18AFC ?? null,
    name: info.instrumentState?.lVal30 ?? null,
  };
}

export interface TsetmcDailyRow {
  date: string;
  closingPrice: string;
  lastPrice: string | null;
}

interface RawDailyRow {
  dEven?: number;
  pClosing?: number;
  pDrCotVal?: number;
}

/** کل تاریخچهٔ قیمت پایانی روزانهٔ نماد (خام، بدون تعدیل رویدادهای شرکتی) */
export async function getClosingPriceDailyList(instrumentId: string, signal?: AbortSignal): Promise<TsetmcDailyRow[]> {
  const data = await fetchJson<{ closingPriceDaily?: RawDailyRow[] }>(
    `/ClosingPrice/GetClosingPriceDailyList/${encodeURIComponent(instrumentId)}/0`,
    { timeoutMs: HISTORY_TIMEOUT_MS, signal },
  );
  const rows = Array.isArray(data.closingPriceDaily) ? data.closingPriceDaily : [];
  const out: TsetmcDailyRow[] = [];
  for (const r of rows) {
    const iso = compactToIso(r.dEven ?? 0);
    const close = positiveDecString(r.pClosing);
    if (!iso || close === null) continue;
    out.push({ date: iso, closingPrice: close, lastPrice: positiveDecString(r.pDrCotVal) });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

export interface TsetmcInstrumentInfo {
  instrumentId: string;
  symbol: string;
  name: string;
  flowTitle: string;
  board: string;
  sector: string | null;
  isin: string | null;
  assetType: AssetType;
}

export interface RawInstrumentInfoFields {
  insCode?: string | number;
  lVal18AFC?: string;
  lVal30?: string;
  flowTitle?: string;
  cgrValCotTitle?: string;
  flow?: number;
  cIsin?: string | null;
  sector?: { lSecVal?: string } | null;
}

export function mapInstrumentInfo(instrumentId: string, info: RawInstrumentInfoFields): TsetmcInstrumentInfo {
  const name = (info.lVal30 ?? '').trim();
  const board = (info.cgrValCotTitle ?? '').trim();
  const flow = Number(info.flow ?? 0);
  const isFund = isCommodityFundItem(flow, board) || /صندوق|ETF|قابل معامله/i.test(name) || /صندوق/i.test(board);
  return {
    instrumentId,
    symbol: (info.lVal18AFC ?? '').trim(),
    name,
    flowTitle: (info.flowTitle ?? '').trim() || (isCommodityFundItem(flow, board) ? board || 'صندوق‌های کالایی' : ''),
    board,
    sector: info.sector?.lSecVal ? info.sector.lSecVal.trim() : null,
    isin: info.cIsin ? String(info.cIsin).trim() : null,
    assetType: isFund ? 'fund' : 'stock',
  };
}

export async function getInstrumentInfo(instrumentId: string, signal?: AbortSignal): Promise<TsetmcInstrumentInfo | null> {
  const data = await fetchJson<{ instrumentInfo?: RawInstrumentInfoFields | null }>(`/Instrument/GetInstrumentInfo/${encodeURIComponent(instrumentId)}`, { signal });
  const info = data.instrumentInfo;
  if (!info) return null;
  return mapInstrumentInfo(instrumentId, info);
}

/* ------------------------------------------------------------------ */
/*                              Indices                               */
/* ------------------------------------------------------------------ */

export interface TsetmcIndexPoint {
  date: string;
  value: string;
}

interface RawIndexB2Row {
  dEven?: number;
  xNivInuClMresIbs?: number;
}

/** تاریخچهٔ روزانهٔ مقدار شاخص (بسته شدن) */
export async function getIndexHistory(indexCode: string, signal?: AbortSignal): Promise<TsetmcIndexPoint[]> {
  const data = await fetchJson<{ indexB2?: RawIndexB2Row[] }>(`/Index/GetIndexB2History/${encodeURIComponent(indexCode)}`, {
    timeoutMs: HISTORY_TIMEOUT_MS,
    signal,
  });
  const rows = Array.isArray(data.indexB2) ? data.indexB2 : [];
  const out: TsetmcIndexPoint[] = [];
  for (const r of rows) {
    const iso = compactToIso(r.dEven ?? 0);
    const value = positiveDecString(r.xNivInuClMresIbs);
    if (!iso || value === null) continue;
    out.push({ date: iso, value });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

export interface TsetmcMarketOverview {
  lastMarketDate: string | null;
  tedpix: string | null;
  equalWeighted: string | null;
}

export async function getMarketOverview(signal?: AbortSignal): Promise<TsetmcMarketOverview> {
  const data = await fetchJson<{
    marketOverview?: { marketActivityDEven?: number; indexLastValue?: number; indexEqualWeightedLastValue?: number } | null;
  }>('/MarketData/GetMarketOverview/1', { signal, retries: 1 });
  const o = data.marketOverview;
  return {
    lastMarketDate: o ? compactToIso(o.marketActivityDEven ?? 0) : null,
    tedpix: o ? positiveDecString(o.indexLastValue) : null,
    equalWeighted: o ? positiveDecString(o.indexEqualWeightedLastValue) : null,
  };
}

/* ------------------------------------------------------------------ */
/*                      Price adjustments (CA)                        */
/* ------------------------------------------------------------------ */

export interface TsetmcAdjustment {
  date: string;
  adjustedClosing: string;
  rawClosing: string;
}

interface RawAdjustRow {
  dEven?: number;
  pClosing?: number;
  pClosingNotAdjusted?: number;
}

/**
 * رویدادهای تعدیل قیمت نماد. TSETMC برای هر رویداد، قیمت پایانی تعدیل‌شده و قیمت خام آخرین روز قبل از اعمال را می‌دهد.
 * فقط برای هم‌مقیاس‌سازی سری مقایسهٔ نمادهای انتخابی استفاده می‌شود.
 */
export async function getPriceAdjustments(instrumentId: string, signal?: AbortSignal): Promise<TsetmcAdjustment[]> {
  const data = await fetchJson<{ priceAdjust?: RawAdjustRow[] }>(`/ClosingPrice/GetPriceAdjustList/${encodeURIComponent(instrumentId)}`, {
    signal,
    retries: 1,
  });
  const rows = Array.isArray(data.priceAdjust) ? data.priceAdjust : [];
  const out: TsetmcAdjustment[] = [];
  for (const r of rows) {
    const iso = compactToIso(r.dEven ?? 0);
    const adj = positiveDecString(r.pClosing);
    const raw = positiveDecString(r.pClosingNotAdjusted);
    if (!iso || adj === null || raw === null) continue;
    out.push({ date: iso, adjustedClosing: adj, rawClosing: raw });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out;
}

export { MARKET_INDICES };
