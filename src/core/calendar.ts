import jalaali from 'jalaali-js';

/**
 * ابزارهای تقویم: تبدیل شمسی/میلادی، تاریخ امروز تهران و مقایسهٔ تاریخ‌ها.
 * تاریخ‌های دامنه به‌صورت رشتهٔ ISO 'YYYY-MM-DD' (میلادی) نگهداری می‌شوند.
 */

export const TEHRAN_TIMEZONE = 'Asia/Tehran';

export const JALALI_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

export const JALALI_WEEKDAYS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface JalaliDate {
  jy: number;
  jm: number;
  jd: number;
}

export function isValidISODate(value: string): boolean {
  if (!ISO_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isoToJalali(iso: string): JalaliDate {
  const [gy, gm, gd] = iso.split('-').map(Number);
  const j = jalaali.toJalaali(gy, gm, gd);
  return { jy: j.jy, jm: j.jm, jd: j.jd };
}

/** تبدیل شمسی به ISO میلادی؛ در صورت نامعتبر بودن null برمی‌گرداند. */
export function jalaliToIso(jy: number, jm: number, jd: number): string | null {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) return null;
  if (jy < 1200 || jy > 1600) return null;
  if (!jalaali.isValidJalaaliDate(jy, jm, jd)) return null;
  const g = jalaali.toGregorian(jy, jm, jd);
  return `${String(g.gy).padStart(4, '0')}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}`;
}

export function jalaliMonthLength(jy: number, jm: number): number {
  return jalaali.jalaaliMonthLength(jy, jm);
}

export function isoToCompact(iso: string): string {
  return iso.replace(/-/g, '');
}

/** '20261220' → '2026-12-20'؛ ورودی نامعتبر → null */
export function compactToIso(compact: string | number): string | null {
  const s = String(compact).trim();
  if (!/^\d{8}$/.test(s)) return null;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return isValidISODate(iso) ? iso : null;
}

/** تاریخ امروز به وقت تهران */
export function todayTehran(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TEHRAN_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** ساعت جاری تهران به صورت 'HH:mm' */
export function timeTehran(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TEHRAN_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('hour')}:${get('minute')}`;
}

export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

/** تعداد روزهای میلادی بین دو تاریخ (b − a) */
export function daysBetweenISO(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/** روز هفتهٔ شمسی: ۰ = شنبه ... ۶ = جمعه */
export function jalaliWeekday(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const gDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return (gDay + 1) % 7; // Sat→0, Sun→1, ..., Fri→6
}

/** نام روز هفتهٔ شمسی برای تاریخ ISO */
export function toJalaliWeekdayName(iso: string): string {
  return JALALI_WEEKDAYS[jalaliWeekday(iso)];
}

/** جابه‌جایی ماه میلادی (delta منفی = عقب‌تر) با حفظ روز؛ در صورت نبودن روز، آخرین روز ماه */
export function shiftMonthsISO(iso: string, deltaMonths: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = ((total % 12) + 12) % 12 + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

/** بازهٔ ماه شمسی را به ISO ابتدا و انتهای ماه برمی‌گرداند */
export function jalaliMonthRange(jy: number, jm: number): { start: string; end: string } {
  const start = jalaliToIso(jy, jm, 1)!;
  const end = jalaliToIso(jy, jm, jalaliMonthLength(jy, jm))!;
  return { start, end };
}

export function compareISO(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function minISO(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a < b ? a : b;
}

export function maxISO(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}

/** تاریخ ISO → رشتهٔ شمسی با ارقام لاتین 'YYYY/MM/DD' (برای ورودی‌ها و کلیدها) */
export function isoToJalaliNumeric(iso: string): string {
  const j = isoToJalali(iso);
  return `${j.jy}/${String(j.jm).padStart(2, '0')}/${String(j.jd).padStart(2, '0')}`;
}

/** رشتهٔ 'YYYY/MM/DD' شمسی (با ارقام لاتین یا فارسی) → ISO میلادی یا null */
export function jalaliNumericToIso(input: string): string | null {
  const m = input.trim().match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (!m) return null;
  return jalaliToIso(Number(m[1]), Number(m[2]), Number(m[3]));
}
