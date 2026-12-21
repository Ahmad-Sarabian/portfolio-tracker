declare module 'jalaali-js' {
  export interface JalaaliDate {
    jy: number;
    jm: number;
    jd: number;
  }
  export function toJalaali(gy: number, gm: number, gd: number): JalaaliDate;
  export function toJalaali(date: Date): JalaaliDate;
  export function toGregorian(jy: number, jm: number, jd: number): { gy: number; gm: number; gd: number };
  export function isValidJalaaliDate(jy: number, jm: number, jd: number): boolean;
  export function isLeapJalaaliYear(jy: number): boolean;
  export function jalaaliMonthLength(jy: number, jm: number): number;
  export function jalCal(jy: number): { leap: number; gy: number; march: number };
  export function g2d(gy: number, gm: number, gd: number): number;
  export function d2g(jdn: number): { gy: number; gm: number; gd: number };
  export function j2d(jy: number, jm: number, jd: number): number;
  export function d2j(jdn: number): JalaaliDate;
  const jalaali: {
    toJalaali: typeof toJalaali;
    toGregorian: typeof toGregorian;
    isValidJalaaliDate: typeof isValidJalaaliDate;
    isLeapJalaaliYear: typeof isLeapJalaaliYear;
    jalaaliMonthLength: typeof jalaaliMonthLength;
    jalCal: typeof jalCal;
    g2d: typeof g2d;
    d2g: typeof d2g;
    j2d: typeof j2d;
    d2j: typeof d2j;
  };
  export default jalaali;
}
