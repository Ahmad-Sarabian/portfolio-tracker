import { Dec, ONE, ZERO, decToString } from '../decimal';
import type {
  CashTransaction,
  CashTransactionType,
  CorporateAction,
  LedgerDataset,
  Transaction,
} from '../types';
import { CASH_TYPE_DIRECTION } from '../constants';

/**
 * دفتر کل (Ledger) — قلب موتور مالی.
 *
 * همهٔ محاسبات با حساب اعشاری (Decimal) و مستقل از React و IndexedDB انجام می‌شود.
 *
 * قواعد:
 *  - روش بهای تمام‌شده: میانگین موزون متحرک (Moving Weighted Average).
 *      خرید: بهای تمام‌شده += تعداد×قیمت + کارمزد
 *      فروش: خالص دریافتی = تعداد×قیمت − کارمزد؛ سود تحقق‌یافته = خالص دریافتی − میانگین بهای تمام‌شده×تعداد فروخته‌شده
 *  - موجودی نقد هرگز ذخیرهٔ مستقل نیست؛ از جمع گردش‌های نقدی محاسبه می‌شود.
 *  - گردش‌های نقدی خودکار (خرید، فروش، سود نقدی مجمع، پرداخت افزایش سرمایه) در Replay از روی
 *    معاملات و رویدادهای شرکتی «مشتق» می‌شوند تا هرگز دوباره‌شماری رخ ندهد. نسخهٔ ذخیره‌شدهٔ آن‌ها
 *    فقط برای نمایش دفتر گردش نقدی و خروجی‌گیری است.
 *  - رویدادهای شرکتی هرگز به‌صورت خرید/فروش ثبت نمی‌شوند.
 */

export type LedgerIssueCode =
  | 'oversell'
  | 'invalid_transaction'
  | 'invalid_corporate_action'
  | 'invalid_cash_transaction'
  | 'invalid_symbol_change'
  | 'duplicate_transaction_id'
  | 'duplicate_corporate_action_id';

export interface LedgerIssue {
  code: LedgerIssueCode;
  message: string;
  entityId?: string;
  date?: string;
  assetId?: string;
}

export interface PositionState {
  assetId: string;
  quantity: Dec;
  costBasis: Dec;
  avgCost: Dec;
  realizedPnL: Dec;
}

export interface ExternalFlow {
  date: string;
  /** مثبت = ورود سرمایه (واریز)، منفی = خروج سرمایه (برداشت) */
  amount: Dec;
  cashTransactionId: string;
}

export interface LedgerState {
  positions: Map<string, PositionState>;
  cash: Dec;
  realizedPnL: Dec;
  dividendsReceived: Dec;
  externalFlows: ExternalFlow[];
  totalCommissions: Dec;
  issues: LedgerIssue[];
}

export interface DerivedCashEntry {
  /** شناسهٔ قطعی و تکرارناپذیر: auto:tx:<id> یا auto:ca:<id> */
  id: string;
  portfolioId: string;
  transactionType: 'buy' | 'sell' | 'dividend' | 'capital_increase_payment';
  /** مبلغ علامت‌دار ریالی */
  amount: string;
  date: string;
  description: string;
  relatedTransactionId: string | null;
  relatedCorporateActionId: string | null;
}

const CA_RANK: Record<CorporateAction['actionType'], number> = {
  symbol_change: 0,
  cash_dividend: 1,
  stock_split: 2,
  bonus_shares: 3,
  capital_increase: 4,
};
const RANK_TX = 5;
const RANK_CASH = 6;

type LedgerEvent =
  | { kind: 'tx'; date: string; rank: number; ts: number; id: string; tx: Transaction }
  | { kind: 'ca'; date: string; rank: number; ts: number; id: string; ca: CorporateAction }
  | { kind: 'cash'; date: string; rank: number; ts: number; id: string; ct: CashTransaction };

function timestampOf(iso: string | undefined): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
}

