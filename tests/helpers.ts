import type {
  Asset,
  CashTransaction,
  CorporateAction,
  DailyPortfolioHistory,
  IndexData,
  MarketData,
  PriceAdjustment,
  Transaction,
} from '@/core/types';

export const PID = 'p1';

export function makeAsset(overrides: Partial<Asset> & Pick<Asset, 'id' | 'symbol'>): Asset {
  return {
    name: `شرکت ${overrides.symbol}`,
    assetType: 'stock',
    market: 'بازار بورس',
    instrumentId: String(Math.floor(Math.random() * 1e15)),
    lastPrice: null,
    lastPriceDate: null,
    inPortfolio: true,
    isin: null,
    sector: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

let seq = 0;
function nextCreatedAt(): string {
  seq += 1;
  const base = Date.UTC(2026, 0, 1) + seq * 1000;
  return new Date(base).toISOString();
}

export function makeTx(
  id: string,
  assetId: string,
  transactionType: 'buy' | 'sell',
  quantity: string,
  price: string,
  commission: string,
  transactionDate: string,
  createdAt?: string,
): Transaction {
  const ts = createdAt ?? nextCreatedAt();
  return {
    id,
    portfolioId: PID,
    assetId,
    transactionType,
    quantity,
    price,
    commission,
    transactionDate,
    description: '',
    createdAt: ts,
    updatedAt: ts,
  };
}

export function makeCash(
  id: string,
  transactionType: CashTransaction['transactionType'],
  amount: string,
  date: string,
  createdAt?: string,
): CashTransaction {
  const ts = createdAt ?? nextCreatedAt();
  return {
    id,
    portfolioId: PID,
    transactionType,
    amount,
    date,
    description: '',
    relatedTransactionId: null,
    relatedCorporateActionId: null,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function makeCa(
  id: string,
  assetId: string,
  actionType: CorporateAction['actionType'],
  date: string,
  fields: Partial<CorporateAction> = {},
): CorporateAction {
  const ts = nextCreatedAt();
  return {
    id,
    portfolioId: PID,
    assetId,
    actionType,
    date,
    ratio: null,
    dividendPerShare: null,
    subscriptionPrice: null,
    newAssetId: null,
    newSymbol: null,
    newName: null,
    newInstrumentId: null,
    description: '',
    createdAt: ts,
    updatedAt: ts,
    ...fields,
  };
}

export function makePrice(assetId: string, date: string, closingPrice: string, source: MarketData['source'] = 'tsetmc'): MarketData {
  return {
    id: `${assetId}:${date}`,
    assetId,
    date,
    closingPrice,
    lastPrice: closingPrice,
    nav: null,
    source,
    updatedAt: `${date}T12:00:00.000Z`,
  };
}

export function makeIndex(code: string, name: string, date: string, value: string): IndexData {
  return { id: `${code}:${date}`, code, name, date, value, source: 'tsetmc', updatedAt: `${date}T12:00:00.000Z` };
}

export function makeAdj(assetId: string, date: string, adjustedClosing: string, rawClosing: string): PriceAdjustment {
  return { id: `${assetId}:${date}`, assetId, date, adjustedClosing, rawClosing, updatedAt: `${date}T12:00:00.000Z` };
}

export function makeSnapshot(overrides: Partial<DailyPortfolioHistory> & Pick<DailyPortfolioHistory, 'date' | 'totalPortfolioValue'>): DailyPortfolioHistory {
  return {
    id: `${PID}:${overrides.date}`,
    portfolioId: PID,
    totalAssetValue: overrides.totalPortfolioValue,
    cashBalance: '0',
    realizedPnL: '0',
    unrealizedPnL: '0',
    totalPnL: '0',
    dividendsReceived: '0',
    twr: null,
    dailyReturn: null,
    netFlow: '0',
    positions: [],
    unpricedAssetIds: [],
    isPartial: false,
    marketDataTimestamp: null,
    dirty: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}
