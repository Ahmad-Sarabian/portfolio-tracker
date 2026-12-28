import { db } from '@/db/db';
import {
  addAsset,
  applyMarketRefresh,
  getMarketStatus,
  updateAssetProfile,
  type AssetSeed,
  type MarketRefreshPayload,
} from '@/db/repositories';
import { MARKET_INDICES } from '@/core/constants';
import { isValidISODate, todayTehran, maxISO, minISO, jalaliNumericToIso } from '@/core/calendar';
import { Dec, decToString } from '@/core/decimal';
import { normalizeNumericInput, toLatinDigits } from '@/core/formatting';
import { isComparableAsset, type Asset, type MarketStatus } from '@/core/types';
import {
  friendlyMarketError,
  getClosingPriceDailyList,
  getClosingPriceInfo,
  getIndexHistory,
  getMarketOverview,
  getInstrumentInfo,
  getPriceAdjustments,
  searchInstruments,
  TsetmcError,
  type TsetmcSearchItem,
} from './tsetmc';

/**
 * سرویس دادهٔ بازار: هماهنگی دریافت از TSETMC، ذخیره در IndexedDB و بازمحاسبهٔ تاریخچه.
 * داده‌های شکست‌خورده هرگز جای داده‌های موفق قبلی را نمی‌گیرند؛ خطاها گزارش می‌شوند و بقیهٔ عملیات ادامه می‌یابد.
 */

export interface MarketProgress {
  step: 'overview' | 'indices' | 'quote' | 'history' | 'adjust' | 'saving' | 'done';
  detail?: string;
  current: number;
  total: number;
}

export type MarketProgressListener = (p: MarketProgress) => void;

export interface RefreshOutcome {
  ok: boolean;
  /** خطاهای سطح دارایی/شاخص (عملیات کلی ممکن است همچنان موفق باشد) */
  errors: string[];
  warnings: string[];
  refreshedAssets: number;
  savedRows: number;
}

const REQUEST_GAP_MS = 220;
const INDEX_REFRESH_MAX_AGE_MS = 20 * 60 * 1000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function getHistoryStatusMap(): Promise<Record<string, string>> {
  const row = await db.meta.get('historyStatus');
  return (row?.value as Record<string, string> | undefined) ?? {};
}

async function getExistingAdjustmentDates(assetId: string): Promise<string[]> {
  const rows = await db.priceAdjustments.where('assetId').equals(assetId).toArray();
  return rows.map((r) => r.date);
}

function mergeStatus(
  base: MarketStatus,
  patch: Partial<MarketStatus>,
): MarketStatus {
  return {
    lastMarketDate: patch.lastMarketDate !== undefined ? patch.lastMarketDate : base.lastMarketDate,
    fetchedAt: patch.fetchedAt !== undefined ? patch.fetchedAt : base.fetchedAt,
    source: 'TSETMC',
    lastError: patch.lastError !== undefined ? patch.lastError : base.lastError,
    indexStatus: patch.indexStatus ?? base.indexStatus,
  };
}

/** دریافت و ذخیرهٔ اطلاعات تکمیلی نماد (صنعت، ISIN) اگر قبلاً ثبت نشده باشد — برای تمرکز صنعت در تحلیل ریسک */
async function fillAssetProfile(asset: Asset): Promise<void> {
  if (asset.sector && asset.isin) return;
  try {
    const info = await getInstrumentInfo(asset.instrumentId);
    if (info) {
      const sector = info.sector ?? asset.sector;
      const isin = info.isin ?? asset.isin;
      if (sector !== asset.sector || isin !== asset.isin) {
        await updateAssetProfile(asset.id, { sector, isin });
      }
    }
  } catch {
    // دریافت اطلاعات تکمیلی اختیاری است؛ شکست آن نباید جریان اصلی را متوقف کند
  }
  await sleep(REQUEST_GAP_MS);
}