/** گردش دستی: بدون پیوند به معامله یا رویداد شرکتی */
export function isManualCashTransaction(ct: CashTransaction): boolean {
  return !ct.relatedTransactionId && !ct.relatedCorporateActionId;
}

export function emptyLedgerState(): LedgerState {
  return {
    positions: new Map(),
    cash: Dec(0),
    realizedPnL: Dec(0),
    dividendsReceived: Dec(0),
    externalFlows: [],
    totalCommissions: Dec(0),
    issues: [],
  };
}

export function cloneLedgerState(state: LedgerState): LedgerState {
  const positions = new Map<string, PositionState>();
  state.positions.forEach((p, id) => positions.set(id, { ...p }));
  return {
    positions,
    cash: state.cash,
    realizedPnL: state.realizedPnL,
    dividendsReceived: state.dividendsReceived,
    externalFlows: state.externalFlows.slice(),
    totalCommissions: state.totalCommissions,
    issues: state.issues.slice(),
  };
}

function buildEvents(dataset: LedgerDataset, throughDate?: string): LedgerEvent[] {
  const events: LedgerEvent[] = [];
  for (const tx of dataset.transactions) {
    if (throughDate && tx.transactionDate > throughDate) continue;
    events.push({ kind: 'tx', date: tx.transactionDate, rank: RANK_TX, ts: timestampOf(tx.createdAt), id: tx.id, tx });
  }
  for (const ca of dataset.corporateActions) {
    if (throughDate && ca.date > throughDate) continue;
    events.push({ kind: 'ca', date: ca.date, rank: CA_RANK[ca.actionType] ?? 9, ts: timestampOf(ca.createdAt), id: ca.id, ca });
  }
  for (const ct of dataset.cashTransactions) {
    if (!isManualCashTransaction(ct)) continue; // نسخه‌های مشتق‌شده در Replay بازتولید می‌شوند
    if (throughDate && ct.date > throughDate) continue;
    events.push({ kind: 'cash', date: ct.date, rank: RANK_CASH, ts: timestampOf(ct.createdAt), id: ct.id, ct });
  }
  events.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.ts !== b.ts) return a.ts - b.ts;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return events;
}

function refreshAvg(pos: PositionState): void {
  pos.avgCost = pos.quantity.isZero() ? ZERO : pos.costBasis.div(pos.quantity);
}

function ensurePosition(state: LedgerState, assetId: string): PositionState {
  let pos = state.positions.get(assetId);
  if (!pos) {
    pos = { assetId, quantity: ZERO, costBasis: ZERO, avgCost: ZERO, realizedPnL: ZERO };
    state.positions.set(assetId, pos);
  }
  return pos;
}

interface EventContext {
  state: LedgerState;
  derived: DerivedCashEntry[] | null;
}

