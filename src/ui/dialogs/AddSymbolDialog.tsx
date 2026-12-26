import { useMemo } from 'react';
import { useToast } from '@/state/toast';
import { addSymbolToApp } from '@/services/marketData/marketService';
import type { Asset } from '@/core/types';
import { isComparableAsset } from '@/core/types';
import { Modal } from '../components/primitives';
import { SymbolSearchInline } from '../components/SymbolSearchInline';
import type { TsetmcSearchItem } from '@/services/marketData/tsetmc';

export function AddSymbolDialog({
  open,
  onClose,
  mode,
  assets,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'portfolio' | 'benchmark';
  assets: Asset[];
  onAdded?: (asset: Asset) => void;
}) {
  const toast = useToast();
  const existing = useMemo(() => {
    const m = new Map<string, 'portfolio' | 'benchmark'>();
    for (const a of assets) {
      if (mode === 'benchmark') {
        // نماد داخل پرتفوی که هنوز به مقایسه افزوده نشده «portfolio» است تا دکمهٔ افزودن به مقایسه داشته باشد.
        m.set(a.instrumentId, isComparableAsset(a) ? 'benchmark' : 'portfolio');
      } else {
        m.set(a.instrumentId, a.inPortfolio ? 'portfolio' : 'benchmark');
      }
    }
    return m;
  }, [assets, mode]);

  const handlePick = async (item: TsetmcSearchItem) => {
    const res = await addSymbolToApp(
      {
        instrumentId: item.instrumentId,
        symbol: item.symbol,
        name: item.name,
        assetType: item.assetType,
        market: item.market,
      },
      { inPortfolio: mode === 'portfolio' },
    );
    if (!res.ok || !res.asset) {
      toast.error(res.errors[0] ?? 'افزودن نماد ناموفق بود.');
      return;
    }
    if (res.errors.length > 0) {
      toast.warning(`نماد «${res.asset.symbol}» افزوده شد، اما دریافت قیمت آن کامل نشد: ${res.errors[0]}`);
    } else {
      toast.success(mode === 'portfolio' ? `نماد «${res.asset.symbol}» به پرتفوی افزوده شد و قیمت آن دریافت شد.` : `نماد «${res.asset.symbol}» به فهرست مقایسه افزوده شد.`);
    }
    onAdded?.(res.asset);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'portfolio' ? 'افزودن نماد به پرتفوی' : 'افزودن نماد مقایسه'}
      subtitle={
        mode === 'portfolio'
          ? 'نماد سهام، صندوق سرمایه‌گذاری یا صندوق کالایی (طلا و نقره) را جست‌وجو کنید؛ قیمت پایانی و تاریخچهٔ آن از TSETMC دریافت و ذخیره می‌شود.'
          : 'برای مقایسهٔ بازده پرتفوی با نمادهای بورسی، نماد را جست‌وجو و اضافه کنید. نمادهایی که در پرتفوی شما هستند نیز قابل انتخاب‌اند و سری قیمت تعدیل‌شدهٔ آن‌ها دریافت می‌شود.'
      }
    >
      <SymbolSearchInline
        autoFocus
        onPick={handlePick}
        pickLabel={mode === 'portfolio' ? 'افزودن به پرتفوی' : 'افزودن به مقایسه'}
        existingInstrumentIds={existing}
        existingLabel={(s) => (s === 'portfolio' ? 'در پرتفوی' : 'در فهرست مقایسه')}
        pickableExistingStates={mode === 'benchmark' ? ['portfolio'] : ['benchmark']}
      />
    </Modal>
  );
}