/** دریافت و ذخیرهٔ دادهٔ یک دارایی (قیمت لحظه‌ای، تاریخچهٔ افزایشی و در صورت نیاز تعدیل‌ها) درون payload */
async function collectAssetData(
  asset: Asset,
  payload: MarketRefreshPayload,
  historyStatus: Record<string, string>,
  lastMarketDate: string | null,
  force: boolean,
  errors: string[],
  today: string,
): Promise<boolean> {
  let anySuccess = false;

  // ۱) قیمت پایانی/آخرین معامله
  try {
    const quote = await getClosingPriceInfo(asset.instrumentId);
    if (quote) {
      const qDate = minISO(quote.date, today) ?? quote.date;
      payload.quotes.push({
        assetId: asset.id,
        date: qDate,
        closingPrice: quote.closingPrice,
        lastPrice: quote.lastPrice,
        nav: null,
      });
      anySuccess = true;
    } else {
      errors.push(`قیمت «${asset.symbol}» از TSETMC دریافت نشد (نماد ممکن است متوقف یا بدون معامله باشد).`);
    }
  } catch (e) {
    errors.push(`قیمت «${asset.symbol}»: ${friendlyMarketError(e)}`);
  }
  await sleep(REQUEST_GAP_MS);

  const quoteDate = payload.quotes.find((q) => q.assetId === asset.id)?.date ?? null;
  const hLast = historyStatus[asset.id] ?? null;

  // ۲) تاریخچهٔ روزانه (افزایشی)
  const needHistory =
    force || hLast === null || (lastMarketDate !== null && hLast < lastMarketDate) || (quoteDate !== null && hLast !== null && quoteDate > hLast);
  if (needHistory) {
    try {
      const rows = await getClosingPriceDailyList(asset.instrumentId);
      if (rows.length > 0) {
        const lastRowDate = rows[rows.length - 1].date;
        const newRows = hLast ? rows.filter((r) => r.date > hLast) : rows;
        for (const r of newRows) {
          if (quoteDate && r.date >= quoteDate) continue; // قیمت لحظه‌ای همین روز اولویت دارد
          payload.historyRows.push({
            assetId: asset.id,
            date: r.date,
            closingPrice: r.closingPrice,
            lastPrice: r.lastPrice,
            nav: null,
          });
        }
        payload.historyStatus![asset.id] = maxISO(hLast, lastRowDate)!;
      }
      anySuccess = true;
    } catch (e) {
      errors.push(`تاریخچهٔ قیمت «${asset.symbol}»: ${friendlyMarketError(e)}`);
    }
    await sleep(REQUEST_GAP_MS);
  }

  // ۳) تعدیل‌های قیمت — فقط برای نمادهای قابل مقایسه (سری پرتفوی از قیمت خام + رویدادهای دستی استفاده می‌کند)
  if (isComparableAsset(asset)) {
    try {
      const adjs = await getPriceAdjustments(asset.instrumentId);
      const existingDates = await getExistingAdjustmentDates(asset.id);
      const incomingDates = new Set(adjs.map((a) => a.date));
      const sameSet = existingDates.length === adjs.length && existingDates.every((d) => incomingDates.has(d));
      if (force || !sameSet) {
        payload.adjustmentsReplacedAssets!.push(asset.id);
        for (const a of adjs) {
          payload.adjustments.push({
            assetId: asset.id,
            date: a.date,
            adjustedClosing: a.adjustedClosing,
            rawClosing: a.rawClosing,
          });
        }
      }
      anySuccess = true;
    } catch (e) {
      errors.push(`تعدیل‌های «${asset.symbol}»: ${friendlyMarketError(e)}`);
    }
    await sleep(REQUEST_GAP_MS);
  }

  return anySuccess;
}

