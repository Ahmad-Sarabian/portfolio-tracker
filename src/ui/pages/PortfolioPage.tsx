import { useMemo, useState } from 'react';
import { CalendarCog, ChevronLeft, Plus, Search, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { decToString } from '@/core/decimal';
import { formatDateTimeTehran, formatMoney, formatPercent, formatPrice, formatQuantity, displayUnitLabel } from '@/core/formatting';
import { useHashRoute } from '@/state/useHashRoute';
import type { PortfolioModel } from '@/state/usePortfolioModel';
import { classifyFreshness, type AssetValuation } from '@/core/financial/valuation';
import type { Asset } from '@/core/types';
import { Badge, Button, Card, EmptyState, SectionHeader, TextInput } from '../components/primitives';
import { SymbolAvatar } from '../components/SymbolAvatar';
import { signToneClass } from '../components/displayHelpers';
import { cn } from '../cn';
import { AddSymbolDialog } from '../dialogs/AddSymbolDialog';
import { CorporateActionDialog } from '../dialogs/CorporateActionDialog';
import { AssetDetailDrawer, PriceFreshnessBadge } from './AssetDetailDrawer';

interface Row {
  asset: Asset;
  valuation: AssetValuation | null;
}

function WeightBar({ weight }: { weight: string }) {
  const pct = Math.max(0, Math.min(100, Number(weight) * 100));
  return (
    <div className="h-1.5 w-full max-w-[84px] overflow-hidden rounded-full bg-paper-deep" title={`${formatPercent(weight)} از کل پرتفوی`}>
      <div className="h-full rounded-full bg-brass-400" style={{ width: `${Math.max(pct, 2)}%` }} />
    </div>
  );
}

export function PortfolioPage({ model }: { model: PortfolioModel }) {
  const { params, navigate } = useHashRoute();
  const unit = model.portfolio?.settings.displayUnit ?? 'IRT';
  const unitLabel = displayUnitLabel(unit);
  const v = model.valuation;
  const [addOpen, setAddOpen] = useState(false);
  const [caOpen, setCaOpen] = useState(false);
  const [query, setQuery] = useState('');
  const selectedAssetId = params.asset && model.assetsById.has(params.asset) ? params.asset : null;

  const closeDrawer = () => navigate('portfolio');
  const openDrawer = (id: string) => navigate('portfolio', { asset: id });

  const rows: Row[] = useMemo(() => {
    const q = query.trim();
    const list: Row[] = model.assets
      .filter((a) => a.inPortfolio)
      .map((asset) => ({ asset, valuation: v.positions.find((p) => p.assetId === asset.id) ?? null }));
    const filtered = q ? list.filter((r) => r.asset.symbol.includes(q) || r.asset.name.includes(q)) : list;
    return filtered.sort((a, b) => {
      const av = a.valuation?.marketValue.toNumber() ?? -1;
      const bv = b.valuation?.marketValue.toNumber() ?? -1;
      if (av !== bv) return bv - av;
      return a.asset.symbol.localeCompare(b.asset.symbol, 'fa');
    });
  }, [model.assets, v.positions, query]);

  const activeRows = rows.filter((r) => r.valuation && r.valuation.quantity.greaterThan(0));
  const idleRows = rows.filter((r) => !r.valuation || r.valuation.quantity.isZero());

  // آخرین قیمت پایانی ذخیره‌شده برای نمادهای بدون موجودی (فقط نمایش؛ موتور ارزش‌گذاری برای موجودی صفر موقعیتی نمی‌سازد)
  const latestPriceFor = (assetId: string): { closingPrice: string; freshness: string } | null => {
    const row = model.latestMarketData[assetId];
    if (!row || !row.closingPrice) return null;
    return { closingPrice: row.closingPrice, freshness: classifyFreshness(row.date, row.source, model.marketStatus.lastMarketDate) };
  };

  const summary = [
    { label: 'بهای تمام‌شدهٔ دارایی‌ها', value: formatMoney(decToString(v.costBasisTotal), unit, { withUnit: true }), tone: 'text-ink-900' },
    { label: 'ارزش روز دارایی‌ها', value: formatMoney(decToString(v.totalAssetValue), unit, { withUnit: true }), tone: 'text-ink-900' },
    { label: 'سود و زیان تحقق‌نیافته', value: formatMoney(decToString(v.unrealizedPnL), unit, { signed: true, withUnit: true }), tone: signToneClass(decToString(v.unrealizedPnL)) },
    { label: 'سود و زیان تحقق‌یافته', value: formatMoney(decToString(v.realizedPnL), unit, { signed: true, withUnit: true }), tone: signToneClass(decToString(v.realizedPnL)) },
  ];

  return (
    <div className="space-y-5">
      {/* خلاصه */}
      <section className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {summary.map((s) => (
          <Card key={s.label} className="min-w-0 px-3 py-3 sm:px-4 sm:py-3.5">
            <div className="text-[11px] leading-4 text-ink-500 sm:text-[11.5px]">{s.label}</div>
            <div className={cn('num mt-1 text-[13px] font-extrabold leading-6 min-[380px]:text-[14.5px] sm:text-[17px]', s.tone)}>{s.value}</div>
          </Card>
        ))}
      </section>

      {/* نوار ابزار */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:min-w-[180px] sm:flex-1">
          <TextInput value={query} onChange={(e) => setQuery(e.target.value)} placeholder="جست‌وجوی نماد در پرتفوی…" className="pl-9" aria-label="جست‌وجوی نماد" />
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <Button variant="secondary" icon={<CalendarCog size={16} />} onClick={() => setCaOpen(true)} disabled={model.assets.filter((a) => a.inPortfolio).length === 0}>
            رویداد شرکتی
          </Button>
          <Button icon={<Plus size={16} />} onClick={() => setAddOpen(true)}>
            افزودن نماد
          </Button>
        </div>
      </div>

      {/* جدول دسکتاپ */}
      <Card className="hidden overflow-hidden md:block">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Wallet size={22} />}
            title="هنوز نمادی به پرتفوی اضافه نشده است"
            description="نماد سهام یا صندوق سرمایه‌گذاری را از TSETMC جست‌وجو و اضافه کنید تا قیمت پایانی و تاریخچهٔ آن ذخیره شود."
            action={
              <Button icon={<Plus size={16} />} onClick={() => setAddOpen(true)}>
                افزودن نماد
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-right">
              <thead>
                <tr className="border-b border-paper-line bg-paper-deep/50 text-[11.5px] font-semibold text-ink-500">
                  <th className="px-4 py-3 font-semibold">نماد</th>
                  <th className="px-3 py-3 font-semibold">تعداد</th>
                  <th className="px-3 py-3 font-semibold">میانگین خرید</th>
                  <th className="px-3 py-3 font-semibold">
                    قیمت روز <span className="font-normal text-ink-400">({unitLabel})</span>
                  </th>
                  <th className="px-3 py-3 font-semibold">ارزش روز</th>
                  <th className="px-3 py-3 font-semibold">سود و زیان</th>
                  <th className="px-3 py-3 font-semibold">درصد بازده</th>
                  <th className="px-4 py-3 font-semibold">وزن در پرتفوی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-paper-line/70">
                {rows.map(({ asset, valuation: p }) => {
                  const active = !!p && p.quantity.greaterThan(0);
                  return (
                    <tr key={asset.id} className="cursor-pointer transition-colors hover:bg-brass-50/40" onClick={() => openDrawer(asset.id)}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <SymbolAvatar symbol={asset.symbol} size="sm" />
                          <div className="min-w-0">
                            <div className="font-bold text-ink-900">{asset.symbol}</div>
                            <div className="max-w-[190px] truncate text-[11px] text-ink-400">{asset.name}</div>
                          </div>
                        </div>
                      </td>
                      {active && p ? (
                        <>
                          <td className="num px-3 py-3 text-[13px] font-semibold text-ink-800">{formatQuantity(decToString(p.quantity))}</td>
                          <td className="num px-3 py-3 text-[13px] text-ink-700">{formatPrice(decToString(p.avgCost), unit)}</td>
                          <td className="px-3 py-3">
                            <div className="num text-[13px] font-semibold text-ink-800">{p.isPriced ? formatPrice(decToString(p.price!), unit) : '—'}</div>
                            <div className="mt-0.5">
                              <PriceFreshnessBadge freshness={p.freshness} />
                            </div>
                          </td>
                          <td className="num px-3 py-3 text-[13px] font-bold text-ink-900">{formatMoney(decToString(p.marketValue), unit)}</td>
                          <td className={cn('num px-3 py-3 text-[13px] font-semibold', p.isPriced ? signToneClass(decToString(p.unrealizedPnL)) : 'text-ink-400')}>
                            {p.isPriced ? formatMoney(decToString(p.unrealizedPnL), unit, { signed: true }) : 'در انتظار قیمت'}
                          </td>
                          <td className="px-3 py-3">
                            <span className={cn('num inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-bold', p.isPriced ? (p.unrealizedPnL.isNegative() ? 'bg-loss-soft text-loss-strong' : p.unrealizedPnL.isPositive() ? 'bg-gain-soft text-gain-strong' : 'bg-ink-900/5 text-ink-600') : 'bg-ink-900/5 text-ink-400')}>
                              {p.isPriced ? (p.unrealizedPnLPercent !== null ? formatPercent(p.unrealizedPnLPercent, { signed: true }) : '—') : '—'}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <WeightBar weight={decToString(p.weight)} />
                              <span className="num text-[12px] font-semibold text-ink-700">{formatPercent(p.weight)}</span>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="num px-3 py-3 text-[13px] text-ink-400">۰</td>
                          <td className="px-3 py-3 text-[12px] text-ink-400">—</td>
                          <td className="px-3 py-3">
                            {(() => {
                              const lp = latestPriceFor(asset.id);
                              return lp ? (
                                <>
                                  <div className="num text-[13px] font-medium text-ink-700">{formatPrice(lp.closingPrice, unit)}</div>
                                  <div className="mt-0.5">
                                    <PriceFreshnessBadge freshness={lp.freshness} />
                                  </div>
                                </>
                              ) : (
                                <PriceFreshnessBadge freshness="none" />
                              );
                            })()}
                          </td>
                          <td className="px-3 py-3 text-[12px] text-ink-400">بدون موجودی</td>
                          <td className="px-3 py-3 text-[12px] text-ink-400">—</td>
                          <td className="px-3 py-3 text-[12px] text-ink-400">—</td>
                          <td className="px-4 py-3">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-brass-700 hover:text-brass-900"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDrawer(asset.id);
                              }}
                            >
                              جزئیات و ثبت خرید <ChevronLeft size={13} />
                            </button>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* کارت‌های موبایل */}
      <div className="space-y-3 md:hidden">
        {rows.length === 0 ? (
          <Card>
            <EmptyState
              icon={<Wallet size={22} />}
              title="هنوز نمادی به پرتفوی اضافه نشده است"
              description="نماد سهام یا صندوق سرمایه‌گذاری را از TSETMC جست‌وجو و اضافه کنید."
              action={
                <Button icon={<Plus size={16} />} onClick={() => setAddOpen(true)}>
                  افزودن نماد
                </Button>
              }
            />
          </Card>
        ) : (
          rows.map(({ asset, valuation: p }) => {
            const active = !!p && p.quantity.greaterThan(0);
            return (
              <button key={asset.id} type="button" onClick={() => openDrawer(asset.id)} className="card block w-full p-3.5 text-right transition-colors active:bg-paper-soft sm:p-4">
                <div className="flex items-start gap-3">
                  <SymbolAvatar symbol={asset.symbol} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold leading-6 text-ink-900">{asset.symbol}</span>
                      {active && p ? (
                        <span className="num whitespace-nowrap text-[15px] font-extrabold leading-6 text-ink-900">{formatMoney(decToString(p.marketValue), unit)}</span>
                      ) : (
                        <Badge tone="outline">بدون موجودی</Badge>
                      )}
                    </div>
                    <div className="truncate text-[11.5px] text-ink-500">{asset.name}</div>
                  </div>
                </div>
                {active && p ? (
                  <>
                    <div className="mt-3 grid grid-cols-3 gap-1.5 text-[11px] sm:gap-2">
                      <div className="min-w-0 rounded-xl bg-paper-soft px-2 py-2 sm:px-2.5">
                        <div className="text-[10.5px] text-ink-500">تعداد</div>
                        <div className="num mt-0.5 truncate font-bold text-ink-800">{formatQuantity(decToString(p.quantity))}</div>
                      </div>
                      <div className="min-w-0 rounded-xl bg-paper-soft px-2 py-2 sm:px-2.5">
                        <div className="text-[10.5px] text-ink-500">میانگین خرید</div>
                        <div className="num mt-0.5 truncate font-bold text-ink-800">{formatPrice(decToString(p.avgCost), unit)}</div>
                      </div>
                      <div className="min-w-0 rounded-xl bg-paper-soft px-2 py-2 sm:px-2.5">
                        <div className="text-[10.5px] text-ink-500">قیمت روز</div>
                        <div className="num mt-0.5 truncate font-bold text-ink-800">{p.isPriced ? formatPrice(decToString(p.price!), unit) : '—'}</div>
                      </div>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[12px]">
                      <div className="flex items-center gap-1.5">
                        <PriceFreshnessBadge freshness={p.freshness} />
                        <span className="num text-ink-500">وزن {formatPercent(p.weight)}</span>
                      </div>
                      <div className={cn('num whitespace-nowrap font-bold', p.isPriced ? signToneClass(decToString(p.unrealizedPnL)) : 'text-ink-400')}>
                        {p.isPriced ? (
                          <>
                            {formatMoney(decToString(p.unrealizedPnL), unit, { signed: true })} <span className="text-[11px]">({formatPercent(p.unrealizedPnLPercent, { signed: true })})</span>
                          </>
                        ) : (
                          'در انتظار قیمت'
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  (() => {
                    const lp = latestPriceFor(asset.id);
                    return (
                      <>
                        <div className="mt-3 flex items-center justify-between gap-2 text-[12px]">
                          <span className="flex items-center gap-1.5 text-ink-500">
                            {lp ? (
                              <>
                                قیمت پایانی: <span className="num font-semibold text-ink-800">{formatPrice(lp.closingPrice, unit)}</span>
                              </>
                            ) : (
                              'قیمتی برای این نماد ثبت نشده است'
                            )}
                          </span>
                          <PriceFreshnessBadge freshness={lp?.freshness ?? 'none'} />
                        </div>
                        <div className="mt-2.5 flex items-center justify-between text-[12px] text-brass-700">
                          <span>جزئیات، ثبت خرید یا حذف نماد</span>
                          <ChevronLeft size={15} />
                        </div>
                      </>
                    );
                  })()
                )}
              </button>
            );
          })
        )}
      </div>

      {/* یادداشت */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-400">
        <span>
          ارزش روز بر اساس آخرین قیمت پایانی ذخیره‌شده محاسبه می‌شود. آخرین دریافت دادهٔ بازار:{' '}
          <span className="font-medium text-ink-600">{model.marketStatus.fetchedAt ? formatDateTimeTehran(model.marketStatus.fetchedAt) : 'هنوز انجام نشده'}</span>
        </span>
        <span className="inline-flex items-center gap-1">
          {activeRows.length > 0 ? (
            <>
              {v.totalPnL.isNegative() ? <TrendingDown size={13} className="text-loss" /> : <TrendingUp size={13} className="text-gain" />}
              سود و زیان کل پرتفوی: <span className={cn('num font-semibold', signToneClass(decToString(v.totalPnL)))}>{formatMoney(decToString(v.totalPnL), unit, { signed: true, withUnit: true })}</span>
            </>
          ) : null}
        </span>
      </div>
      {idleRows.length > 0 && activeRows.length > 0 ? (
        <p className="text-[11.5px] text-ink-400">{idleRows.length} نماد بدون موجودی در فهرست وجود دارد؛ برای ثبت خرید یا حذف آن‌ها روی نماد بزنید.</p>
      ) : null}

      <AddSymbolDialog open={addOpen} onClose={() => setAddOpen(false)} mode="portfolio" assets={model.assets} />
      <CorporateActionDialog open={caOpen} onClose={() => setCaOpen(false)} model={model} />
      <AssetDetailDrawer assetId={selectedAssetId} model={model} onClose={closeDrawer} />
    </div>
  );
}
