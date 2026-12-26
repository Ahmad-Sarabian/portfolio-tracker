# رهگیر پرتفوی — Personal Portfolio Tracker (Iranian capital market)

A privacy-first, offline-capable, Persian/RTL web app for tracking a personal portfolio on the Tehran Stock Exchange (stocks and listed funds). No registration, no login, no backend: everything lives in the browser's IndexedDB.

## Running

```bash
npm install
npm run dev        # development server on http://127.0.0.1:5173
npm run typecheck  # tsc --noEmit
npm test           # vitest (82 tests: financial engine, snapshots, DB, backup/restore, market search, formatting)
npm run build      # typecheck + production build + PWA service worker into dist/
npm run preview    # serve dist/ on http://127.0.0.1:4173
```

Stack: React 18, TypeScript, Vite 6, Tailwind CSS, Dexie (IndexedDB), Recharts, lucide-react, date-fns, jalaali-js, decimal.js, write-excel-file / read-excel-file, vite-plugin-pwa, Vazirmatn font (bundled locally).

## Architecture

```
src/
  core/                    framework-independent layer (no React, no DOM)
    decimal.ts             Decimal.js configured (precision 34, ROUND_HALF_UP); Dec() factory
    types.ts / constants.ts / calendar.ts / formatting.ts
    validation.ts          pure draft validators shared by dialogs and repositories
    financial/
      ledger.ts            event replay: buys, sells (moving weighted average), cash, corporate actions
      valuation.ts         day value, unrealized/realized/total P&L, price freshness classification
      twr.ts               time-weighted return chain (external flows at beginning of day)
      xirr.ts              money-weighted return (Newton-Raphson + bracketed bisection fallback)
      snapshot.ts          daily end-of-trading-day snapshots (stored, incremental, dirty-aware)
      performance.ts       ranges, base-100 normalization, adjusted-close series, metrics
  db/
    db.ts                  Dexie schema (versioned) — single standard unit: Rial
    sync.ts                ledger replay inside rw transactions, derived cash entries, snapshot rebuild
    repositories.ts        atomic mutation operations (each one a Dexie rw transaction)
    backup.ts              Excel (7 sheets) + JSON backup: build, parse, validate, atomic replace
  services/
    marketData/tsetmc.ts        TSETMC public CDN client (search, quotes, daily history, indices, adjustments)
    marketData/marketService.ts refresh orchestration, incremental history, symbol add, CSV price import
    backupService.ts            browser file download/read for backups
  state/                   live model (useLiveQuery), hash router, refresh context, toasts
  ui/                      pages, dialogs, charts, primitives — presentation only
tests/                     vitest suites (financial engine, performance, IndexedDB + backup)
```

### Financial conventions

- Every amount is stored as a decimal string in **Rial**. Toman is a display-only conversion (÷ 10) applied in `formatting.ts`.
- Engine output is recomputed from plain data with pure functions; the UI never performs financial arithmetic.
- Buy: cash −(qty × price + commission); commission is added to cost basis. Sell: cash +(qty × price − commission); realized P&L = net proceeds − cost basis of units sold. Overselling is rejected.
- Total P&L = realized + unrealized + cash dividends received (no double counting). Identity checked in tests: value − net invested = total P&L.
- Same-date ordering: corporate actions first (symbol change, cash dividend, split, bonus, capital increase), then transactions, then manual cash. Derived cash entries for buys/sells/dividends/capital-increase payments are materialized with deterministic ids (`auto:tx:<id>`, `auto:ca:<id>`) and ignored during replay; `verifyMaterializedCash` checks consistency.
- TWR: `r_t = V_t / (V_(t−1) + F_t) − 1` where `F_t` are external flows only (deposit, withdrawal, signed initial balance). Dividends and capital-increase payments are internal. Chain becomes invalid (null, never a wrong number) on missing prices, partial snapshots or non-positive denominators.
- XIRR: investor-view external flows vs terminal value; returns `ok | insufficient_data | no_sign_change | no_convergence`.
- Daily history: stored snapshots (not rebuilt from current state on read) for every trading day from the first ledger event; trading calendar comes from stored index dates (or market price dates as a fallback) plus the last market date. Holidays produce no snapshot. Past edits/deletes/CA changes rebuild from the affected date in the same atomic transaction. Unchanged snapshots keep their original `createdAt`.

### Data sources (direct from browser, no proxy)

| Data | Endpoint (TSETMC public CDN) |
| --- | --- |
| Symbol search | `/Instrument/GetInstrumentSearch/{query}` |
| Closing / last price | `/ClosingPrice/GetClosingPriceInfo/{insCode}` |
| Daily price history | `/ClosingPrice/GetClosingPriceDailyList/{insCode}/0` |
| TEDPIX & equal-weight index history | `/Index/GetIndexB2History/{code}` |
| Market overview (last trading day) | `/MarketData/GetMarketOverview/1` |
| Price adjustments (comparable symbols) | `/ClosingPrice/GetPriceAdjustList/{insCode}` |