/** به‌روزرسانی کامل: وضعیت بازار، شاخص‌ها و همهٔ دارایی‌های پرتفوی و مقایسه */
export async function refreshAllMarketData(
  opts: { force?: boolean; onProgress?: MarketProgressListener } = {},
): Promise<RefreshOutcome> {
  const { force = false, onProgress } = opts;
  const baseStatus = await getMarketStatus();
  const historyStatus = await getHistoryStatusMap();
  const today = todayTehran();
  const assets = (await db.assets.toArray()).sort((a, b) => a.symbol.localeCompare(b.symbol, 'fa'));
  const errors: string[] = [];
  const warnings: string[] = [];
  const payload: MarketRefreshPayload = {
    quotes: [],
    historyRows: [],
    indexRows: [],
    adjustments: [],
    adjustmentsReplacedAssets: [],
    historyStatus: {},
    status: mergeStatus(baseStatus, { indexStatus: { ...baseStatus.indexStatus } }),
  };

  const totalUnits = 1 + MARKET_INDICES.length + assets.length * 2 + 1;
  let cur = 0;

  // ۱) وضعیت کلی بازار
  cur++;
  onProgress?.({ step: 'overview', current: cur, total: totalUnits, detail: 'وضعیت بازار' });
  let lastMarketDate = baseStatus.lastMarketDate;
  try {
    const overview = await getMarketOverview();
    if (overview.lastMarketDate) lastMarketDate = maxISO(lastMarketDate, overview.lastMarketDate);
  } catch (e) {
    warnings.push(`وضعیت کلی بازار دریافت نشد: ${friendlyMarketError(e)}`);
  }
  await sleep(REQUEST_GAP_MS);

  // ۲) تاریخچهٔ شاخص‌ها
  for (const idx of MARKET_INDICES) {
    cur++;
    onProgress?.({ step: 'indices', detail: idx.name, current: cur, total: totalUnits });
    const st = baseStatus.indexStatus[idx.code];
    const age = st?.fetchedAt ? Date.now() - Date.parse(st.fetchedAt) : Number.POSITIVE_INFINITY;
    const needs =
      force ||
      !st ||
      !st.lastDate ||
      (lastMarketDate !== null && st.lastDate < lastMarketDate) ||
      age > INDEX_REFRESH_MAX_AGE_MS;
    if (!needs) continue;
    try {
      const rows = await getIndexHistory(idx.code);
      if (rows.length > 0) {
        const prevLast = st?.lastDate ?? null;
        const newRows = prevLast ? rows.filter((r) => r.date > prevLast) : rows;
        for (const r of newRows) {
          payload.indexRows.push({ code: idx.code, name: idx.name, date: r.date, value: r.value });
        }
        payload.status.indexStatus[idx.code] = {
          lastDate: rows[rows.length - 1].date,
          fetchedAt: new Date().toISOString(),
          count: (prevLast ? st?.count ?? 0 : 0) + newRows.length,
        };
      }
    } catch (e) {
      warnings.push(`تاریخچهٔ ${idx.name} دریافت نشد: ${friendlyMarketError(e)}`);
    }
    await sleep(REQUEST_GAP_MS);
  }

  // ۳) دارایی‌ها
  for (const asset of assets) {
    await fillAssetProfile(asset);
    cur++;
    onProgress?.({ step: 'quote', detail: asset.symbol, current: cur, total: totalUnits });
    const quotePhase = cur;
    try {
      const quote = await getClosingPriceInfo(asset.instrumentId);
      if (quote) {
        const qDate = minISO(quote.date, today) ?? quote.date;
        payload.quotes.push({
          assetId: asset.id,
          date: qDate,
          closingPrice: quote.closingPrice,
          lastPrice: quote.lastPrice,
          nav: null,
        });
      } else {
        errors.push(`قیمت «${asset.symbol}» از TSETMC دریافت نشد (نماد ممکن است متوقف یا بدون معامله باشد).`);
      }
    } catch (e) {
      errors.push(`قیمت «${asset.symbol}»: ${friendlyMarketError(e)}`);
    }
    await sleep(REQUEST_GAP_MS);

    cur++;
    onProgress?.({ step: 'history', detail: asset.symbol, current: cur, total: totalUnits });
    void quotePhase;
    // تاریخچه: از collectAssetData برای بخش‌های ۲ و ۳ استفاده می‌کنیم اما قیمت را دوباره نمی‌گیریم
    const quoteItem = payload.quotes.find((q) => q.assetId === asset.id);
    const quoteDate = quoteItem?.date ?? null;
    const hLast = historyStatus[asset.id] ?? null;
    const needHistory =
      force ||
      hLast === null ||
      (lastMarketDate !== null && hLast < lastMarketDate) ||
      (quoteDate !== null && hLast !== null && quoteDate > hLast);
    if (needHistory) {
      try {
        const rows = await getClosingPriceDailyList(asset.instrumentId);
        if (rows.length > 0) {
          const lastRowDate = rows[rows.length - 1].date;
          const newRows = hLast ? rows.filter((r) => r.date > hLast) : rows;
          for (const r of newRows) {
            if (quoteDate && r.date >= quoteDate) continue;
            payload.historyRows.push({
              assetId: asset.id,
              date: r.date,
              closingPrice: r.closingPrice,
              lastPrice: r.lastPrice,
              nav: null,
            });
          }
          payload.historyStatus![asset.id] = maxISO(hLast, lastRowDate)!;
        }
      } catch (e) {
        errors.push(`تاریخچهٔ قیمت «${asset.symbol}»: ${friendlyMarketError(e)}`);
      }
      await sleep(REQUEST_GAP_MS);
    }

    if (isComparableAsset(asset)) {
      try {
        const adjs = await getPriceAdjustments(asset.instrumentId);
        const existingDates = await getExistingAdjustmentDates(asset.id);
        const incomingDates = new Set(adjs.map((a) => a.date));
        const sameSet = existingDates.length === adjs.length && existingDates.every((d) => incomingDates.has(d));
        if (force || !sameSet) {
          payload.adjustmentsReplacedAssets!.push(asset.id);
          for (const a of adjs) {
            payload.adjustments.push({
              assetId: asset.id,
              date: a.date,
              adjustedClosing: a.adjustedClosing,
              rawClosing: a.rawClosing,
            });
          }
        }
      } catch (e) {
        errors.push(`تعدیل‌های «${asset.symbol}»: ${friendlyMarketError(e)}`);
      }
      await sleep(REQUEST_GAP_MS);
    }
  }

  // ۴) ذخیره و بازمحاسبهٔ تاریخچه
  cur++;
  onProgress?.({ step: 'saving', current: cur, total: totalUnits, detail: 'ذخیره و بازمحاسبهٔ تاریخچه' });
  payload.status = mergeStatus(baseStatus, {
    lastMarketDate,
    fetchedAt: new Date().toISOString(),
    lastError: errors.length > 0 ? errors.slice(0, 4).join(' | ') : null,
    indexStatus: payload.status.indexStatus,
  });
  const res = await applyMarketRefresh(payload);
  onProgress?.({ step: 'done', current: totalUnits, total: totalUnits });
  if (!res.ok) {
    return { ok: false, errors: [...res.errors, ...errors], warnings: [...warnings, ...res.warnings], refreshedAssets: 0, savedRows: 0 };
  }
  return {
    ok: true,
    errors,
    warnings: [...warnings, ...res.warnings],
    refreshedAssets: assets.filter((a) => payload.quotes.some((q) => q.assetId === a.id)).length,
    savedRows: res.value?.savedRows ?? 0,
  };
}

