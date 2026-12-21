import { db } from './db';
import type {
  CashTransaction,
  DailyPortfolioHistory,
  LedgerDataset,
  MarketData,
  MarketStatus,
  MetaRow,
} from '@/core/types';
import { deriveCashEntries, isManualCashTransaction } from '@/core/financial/ledger';
import { buildSnapshots, collectTradingDates, snapshotsEqual } from '@/core/financial/snapshot';
import { todayTehran } from '@/core/calendar';

/**
 * عملیات همگام‌سازی که باید درون یک تراکنش Dexie اجرا شوند.
 * هیچ‌کدام از این توابع تراکنش را خودشان باز نمی‌کنند؛ فراخواننده (لایهٔ سرویس) مسئول تراکنش اتمیک است.
 */

export async function loadLedgerDataset(portfolioId: string): Promise<LedgerDataset> {
  const [transactions, cashTransactions, corporateActions] = await Promise.all([
    db.transactions.where('portfolioId').equals(portfolioId).toArray(),
    db.cashTransactions.where('portfolioId').equals(portfolioId).toArray(),
    db.corporateActions.where('portfolioId').equals(portfolioId).toArray(),
  ]);
  return { transactions, cashTransactions, corporateActions };
}

export async function getMarketStatusValue(): Promise<MarketStatus | null> {
  const row = await db.meta.get('marketStatus');
  if (!row || typeof row.value !== 'object' || row.value === null) return null;
  return row.value as MarketStatus;
}

export async function setMarketStatus(status: MarketStatus): Promise<void> {
  const row: MetaRow = { key: 'marketStatus', value: status };
  await db.meta.put(row);
}

/**
 * بازتولید گردش‌های نقدی خودکار از روی معاملات و رویدادهای شرکتی:
 *  - برای هر خرید/فروش یک گردش متناظر (شناسهٔ قطعی auto:tx:<id>)
 *  - برای سود نقدی مجمع و پرداخت افزایش سرمایه (شناسهٔ قطعی auto:ca:<id>)
 * گردش‌های خودکارِ بدون والد حذف و گردش‌های تغییرکرده به‌روزرسانی می‌شوند؛ بنابراین ثبت دوباره رخ نمی‌دهد.
 */
export async function syncDerivedCashEntriesTx(portfolioId: string): Promise<{ inserted: number; updated: number; removed: number }> {
  const dataset = await loadLedgerDataset(portfolioId);
  const derived = deriveCashEntries(dataset);
  const derivedById = new Map(derived.map((d) => [d.id, d]));
  const linked = dataset.cashTransactions.filter((c) => !isManualCashTransaction(c));
  const linkedById = new Map(linked.map((c) => [c.id, c]));
  const now = new Date().toISOString();
  const toPut: CashTransaction[] = [];
  let updated = 0;
  for (const d of derived) {
    const prev = linkedById.get(d.id);
    if (
      prev &&
      prev.amount === d.amount &&
      prev.transactionType === d.transactionType &&
      prev.date === d.date &&
      prev.description === d.description &&
      prev.portfolioId === d.portfolioId
    ) {
      continue;
    }
    if (prev) updated++;
    toPut.push({
      id: d.id,
      portfolioId: d.portfolioId,
      transactionType: d.transactionType,
      amount: d.amount,
      date: d.date,
      description: d.description,
      relatedTransactionId: d.relatedTransactionId,
      relatedCorporateActionId: d.relatedCorporateActionId,
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    });
  }
  const toDelete = linked.filter((c) => !derivedById.has(c.id)).map((c) => c.id);
  if (toPut.length > 0) await db.cashTransactions.bulkPut(toPut);
  if (toDelete.length > 0) await db.cashTransactions.bulkDelete(toDelete);
  return { inserted: toPut.length - updated, updated, removed: toDelete.length };
}

export function assetIdsInDataset(dataset: LedgerDataset): string[] {
  const ids = new Set<string>();
  for (const t of dataset.transactions) ids.add(t.assetId);
  for (const c of dataset.corporateActions) {
    ids.add(c.assetId);
    if (c.newAssetId) ids.add(c.newAssetId);
  }
  return Array.from(ids);
}

