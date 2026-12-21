import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/db/db';
import { DEFAULT_PORTFOLIO_ID } from '@/core/constants';
import { todayTehran } from '@/core/calendar';
import { replayLedger, type LedgerState } from '@/core/financial/ledger';
import { buildPriceLookup, valuePortfolio, type PortfolioValuation } from '@/core/financial/valuation';
import type {
  Asset,
  CashTransaction,
  CorporateAction,
  DailyPortfolioHistory,
  LedgerDataset,
  MarketData,
  MarketStatus,
  Portfolio,
  Transaction,
} from '@/core/types';

/**
 * مدل زندهٔ پرتفوی: داده‌های ذخیره‌شده در IndexedDB را مشترک می‌کند و خروجی محاسبات را
 * صرفاً با توابع خالص موتور مالی می‌سازد. هیچ محاسبهٔ مالی‌ای در کامپوننت‌های UI انجام نمی‌شود.
 */

export interface PortfolioModel {
  portfolio: Portfolio | undefined;
  assets: Asset[];
  assetsById: Map<string, Asset>;
  transactions: Transaction[];
  cashTransactions: CashTransaction[];
  corporateActions: CorporateAction[];
  snapshots: DailyPortfolioHistory[];
  marketStatus: MarketStatus;
  latestMarketData: Record<string, MarketData | undefined>;
  dataset: LedgerDataset;
  state: LedgerState;
  valuation: PortfolioValuation;
  dirtySnapshotCount: number;
  today: string;
}

const DEFAULT_STATUS: MarketStatus = {
  lastMarketDate: null,
  fetchedAt: null,
  source: 'TSETMC',
  lastError: null,
  indexStatus: {},
};

interface RawModel {
  portfolio: Portfolio | undefined;
  assets: Asset[];
  transactions: Transaction[];
  cashTransactions: CashTransaction[];
  corporateActions: CorporateAction[];
  snapshots: DailyPortfolioHistory[];
  marketStatus: MarketStatus;
  latestRows: MarketData[];
}

export function usePortfolioModel(): { loading: boolean; model: PortfolioModel | null } {
  const raw = useLiveQuery<RawModel | undefined>(async () => {
    const portfolio = await db.portfolios.get(DEFAULT_PORTFOLIO_ID);
    const [assets, transactions, cashTransactions, corporateActions, snapshots, metaRow] = await Promise.all([
      db.assets.toArray(),
      db.transactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray(),
      db.cashTransactions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray(),
      db.corporateActions.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).toArray(),
      db.dailyHistory.where('portfolioId').equals(DEFAULT_PORTFOLIO_ID).sortBy('date'),
      db.meta.get('marketStatus'),
    ]);
    const latestRows: MarketData[] = [];
    await Promise.all(
      assets.map(async (a) => {
        const row = await db.marketData.where('[assetId+date]').between([a.id, ''], [a.id, '\uffff']).last();
        if (row) latestRows.push(row);
      }),
    );
    const marketStatus = (metaRow?.value as MarketStatus | undefined) ?? DEFAULT_STATUS;
    return { portfolio, assets, transactions, cashTransactions, corporateActions, snapshots, marketStatus, latestRows };
  }, []);

  const model = useMemo<PortfolioModel | null>(() => {
    if (!raw) return null;
    const assetsById = new Map(raw.assets.map((a) => [a.id, a]));
    const dataset: LedgerDataset = {
      transactions: raw.transactions,
      cashTransactions: raw.cashTransactions,
      corporateActions: raw.corporateActions,
    };
    const state = replayLedger(dataset);
    const lookup = buildPriceLookup(raw.latestRows);
    const today = todayTehran();
    const valuation = valuePortfolio(state, assetsById, lookup, {
      asOfDate: today,
      live: true,
      lastMarketDate: raw.marketStatus.lastMarketDate,
    });
    const latestMarketData: Record<string, MarketData | undefined> = {};
    for (const r of raw.latestRows) latestMarketData[r.assetId] = r;
    const dirtySnapshotCount = raw.snapshots.filter((s) => s.dirty).length;
    return {
      portfolio: raw.portfolio,
      assets: raw.assets,
      assetsById,
      transactions: raw.transactions,
      cashTransactions: raw.cashTransactions,
      corporateActions: raw.corporateActions,
      snapshots: raw.snapshots,
      marketStatus: raw.marketStatus,
      latestMarketData,
      dataset,
      state,
      valuation,
      dirtySnapshotCount,
      today,
    };
  }, [raw]);

  return { loading: raw === undefined, model };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** ترتیب نمایش دفتر گردش نقدی (جدیدترین اول) */
export function sortCashEntriesDesc(entries: CashTransaction[]): CashTransaction[] {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
}

export function sortTransactionsNewestFirst(list: Transaction[]): Transaction[] {
  return [...list].sort((a, b) => {
    if (a.transactionDate !== b.transactionDate) return a.transactionDate < b.transactionDate ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
}
