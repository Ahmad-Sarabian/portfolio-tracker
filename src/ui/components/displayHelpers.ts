import { displayUnitLabel } from '@/core/formatting';
import type { CurrencyUnit } from '@/core/types';

/** برچسب کوتاه واحد (برای کنار اعداد و نمودارها) */
export function currencyUnitLabelShort(unit: CurrencyUnit): string {
  return displayUnitLabel(unit);
}

export function signToneClass(value: number | string | null | undefined): string {
  if (value === null || value === undefined) return 'text-ink-500';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n === 0) return 'text-ink-600';
  return n > 0 ? 'text-gain' : 'text-loss';
}