/** علامت‌گذاری Snapshotهای تاریخ >= fromDate به‌عنوان نیازمند بازمحاسبه */
export async function markSnapshotsDirtyFromTx(portfolioId: string, fromDate: string): Promise<number> {
  const rows = await db.dailyHistory.where('portfolioId').equals(portfolioId).toArray();
  const affected = rows.filter((s) => s.date >= fromDate && !s.dirty);
  if (affected.length === 0) return 0;
  await db.dailyHistory.bulkPut(affected.map((s) => ({ ...s, dirty: true })));
  return affected.length;
}

export interface RebuildResult {
  snapshots: DailyPortfolioHistory[];
  changedCount: number;
  lastDate: string | null;
}

/**
 * بازمحاسبهٔ کامل Snapshotها از دادهٔ تاریخی بازار (نه از روی وضعیت فعلی قیمت‌ها).
 * ابتدا تاریخ‌های متأثر علامت‌گذاری می‌شوند (markSnapshotsDirtyFromTx) و سپس از روی دفتر کل و
 * MarketData تاریخی بازساخته می‌شوند. Snapshotهای تاریخ‌های خارج از تقویم معاملاتی حذف می‌شوند.
 */
export async function rebuildSnapshotsTx(
  portfolioId: string,
  opts: { dirtyFrom?: string | null; existing?: DailyPortfolioHistory[] } = {},
): Promise<RebuildResult> {
  const dataset = await loadLedgerDataset(portfolioId);
  const existing = opts.existing ?? (await db.dailyHistory.where('portfolioId').equals(portfolioId).toArray());

  // علامت‌گذاری تشخیص تاریخ‌های متأثر (برای شفافیت و بازیابی پس از خطا)
  if (opts.dirtyFrom) {
    const affected = existing.filter((s) => s.date >= opts.dirtyFrom! && !s.dirty);
    if (affected.length > 0) {
      await db.dailyHistory.bulkPut(affected.map((s) => ({ ...s, dirty: true })));
      for (const a of affected) {
        const idx = existing.findIndex((e) => e.id === a.id);
        if (idx >= 0) existing[idx] = { ...existing[idx], dirty: true };
      }
    }
  }

  const relevantAssetIds = assetIdsInDataset(dataset);
  const [assets, marketData, indexDatesRaw, marketDatesRaw, status] = await Promise.all([
    db.assets.toArray(),
    relevantAssetIds.length > 0 ? db.marketData.where('assetId').anyOf(relevantAssetIds).toArray() : Promise.resolve([] as MarketData[]),
    db.indexData.orderBy('date').uniqueKeys(),
    db.marketData.orderBy('date').uniqueKeys(),
    getMarketStatusValue(),
  ]);
  const indexDates = (indexDatesRaw as string[]).filter((d) => typeof d === 'string');
  const marketDates = (marketDatesRaw as string[]).filter((d) => typeof d === 'string');
  const tradingDates = collectTradingDates(indexDates, marketDates, status?.lastMarketDate ?? null);

  const result = buildSnapshots({
    portfolioId,
    dataset,
    assets,
    marketData,
    tradingDates,
    today: todayTehran(),
    existing,
    now: new Date().toISOString(),
  });

  const existingById = new Map(existing.map((s) => [s.id, s]));
  const newIds = new Set(result.snapshots.map((s) => s.id));
  const toPut = result.snapshots.filter((s) => {
    const prev = existingById.get(s.id);
    if (!prev) return true;
    if (prev.dirty) return true;
    return !snapshotsEqual(prev, s);
  });
  const toDelete = existing.filter((s) => !newIds.has(s.id)).map((s) => s.id);
  if (toPut.length > 0) await db.dailyHistory.bulkPut(toPut);
  if (toDelete.length > 0) await db.dailyHistory.bulkDelete(toDelete);

  return { snapshots: result.snapshots, changedCount: toPut.length, lastDate: result.lastDate };
}
