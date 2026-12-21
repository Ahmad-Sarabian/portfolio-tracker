import { Dec, decToString } from '@/core/decimal';
import { RIAL_PER_TOMAN } from '@/core/constants';
import { normalizeNumericInput } from '@/core/formatting';
import type { CurrencyUnit } from '@/core/types';

/** ابزار فرم‌ها: تبدیل واحد نمایش (ریال/تومان) به واحد ذخیره‌سازی (ریال) و برعکس — فقط برای ورودی/پیش‌پر کردن فیلدها */

function factor(unit: CurrencyUnit): Dec {
  return unit === 'IRT' ? Dec(RIAL_PER_TOMAN) : Dec(1);
}

/** ورودی کاربر به واحد نمایش → رشتهٔ ریالی canonical؛ در صورت نامعتبر بودن null */
export function displayInputToRial(input: string, unit: CurrencyUnit): string | null {
  const cleaned = normalizeNumericInput(input);
  if (cleaned === '' || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
  try {
    const d = Dec(cleaned);
    if (!d.isFinite()) return null;
    return decToString(d.times(factor(unit)));
  } catch {
    return null;
  }
}

/** مقدار ریالی ذخیره‌شده → متن قابل ویرایش در فیلد ورودی (به واحد نمایش، ارقام لاتین) */
export function rialToDisplayInput(rial: string | null | undefined, unit: CurrencyUnit): string {
  if (rial === null || rial === undefined || rial === '') return '';
  try {
    return decToString(Dec(rial).div(factor(unit)));
  } catch {
    return '';
  }
}

/** ورودی درصد (مثلاً ۲۰ یا ۱۲٫۵) → نسبت اعشاری (۰٫۲) */
export function percentInputToRatio(input: string): string | null {
  const cleaned = normalizeNumericInput(input);
  if (cleaned === '' || cleaned === '-') return null;
  try {
    const d = Dec(cleaned);
    if (!d.isFinite() || d.lessThanOrEqualTo(0)) return null;
    return decToString(d.div(100));
  } catch {
    return null;
  }
}

export function ratioToPercentInput(ratio: string | null | undefined): string {
  if (!ratio) return '';
  try {
    return decToString(Dec(ratio).times(100));
  } catch {
    return '';
  }
}

/** ورودی سادهٔ عددی → رشتهٔ canonical (برای نسبت‌ها/ضریب‌ها) */
export function numericInputToCanonical(input: string): string | null {
  const cleaned = normalizeNumericInput(input);
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  try {
    const d = Dec(cleaned);
    if (!d.isFinite()) return null;
    return decToString(d);
  } catch {
    return null;
  }
}