Symbol search covers stocks, listed funds and **exchange-traded commodity funds (gold and silver)**. In TSETMC these funds come back with `flow=7` and the board «صندوق های کالایی» (the same `flow` also carries physical commodity-exchange items such as pistachio, corn, saffron and salaf certificates, which are filtered out). For queries containing «نقره» or «طلا» the search also adds matching commodity funds from the «کالای» listing, because some funds (e.g. نقران, نقراط, کهربا) do not carry those words in their name or symbol.

### Performance comparison with portfolio symbols

Performance comparison is not limited to index-level benchmarks. A symbol already in the portfolio can also be compared against the portfolio: in the «نماد مقایسه» dialog, a portfolio symbol shows the «در پرتفوی» badge **and** an «افزودن به مقایسه» button. Selecting it sets the optional flag `Asset.inComparison = true` (portfolio flag, transactions and prices stay untouched; `isComparableAsset(a)` = `!a.inPortfolio || a.inComparison === true`). From then on it appears as a chip in the comparison section, its adjusted closing prices are fetched (`GetPriceAdjustList`), and removing its chip only removes it from comparison (`removeAssetFromComparison`) instead of deleting the asset — only benchmark-only symbols are deleted. `inComparison` is an optional `Assets` column in the Excel backup, so Excel files created by older versions (without the column) still import; JSON backups carry it as-is.

### Cash ledger & charts

- `buildCashLedger(dataset)` replays the ledger in the same order used for the cash balance and returns every cash entry (manual and auto entries for buys, sells, CA dividends and capital-increase payments) with its **running cash balance after that entry**. The Cash page shows this balance under each ledger row.
- `buildCashFlowSeries(rows)` groups cash inflows/outflows per day **excluding buy and sell entries** (deposits, withdrawals, initial balance, dividends and capital-increase payments are included). The Cash page renders this as a bar chart and the daily cash balance (from stored snapshots) as a separate area chart.

Each stored price carries its date, source (`tsetmc | manual | file`) and receive timestamp. Freshness is classified against the last market trading day; stale prices are labelled «قیمت قدیمی» and never presented as current. Network failures keep the last valid data untouched.

### Backup / restore

- **Excel (.xlsx)** — 7 sheets: Portfolio, Assets, Transactions, Cash Transactions, Daily History, Market Data, Corporate Actions. Decimals are written as text to preserve precision. Re-import validates headers, types, uniqueness, foreign keys, ledger replay, cash consistency and snapshot identities.
- **Full JSON** — everything above plus index history, price adjustments and settings.
- **Market price CSV** — `symbol,date,closingPriceRial,lastPriceRial` template (Jalali or Gregorian dates) as a fallback when TSETMC is unreachable.
- Restore validates the whole file first, shows stats/errors/warnings, asks for explicit confirmation, and replaces data in one atomic IndexedDB transaction (previous data stays intact on any error).

## Known limitations / not implemented in v1

- **NAV of funds**: no reliable public endpoint was found (`Fund/GetETFByInsCode` fails, `instrumentInfo.nav` returns 0). NAV is stored as `null` and shown as «در دسترس نیست»; fund prices come from market closes.
- **Corporate actions** (capital increase, bonus shares, cash dividend, split/consolidation, symbol change) are entered manually; no automated official feed is consumed.
- **Live intraday quotes / order book / client-type data** are not used; the app works with closing prices and daily history.
- The TSETMC CDN is an unofficial public service and may be temporarily unavailable or change shape; the app degrades to stored data and manual entry.

## Tests

- `tests/financial/ledger.test.ts` — single/multiple buys, partial/full sells, oversell rejection, commissions, realized/unrealized P&L, total value, deposits/withdrawals, cash dividends, capital increase/bonus/split/symbol change, editing/deleting past transactions, validation, unpriced and stale prices, historical carry-forward, running cash balance per entry and the cash inflow/outflow series.
- `tests/financial/performance.test.ts` — TWR (with external flows), XIRR (incl. Excel-documented example and invalid statuses), base-100 normalization, adjusted-close series, snapshot builder (holiday omission, recompute on past edits, partial flags, accounting identity).
- `tests/market.test.ts` — TSETMC search classification: gold/silver commodity funds (`flow=7`, board «صندوق های کالایی») accepted, commodity-exchange items and derivatives rejected, augmented silver/gold search results, graceful fallback when the supplementary lookup fails.
- `tests/formatting.test.ts` — Persian digits, Rial/Toman display conversion, single sign for negative money/percent values.
- `tests/db.test.ts` — Dexie repositories with fake-indexeddb: mutation cycles, derived cash, snapshot recompute, freshness, Excel/JSON round trips, invalid imports leave the DB unchanged, atomic replace idempotence, adding/removing a portfolio symbol to/from performance comparison (flag-only toggle, no deletion) and Excel/JSON backup compatibility of `inComparison` (incl. old Excel files without the column).
