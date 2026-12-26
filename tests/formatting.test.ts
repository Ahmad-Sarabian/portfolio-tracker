import { describe, expect, it } from 'vitest';
import { displayUnitLabel, formatDecimal, formatMoney, formatPercent, formatPrice, formatQuantity, normalizeNumericInput, toPersianDigits } from '@/core/formatting';

describe('لایهٔ قالب‌بندی نمایش — ارقام فارسی، واحد ریال/تومان و علامت مبالغ منفی', () => {
  it('ارقام و جداکننده‌ها فارسی هستند', () => {
    expect(formatDecimal('1234567')).toBe('۱٬۲۳۴٬۵۶۷');
    expect(formatDecimal('1234.5', { maxFractionDigits: 2 })).toBe('۱٬۲۳۴٫۵');
    expect(formatDecimal(1.234, { maxFractionDigits: 2 })).toBe('۱٫۲۳');
    expect(toPersianDigits('1405/09/29')).toBe('۱۴۰۵/۰۹/۲۹');
    expect(normalizeNumericInput('۱٬۲۳۴٫۵')).toBe('1234.5');
  });

  it('تبدیل ریال به تومان فقط در نمایش و بدون تغییر مقدار انجام می‌شود', () => {
    expect(formatMoney('1500000', 'IRT')).toBe('۱۵۰٬۰۰۰');
    expect(formatMoney('1500000', 'IRR')).toBe('۱٬۵۰۰٬۰۰۰');
    expect(formatMoney('1500000', 'IRT', { withUnit: true })).toBe('۱۵۰٬۰۰۰ تومان');
    expect(formatMoney('1500000', 'IRR', { withUnit: true })).toBe('۱٬۵۰۰٬۰۰۰ ریال');
    expect(displayUnitLabel('IRT')).toBe('تومان');
    expect(displayUnitLabel('IRR')).toBe('ریال');
    expect(formatPrice('6530500', 'IRT')).toBe('۶۵۳٬۰۵۰');
    expect(formatPrice('6530500', 'IRR')).toBe('۶٬۵۳۰٬۵۰۰');
  });

  it('مبلغ منفی فقط یک علامت منها دارد (نه منها + خط تیره لاتین)', () => {
    const neg = formatMoney('-1000000000', 'IRT', { signed: true });
    expect(neg).toBe('−۱۰۰٬۰۰۰٬۰۰۰');
    expect(neg).not.toContain('-');
    expect(formatMoney('-1000000000', 'IRT', { withUnit: true })).toBe('−۱۰۰٬۰۰۰٬۰۰۰ تومان');
    expect(formatMoney('-1234567', 'IRT')).toBe('−۱۲۳٬۴۵۶٫۷');
    expect(formatMoney('-1500000', 'IRR', { signed: true })).toBe('−۱٬۵۰۰٬۰۰۰');
  });

  it('مبلغ مثبت با گزینهٔ signed علامت + دارد و صفر بدون علامت است', () => {
    expect(formatMoney('5000000', 'IRT', { signed: true })).toBe('+۵۰۰٬۰۰۰');
    expect(formatMoney('0', 'IRT', { signed: true })).toBe('۰');
    expect(formatMoney('0', 'IRT', { withUnit: true })).toBe('۰ تومان');
    // مبلغ بسیار کوچک منفی که پس از گرد کردن صفر نمایش داده می‌شود نباید «−۰» شود
    expect(formatMoney('-0.01', 'IRR', { signed: true })).toBe('۰');
  });

  it('درصد منفی/مثبت فقط یک علامت دارد', () => {
    expect(formatPercent('-0.0123', { signed: true })).toBe('−۱٫۲۳٪');
    expect(formatPercent('-0.0123')).toBe('−۱٫۲۳٪');
    expect(formatPercent('0.05', { signed: true })).toBe('+۵٪');
    expect(formatPercent('0.012345', { maxFractionDigits: 1 })).toBe('۱٫۲٪');
    expect(formatPercent('0', { signed: true })).toBe('۰٪');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent('-0.00001', { signed: true })).toBe('۰٪');
  });

  it('مقادیر خالی و تعدادها', () => {
    expect(formatMoney(null, 'IRT')).toBe('—');
    expect(formatMoney(undefined, 'IRT')).toBe('—');
    expect(formatQuantity('1500')).toBe('۱٬۵۰۰');
    expect(formatQuantity('0.125')).toBe('۰٫۱۲۵');
  });
});