/** به‌روزرسانی یک دارایی (برای افزودن نماد جدید یا دکمهٔ به‌روزرسانی در جزئیات دارایی) */
export async function refreshAsset(
  assetId: string,
  opts: { force?: boolean; onProgress?: MarketProgressListener } = {},
): Promise<RefreshOutcome> {
  const asset = await db.assets.get(assetId);
  if (!asset) return { ok: false, errors: ['دارایی یافت نشد.'], warnings: [], refreshedAssets: 0, savedRows: 0 };
  await fillAssetProfile(asset);
  const baseStatus = await getMarketStatus();
  const historyStatus = await getHistoryStatusMap();
  const today = todayTehran();
  const errors: string[] = [];
  const warnings: string[] = [];
  // برای تشخیص «تازگی» قیمت‌ها باید آخرین روز معاملاتی بازار را بدانیم؛ اگر تا حالا دریافت نشده، همین‌جا از وضعیت کلی بازار گرفته می‌شود.
  let lastMarketDate = baseStatus.lastMarketDate;
  if (!lastMarketDate || opts.force) {
    try {
      const overview = await getMarketOverview();
      if (overview.lastMarketDate) lastMarketDate = maxISO(lastMarketDate, overview.lastMarketDate);
    } catch (e) {
      warnings.push(`وضعیت کلی بازار دریافت نشد: ${friendlyMarketError(e)}`);
    }
    await sleep(REQUEST_GAP_MS);
  }
  const payload: MarketRefreshPayload = {
    quotes: [],
    historyRows: [],
    indexRows: [],
    adjustments: [],
    adjustmentsReplacedAssets: [],
    historyStatus: {},
    status: mergeStatus(baseStatus, { indexStatus: { ...baseStatus.indexStatus } }),
  };
  const total = 4;
  opts.onProgress?.({ step: 'quote', detail: asset.symbol, current: 1, total });
  const ok = await collectAssetData(asset, payload, historyStatus, lastMarketDate, opts.force ?? true, errors, today);
  opts.onProgress?.({ step: 'saving', current: 3, total });
  const quoteDate = payload.quotes.find((q) => q.assetId === asset.id)?.date ?? null;
  payload.status = mergeStatus(baseStatus, {
    // تاریخ قیمت نماد تنها زمانی به‌عنوان آخرین روز بازار پذیرفته می‌شود که وضعیت کلی بازار در دسترس نبوده باشد.
    lastMarketDate: lastMarketDate ?? quoteDate,
    fetchedAt: new Date().toISOString(),
    lastError: errors.length > 0 ? errors.slice(0, 4).join(' | ') : baseStatus.lastError,
  });
  const res = await applyMarketRefresh(payload);
  opts.onProgress?.({ step: 'done', current: total, total });
  if (!res.ok) return { ok: false, errors: [...res.errors, ...errors], warnings, refreshedAssets: 0, savedRows: 0 };
  return { ok: ok || errors.length === 0, errors, warnings, refreshedAssets: ok ? 1 : 0, savedRows: res.value?.savedRows ?? 0 };
}