function applyTransaction(ctx: EventContext, tx: Transaction): void {
  const { state } = ctx;
  let qty: Dec, price: Dec, commission: Dec;
  try {
    qty = Dec(tx.quantity);
    price = Dec(tx.price);
    commission = Dec(tx.commission || '0');
  } catch {
    state.issues.push({ code: 'invalid_transaction', message: 'مقادیر عددی معامله نامعتبر است.', entityId: tx.id, date: tx.transactionDate, assetId: tx.assetId });
    return;
  }
  if (!qty.isFinite() || !price.isFinite() || !commission.isFinite() || qty.lessThanOrEqualTo(0) || price.lessThan(0) || commission.lessThan(0)) {
    state.issues.push({ code: 'invalid_transaction', message: 'تعداد باید مثبت و قیمت و کارمزد نامنفی باشد.', entityId: tx.id, date: tx.transactionDate, assetId: tx.assetId });
    return;
  }

  if (tx.transactionType === 'buy') {
    const total = qty.times(price).plus(commission);
    const pos = ensurePosition(state, tx.assetId);
    pos.quantity = pos.quantity.plus(qty);
    pos.costBasis = pos.costBasis.plus(total);
    refreshAvg(pos);
    state.cash = state.cash.minus(total);
    state.totalCommissions = state.totalCommissions.plus(commission);
    ctx.derived?.push({
      id: `auto:tx:${tx.id}`,
      portfolioId: tx.portfolioId,
      transactionType: 'buy',
      amount: decToString(total.negated()),
      date: tx.transactionDate,
      description: `خرید ${decToString(qty)} واحد`,
      relatedTransactionId: tx.id,
      relatedCorporateActionId: null,
    });
    return;
  }

  if (tx.transactionType === 'sell') {
    const pos = state.positions.get(tx.assetId);
    const held = pos?.quantity ?? ZERO;
    if (!pos || pos.quantity.lessThan(qty)) {
      state.issues.push({
        code: 'oversell',
        message: `فروش ${decToString(qty)} واحد بیش از موجودی (${decToString(held)} واحد) است.`,
        entityId: tx.id,
        date: tx.transactionDate,
        assetId: tx.assetId,
      });
      return;
    }
    const proceeds = qty.times(price).minus(commission);
    const fullExit = pos.quantity.equals(qty);
    const avgBefore = pos.costBasis.div(pos.quantity);
    const costOfSold = fullExit ? pos.costBasis : avgBefore.times(qty);
    const realized = proceeds.minus(costOfSold);
    pos.quantity = fullExit ? ZERO : pos.quantity.minus(qty);
    pos.costBasis = fullExit ? ZERO : pos.costBasis.minus(costOfSold);
    pos.realizedPnL = pos.realizedPnL.plus(realized);
    refreshAvg(pos);
    state.cash = state.cash.plus(proceeds);
    state.realizedPnL = state.realizedPnL.plus(realized);
    state.totalCommissions = state.totalCommissions.plus(commission);
    ctx.derived?.push({
      id: `auto:tx:${tx.id}`,
      portfolioId: tx.portfolioId,
      transactionType: 'sell',
      amount: decToString(proceeds),
      date: tx.transactionDate,
      description: `فروش ${decToString(qty)} واحد`,
      relatedTransactionId: tx.id,
      relatedCorporateActionId: null,
    });
    return;
  }

  state.issues.push({ code: 'invalid_transaction', message: 'نوع معامله نامعتبر است.', entityId: tx.id, date: tx.transactionDate, assetId: tx.assetId });
}