export interface AddSymbolOutcome {
  ok: boolean;
  errors: string[];
  warnings: string[];
  asset?: Asset;
}

/**
 * افزودن نماد از نتیجهٔ جست‌وجوی TSETMC و دریافت فوری قیمت و تاریخچه.
 * اگر دریافت قیمت ناموفق باشد (مثلاً اینترنت قطع)، نماد افزوده می‌ماند و قیمت بعداً قابل دریافت یا ورود دستی است.
 */
export async function addSymbolToApp(seed: AssetSeed, opts: { inPortfolio: boolean }): Promise<AddSymbolOutcome> {
  const res = await addAsset(seed, opts);
  if (!res.ok || !res.value) return { ok: false, errors: res.errors, warnings: res.warnings };
  const asset = res.value;
  const warnings = [...res.warnings];
  const errors: string[] = [];
  await fillAssetProfile(asset);
  try {
    const r = await refreshAsset(asset.id, { force: false });
    warnings.push(...r.warnings);
    errors.push(...r.errors);
  } catch (e) {
    errors.push(friendlyMarketError(e));
  }
  if (errors.length > 0) warnings.push('نماد افزوده شد، اما دریافت قیمت آن کامل نشد؛ می‌توانید دوباره به‌روزرسانی کنید یا قیمت را دستی وارد نمایید.');
  const fresh = await db.assets.get(asset.id);
  return { ok: true, errors, warnings, asset: fresh ?? asset };
}

/** جست‌وجوی نماد (پوشش سرویس TSETMC) */
export async function searchSymbols(query: string, signal?: AbortSignal): Promise<{ ok: boolean; items: TsetmcSearchItem[]; error?: string }> {
  try {
    const items = await searchInstruments(query, signal);
    return { ok: true, items };
  } catch (e) {
    return { ok: false, items: [], error: friendlyMarketError(e) };
  }
}