function applyCorporateAction(ctx: EventContext, ca: CorporateAction): void {
  const { state } = ctx;
  const pos = state.positions.get(ca.assetId);

  switch (ca.actionType) {
    case 'bonus_shares': {
      let ratio: Dec;
      try {
        ratio = Dec(ca.ratio ?? '');
      } catch {
        ratio = Dec(-1);
      }
      if (!ratio.isFinite() || ratio.lessThanOrEqualTo(0)) {
        state.issues.push({ code: 'invalid_corporate_action', message: 'نسبت سهام جایزه نامعتبر است.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
        return;
      }
      if (!pos || pos.quantity.isZero()) return;
      pos.quantity = pos.quantity.times(ONE.plus(ratio));
      refreshAvg(pos);
      return;
    }
    case 'stock_split': {
      let factor: Dec;
      try {
        factor = Dec(ca.ratio ?? '');
      } catch {
        factor = Dec(-1);
      }
      if (!factor.isFinite() || factor.lessThanOrEqualTo(0)) {
        state.issues.push({ code: 'invalid_corporate_action', message: 'ضریب تجزیه/تجمیع نامعتبر است.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
        return;
      }
      if (!pos || pos.quantity.isZero()) return;
      pos.quantity = pos.quantity.times(factor);
      refreshAvg(pos);
      return;
    }
    case 'capital_increase': {
      let ratio: Dec, price: Dec;
      try {
        ratio = Dec(ca.ratio ?? '');
        price = Dec(ca.subscriptionPrice ?? '0');
      } catch {
        ratio = Dec(-1);
        price = Dec(-1);
      }
      if (!ratio.isFinite() || ratio.lessThanOrEqualTo(0) || !price.isFinite() || price.lessThan(0)) {
        state.issues.push({ code: 'invalid_corporate_action', message: 'اطلاعات افزایش سرمایه نامعتبر است.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
        return;
      }
      if (!pos || pos.quantity.isZero()) return;
      const newShares = pos.quantity.times(ratio);
      const paid = newShares.times(price);
      pos.quantity = pos.quantity.plus(newShares);
      if (paid.greaterThan(0)) {
        pos.costBasis = pos.costBasis.plus(paid);
        state.cash = state.cash.minus(paid);
        ctx.derived?.push({
          id: `auto:ca:${ca.id}`,
          portfolioId: ca.portfolioId,
          transactionType: 'capital_increase_payment',
          amount: decToString(paid.negated()),
          date: ca.date,
          description: `پرداخت افزایش سرمایه (${decToString(newShares)} سهم جدید)`,
          relatedTransactionId: null,
          relatedCorporateActionId: ca.id,
        });
      }
      refreshAvg(pos);
      return;
    }
    case 'cash_dividend': {
      let dps: Dec;
      try {
        dps = Dec(ca.dividendPerShare ?? '');
      } catch {
        dps = Dec(-1);
      }
      if (!dps.isFinite() || dps.lessThan(0)) {
        state.issues.push({ code: 'invalid_corporate_action', message: 'مبلغ سود نقدی هر سهم نامعتبر است.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
        return;
      }
      if (!pos || pos.quantity.isZero()) return;
      const amount = pos.quantity.times(dps);
      if (amount.lessThanOrEqualTo(0)) return;
      state.dividendsReceived = state.dividendsReceived.plus(amount);
      state.cash = state.cash.plus(amount);
      ctx.derived?.push({
        id: `auto:ca:${ca.id}`,
        portfolioId: ca.portfolioId,
        transactionType: 'dividend',
        amount: decToString(amount),
        date: ca.date,
        description: `سود نقدی مجمع (${decToString(dps)} ریال به ازای هر سهم)`,
        relatedTransactionId: null,
        relatedCorporateActionId: ca.id,
      });
      return;
    }
    case 'symbol_change': {
      if (!ca.newAssetId || ca.newAssetId === ca.assetId) {
        state.issues.push({ code: 'invalid_symbol_change', message: 'نماد جدید برای رویداد تغییر نماد مشخص نیست.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
        return;
      }
      if (!pos || pos.quantity.isZero()) {
        // دارایی فعالی وجود ندارد؛ فقط نگاشت نماد برای معاملات بعدی معنا ندارد.
        if (pos) state.positions.delete(ca.assetId);
        return;
      }
      const target = ensurePosition(state, ca.newAssetId);
      target.quantity = target.quantity.plus(pos.quantity);
      target.costBasis = target.costBasis.plus(pos.costBasis);
      target.realizedPnL = target.realizedPnL.plus(pos.realizedPnL);
      refreshAvg(target);
      state.positions.delete(ca.assetId);
      return;
    }
    default:
      state.issues.push({ code: 'invalid_corporate_action', message: 'نوع رویداد شرکتی نامعتبر است.', entityId: ca.id, date: ca.date, assetId: ca.assetId });
  }
}

function applyManualCash(ctx: EventContext, ct: CashTransaction): void {
  const { state } = ctx;
  let amount: Dec;
  try {
    amount = Dec(ct.amount);
  } catch {
    state.issues.push({ code: 'invalid_cash_transaction', message: 'مبلغ گردش نقدی نامعتبر است.', entityId: ct.id, date: ct.date });
    return;
  }
  if (!amount.isFinite()) {
    state.issues.push({ code: 'invalid_cash_transaction', message: 'مبلغ گردش نقدی نامعتبر است.', entityId: ct.id, date: ct.date });
    return;
  }

  switch (ct.transactionType) {
    case 'deposit':
      if (amount.lessThanOrEqualTo(0)) {
        state.issues.push({ code: 'invalid_cash_transaction', message: 'مبلغ واریز باید مثبت باشد.', entityId: ct.id, date: ct.date });
        return;
      }
      state.cash = state.cash.plus(amount);
      state.externalFlows.push({ date: ct.date, amount, cashTransactionId: ct.id });
      return;
    case 'withdrawal':
      if (amount.greaterThanOrEqualTo(0)) {
        state.issues.push({ code: 'invalid_cash_transaction', message: 'مبلغ برداشت باید منفی ثبت شود.', entityId: ct.id, date: ct.date });
        return;
      }
      state.cash = state.cash.plus(amount);
      state.externalFlows.push({ date: ct.date, amount, cashTransactionId: ct.id });
      return;
    case 'initial_balance':
      if (amount.isZero()) return;
      state.cash = state.cash.plus(amount);
      state.externalFlows.push({ date: ct.date, amount, cashTransactionId: ct.id });
      return;
    case 'dividend':
      if (amount.lessThanOrEqualTo(0)) {
        state.issues.push({ code: 'invalid_cash_transaction', message: 'مبلغ سود نقدی باید مثبت باشد.', entityId: ct.id, date: ct.date });
        return;
      }
      state.cash = state.cash.plus(amount);
      state.dividendsReceived = state.dividendsReceived.plus(amount);
      return;
    default:
      state.issues.push({
        code: 'invalid_cash_transaction',
        message: 'گردش نقدی خودکار نباید به‌صورت دستی ثبت شود؛ این گردش از معامله یا رویداد شرکتی متناظر مشتق می‌شود.',
        entityId: ct.id,
        date: ct.date,
      });
  }
}

function applyEvent(ctx: EventContext, ev: LedgerEvent): void {
  if (ev.kind === 'tx') applyTransaction(ctx, ev.tx);
  else if (ev.kind === 'ca') applyCorporateAction(ctx, ev.ca);
  else applyManualCash(ctx, ev.ct);
}

/** بازپخش کامل رویدادها تا تاریخ مشخص (شامل خود تاریخ) و برگرداندن وضعیت نهایی */
export function replayLedger(dataset: LedgerDataset, opts: { throughDate?: string; collectDerived?: boolean } = {}): LedgerState {
  const state = emptyLedgerState();
  const ctx: EventContext = { state, derived: opts.collectDerived ? [] : null };
  const events = buildEvents(dataset, opts.throughDate);
  const txIds = new Set<string>();
  const caIds = new Set<string>();
  for (const ev of events) {
    if (ev.kind === 'tx') {
      if (txIds.has(ev.id)) {
        state.issues.push({ code: 'duplicate_transaction_id', message: 'شناسهٔ معامله تکراری است.', entityId: ev.id, date: ev.date });
        continue;
      }
      txIds.add(ev.id);
    } else if (ev.kind === 'ca') {
      if (caIds.has(ev.id)) {
        state.issues.push({ code: 'duplicate_corporate_action_id', message: 'شناسهٔ رویداد شرکتی تکراری است.', entityId: ev.id, date: ev.date });
        continue;
      }
      caIds.add(ev.id);
    }
    applyEvent(ctx, ev);
  }
  return state;
}

/**
 * شبیه‌سازی وضعیت دفتر در پایان هر یک از تاریخ‌های داده‌شده (صعودی) در یک گذر.
 */
export function simulateLedger(
  dataset: LedgerDataset,
  sortedDates: string[],
): Array<{ date: string; state: LedgerState }> {
  const state = emptyLedgerState();
  const ctx: EventContext = { state, derived: null };
  const events = buildEvents(dataset);
  const out: Array<{ date: string; state: LedgerState }> = [];
  let i = 0;
  for (const date of sortedDates) {
    while (i < events.length && events[i].date <= date) {
      applyEvent(ctx, events[i]);
      i++;
    }
    out.push({ date, state: cloneLedgerState(state) });
  }
  return out;
}

/**
 * گردش‌های نقدی مشتق‌شده (خودکار) از معاملات و رویدادهای شرکتی.
 * با همین شناسه‌های قطعی در جدول CashTransactions ذخیره می‌شوند و در Replay دوباره شمرده نمی‌شوند.
 */
export function deriveCashEntries(dataset: LedgerDataset): DerivedCashEntry[] {
  const state = emptyLedgerState();
  const derived: DerivedCashEntry[] = [];
  const ctx: EventContext = { state, derived };
  for (const ev of buildEvents(dataset)) applyEvent(ctx, ev);
  return derived;
}

/**
 * بررسی سازگاری گردش‌های نقدی مشتق‌شدهٔ ذخیره‌شده با آنچه موتور مشتق می‌کند.
 * خروجی: فهرست مغایرت‌ها (خالی = سازگار).
 */
export function verifyMaterializedCash(dataset: LedgerDataset): string[] {
  const problems: string[] = [];
  const derived = deriveCashEntries(dataset);
  const derivedById = new Map(derived.map((d) => [d.id, d]));
  const linkedTx = new Map<string, string[]>();
  const linkedCa = new Map<string, string[]>();

  for (const ct of dataset.cashTransactions) {
    if (!ct.relatedTransactionId && !ct.relatedCorporateActionId) continue;
    if (ct.relatedTransactionId && ct.relatedCorporateActionId) {
      problems.push(`گردش نقدی نمی‌تواند هم‌زمان به معامله و رویداد شرکتی پیوند داشته باشد: ${ct.id}`);
      continue;
    }
    if (ct.relatedTransactionId) {
      const arr = linkedTx.get(ct.relatedTransactionId) ?? [];
      arr.push(ct.id);
      linkedTx.set(ct.relatedTransactionId, arr);
    }
    if (ct.relatedCorporateActionId) {
      const arr = linkedCa.get(ct.relatedCorporateActionId) ?? [];
      arr.push(ct.id);
      linkedCa.set(ct.relatedCorporateActionId, arr);
    }
    const expected = derivedById.get(ct.id);
    if (!expected) {
      problems.push(`گردش نقدی پیونددار بدون والد معتبر یا تکراری است: ${ct.id}`);
    } else if (expected.amount !== ct.amount || expected.transactionType !== ct.transactionType) {
      problems.push(`مبلغ گردش نقدی خودکار با معامله/رویداد متناظر هم‌خوان نیست: ${ct.id}`);
    }
  }
  linkedTx.forEach((ids, txId) => {
    if (ids.length > 1) problems.push(`برای معاملهٔ ${txId} بیش از یک گردش نقدی ثبت شده است.`);
  });
  linkedCa.forEach((ids, caId) => {
    if (ids.length > 1) problems.push(`برای رویداد شرکتی ${caId} بیش از یک گردش نقدی ثبت شده است.`);
  });
  const storedIds = new Set(dataset.cashTransactions.map((c) => c.id));
  for (const d of derived) {
    if (!storedIds.has(d.id)) problems.push(`گردش نقدی خودکار ذخیره نشده است: ${d.id}`);
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/*        دفتر نقدی با ماندهٔ تجمعی و سری ورود/خروج وجه              */
/* ------------------------------------------------------------------ */

export type CashLedgerSource = 'manual' | 'transaction' | 'corporate_action';

/** یک ردیف دفتر نقدی به ترتیب وقوع در دفتر کل، همراه با ماندهٔ نقد پس از آن */
export interface CashLedgerRow {
  /** شناسهٔ همان رکورد ذخیره‌شده در جدول CashTransactions (دستی یا خودکار) */
  id: string;
  date: string;
  transactionType: CashTransactionType;
  /** مبلغ علامت‌دار ریالی (مثبت = ورود وجه، منفی = خروج وجه) */
  amount: Dec;
  /** ماندهٔ نقد پس از اعمال این گردش (ریال) */
  balanceAfter: Dec;
  source: CashLedgerSource;
  relatedTransactionId: string | null;
  relatedCorporateActionId: string | null;
  /** آیا در نمودار ورود/خروج وجه لحاظ می‌شود؟ (خرید و فروش دارایی لحاظ نمی‌شود) */
  includeInFlowChart: boolean;
}

/**
 * دفتر نقدی کامل به همان ترتیبی که موجودی نقد را می‌سازد (همان ترتیب replayLedger).
 * برای هر گردش نقدی — دستی یا خودکار (خرید، فروش، سود نقدی مجمع، پرداخت افزایش سرمایه) — ماندهٔ نقد
 * پس از آن گردش محاسبه می‌شود. شناسهٔ ردیف‌های خودکار همان شناسهٔ قطعی auto:tx:<id> / auto:ca:<id> است؛
 * بنابراین ماندهٔ هر رکورد نمایش‌داده‌شده در دفتر گردش نقدی از روی شناسهٔ آن قابل بازیابی است.
 */
export function buildCashLedger(dataset: LedgerDataset): CashLedgerRow[] {
  const state = emptyLedgerState();
  const derived: DerivedCashEntry[] = [];
  const ctx: EventContext = { state, derived };
  const events = buildEvents(dataset);
  const rows: CashLedgerRow[] = [];
  const txIds = new Set<string>();
  const caIds = new Set<string>();

  for (const ev of events) {
    // همان قاعدهٔ replayLedger: معامله یا رویداد تکراری دوباره اعمال نمی‌شود
    if (ev.kind === 'tx') {
      if (txIds.has(ev.id)) continue;
      txIds.add(ev.id);
    } else if (ev.kind === 'ca') {
      if (caIds.has(ev.id)) continue;
      caIds.add(ev.id);
    }
    const issuesBefore = state.issues.length;
    const derivedBefore = derived.length;
    applyEvent(ctx, ev);

    if (ev.kind === 'cash') {
      // گردش دستی نامعتبر (مثلاً مبلغ با علامت اشتباه) در دفتر اعمال نمی‌شود و نباید مانده نمایش داده شود
      if (state.issues.length > issuesBefore) continue;
      const manualAmount = Dec(ev.ct.amount);
      if (manualAmount.isZero()) continue; // گردش صفر اثری بر دفتر ندارد (اعتبارسنجی نیز آن را نمی‌پذیرد)
      rows.push({
        id: ev.ct.id,
        date: ev.ct.date,
        transactionType: ev.ct.transactionType,
        amount: manualAmount,
        balanceAfter: state.cash,
        source: 'manual',
        relatedTransactionId: null,
        relatedCorporateActionId: null,
        includeInFlowChart: ev.ct.transactionType !== 'buy' && ev.ct.transactionType !== 'sell',
      });
    }
    for (let k = derivedBefore; k < derived.length; k++) {
      const d = derived[k];
      rows.push({
        id: d.id,
        date: d.date,
        transactionType: d.transactionType,
        amount: Dec(d.amount),
        balanceAfter: state.cash,
        source: d.relatedTransactionId ? 'transaction' : 'corporate_action',
        relatedTransactionId: d.relatedTransactionId,
        relatedCorporateActionId: d.relatedCorporateActionId,
        // خرید و فروش دارایی ورود/خروج وجه سرمایه‌ای نیست و در نمودار ورود/خروج وجه لحاظ نمی‌شود
        includeInFlowChart: d.transactionType !== 'buy' && d.transactionType !== 'sell',
      });
    }
  }
  return rows;
}

export interface CashFlowDay {
  date: string;
  /** مجموع ورود وجه در این روز (ریال، مثبت) */
  inflow: Dec;
  /** مجموع خروج وجه در این روز (ریال، مثبت) */
  outflow: Dec;
  /** خالص ورود − خروج (ریال) */
  net: Dec;
}

/**
 * سری روزانهٔ ورود و خروج وجه از دفتر نقدی؛ خرید و فروش دارایی در آن لحاظ نمی‌شود
 * (واریز، برداشت، موجودی اولیه، سود نقدی و پرداخت افزایش سرمایه لحاظ می‌شوند).
 * خروجی صعودی بر اساس تاریخ است و فقط روزهایی را شامل می‌شود که گردش وجه داشته‌اند.
 */
export function buildCashFlowSeries(rows: CashLedgerRow[]): CashFlowDay[] {
  const byDate = new Map<string, { inflow: Dec; outflow: Dec }>();
  for (const r of rows) {
    if (!r.includeInFlowChart || r.amount.isZero()) continue;
    let day = byDate.get(r.date);
    if (!day) {
      day = { inflow: ZERO, outflow: ZERO };
      byDate.set(r.date, day);
    }
    if (r.amount.greaterThan(0)) day.inflow = day.inflow.plus(r.amount);
    else day.outflow = day.outflow.plus(r.amount.abs());
  }
  return Array.from(byDate.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, d]) => ({ date, inflow: d.inflow, outflow: d.outflow, net: d.inflow.minus(d.outflow) }));
}

/** موجودی نقد در پایان یک تاریخ (شامل همهٔ رویدادهای همان تاریخ) */
export function cashBalanceThrough(dataset: LedgerDataset, date: string): Dec {
  return replayLedger(dataset, { throughDate: date }).cash;
}

/** خالص جریان‌های نقدی خارجی (واریز − برداشت) در بازهٔ (afterDate, throughDate] */
export function netExternalFlow(dataset: LedgerDataset, afterDateExclusive: string | null, throughDate: string): Dec {
  let total = ZERO;
  for (const ct of dataset.cashTransactions) {
    if (!isManualCashTransaction(ct)) continue;
    if (ct.transactionType !== 'deposit' && ct.transactionType !== 'withdrawal' && ct.transactionType !== 'initial_balance') continue;
    if (ct.date > throughDate) continue;
    if (afterDateExclusive !== null && ct.date <= afterDateExclusive) continue;
    total = total.plus(Dec(ct.amount));
  }
  return total;
}

/** جهت مورد انتظار علامت مبلغ برای هر نوع گردش نقدی دستی */
export function cashDirectionOf(type: CashTransaction['transactionType']): 'in' | 'out' | 'both' {
  return CASH_TYPE_DIRECTION[type];
}

/** اثر نقدی خالص یک معامله: خرید = −(تعداد×قیمت + کارمزد)، فروش = تعداد×قیمت − کارمزد */
export function transactionNetCashEffect(tx: Transaction): Dec {
  const qty = Dec(tx.quantity);
  const price = Dec(tx.price);
  const commission = Dec(tx.commission || '0');
  const gross = qty.times(price);
  return tx.transactionType === 'buy' ? gross.plus(commission).negated() : gross.minus(commission);
}

export interface TransactionSummary {
  count: number;
  buyCount: number;
  sellCount: number;
  /** مجموع مبلغ خریدها (تعداد×قیمت + کارمزد) */
  buyAmount: Dec;
  /** مجموع خالص دریافتی فروش‌ها (تعداد×قیمت − کارمزد) */
  sellAmount: Dec;
  commission: Dec;
}

/** خلاصهٔ آماری یک فهرست معاملات (برای نمایش در صفحهٔ معاملات) */
export function summarizeTransactions(list: Transaction[]): TransactionSummary {
  let buyCount = 0;
  let sellCount = 0;
  let buyAmount = ZERO;
  let sellAmount = ZERO;
  let commission = ZERO;
  for (const t of list) {
    const qty = Dec(t.quantity);
    const price = Dec(t.price);
    const comm = Dec(t.commission || '0');
    commission = commission.plus(comm);
    if (t.transactionType === 'buy') {
      buyCount++;
      buyAmount = buyAmount.plus(qty.times(price).plus(comm));
    } else {
      sellCount++;
      sellAmount = sellAmount.plus(qty.times(price).minus(comm));
    }
  }
  return { count: list.length, buyCount, sellCount, buyAmount, sellAmount, commission };
}