/** دریافت اطلاعات تکمیلی نماد (صنعت، ISIN، نوع) — اختیاری؛ در صورت خطا null */
export async function enrichSymbolInfo(instrumentId: string): Promise<Awaited<ReturnType<typeof getInstrumentInfo>> | null> {
  try {
    return await getInstrumentInfo(instrumentId);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/*                     ورود قیمت از فایل بازار (CSV)                  */
/* ------------------------------------------------------------------ */

export const MARKET_PRICE_CSV_TEMPLATE = `symbol,date,closingPriceRial,lastPriceRial
فولاد,1405/09/28,6000,6010
فولاد,2026-12-19,6180,6180
`;

export interface CsvPriceParseResult {
  ok: boolean;
  errors: string[];
  prices: Array<{ assetId: string; date: string; closingPrice: string; lastPrice: string | null }>;
  matchedRows: number;
}

/**
 * تحلیل فایل CSV قیمت‌های بازار. ستون‌ها: symbol, date, closingPriceRial, lastPriceRial
 * تاریخ می‌تواند شمسی (۱۴۰۵/۰۹/۲۸) یا میلادی (2026-12-19 یا 20261219) باشد. قیمت‌ها به ریال‌اند.
 * تا وقتی همهٔ سطرها معتبر نباشند، هیچ داده‌ای ذخیره نمی‌شود.
 */
export function parseMarketPriceCsv(text: string, assets: Asset[]): CsvPriceParseResult {
  const errors: string[] = [];
  const prices: CsvPriceParseResult['prices'] = [];
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
  if (lines.length === 0) return { ok: false, errors: ['فایل خالی است.'], prices: [], matchedRows: 0 };

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const header = lines[0].split(delimiter).map((h) => h.trim().toLowerCase());
  const col = {
    symbol: header.indexOf('symbol'),
    date: header.indexOf('date'),
    closing: header.findIndex((h) => h === 'closingpricerial' || h === 'closingprice'),
    last: header.findIndex((h) => h === 'lastpricerial' || h === 'lastprice'),
  };
  if (col.symbol < 0 || col.date < 0 || col.closing < 0) {
    return {
      ok: false,
      errors: ['سرستون‌ها باید شامل symbol, date, closingPriceRial و (اختیاری) lastPriceRial باشند.'],
      prices: [],
      matchedRows: 0,
    };
  }
  const byInstrument = new Map<string, Asset>();
  const bySymbol = new Map<string, Asset>();
  for (const a of assets) {
    byInstrument.set(a.instrumentId, a);
    bySymbol.set(a.symbol, a);
  }
  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const lineNo = i + 1;
    const cells = lines[i].split(delimiter).map((c) => c.trim());
    const symbolRaw = toLatinDigits(cells[col.symbol] ?? '').trim();
    const asset = byInstrument.get(symbolRaw) ?? bySymbol.get(symbolRaw);
    if (!asset) {
      errors.push(`سطر ${lineNo}: نماد «${cells[col.symbol] ?? ''}» در فهرست دارایی‌ها نیست.`);
      continue;
    }
    const dateRaw = toLatinDigits(cells[col.date] ?? '').trim();
    const date = isValidISODate(dateRaw)
      ? dateRaw
      : /^\d{8}$/.test(dateRaw)
        ? `${dateRaw.slice(0, 4)}-${dateRaw.slice(4, 6)}-${dateRaw.slice(6, 8)}`
        : jalaliNumericToIso(dateRaw);
    if (!date || !isValidISODate(date)) {
      errors.push(`سطر ${lineNo}: تاریخ «${cells[col.date] ?? ''}» نامعتبر است.`);
      continue;
    }
    const parsePrice = (raw: string | undefined): string | null => {
      if (raw === undefined || raw === '') return null;
      try {
        const d = Dec(normalizeNumericInput(raw));
        if (!d.isFinite() || d.lessThanOrEqualTo(0)) return null;
        return decToString(d);
      } catch {
        return null;
      }
    };
    const closing = parsePrice(cells[col.closing]);
    if (closing === null) {
      errors.push(`سطر ${lineNo}: قیمت پایانی نامعتبر است.`);
      continue;
    }
    let last: string | null = null;
    if (col.last >= 0) {
      const raw = cells[col.last];
      if (raw !== undefined && raw !== '') {
        last = parsePrice(raw);
        if (last === null) {
          errors.push(`سطر ${lineNo}: آخرین قیمت معامله نامعتبر است.`);
          continue;
        }
      }
    }
    const key = `${asset.id}:${date}`;
    if (seen.has(key)) {
      errors.push(`سطر ${lineNo}: قیمت تکراری برای «${asset.symbol}» در تاریخ ${date}.`);
      continue;
    }
    seen.add(key);
    prices.push({ assetId: asset.id, date, closingPrice: closing, lastPrice: last });
  }
  return { ok: errors.length === 0 && prices.length > 0, errors: errors.length > 0 ? errors : prices.length === 0 ? ['هیچ سطر قیمت معتبری در فایل نبود.'] : [], prices, matchedRows: prices.length };
}

export { TsetmcError };
