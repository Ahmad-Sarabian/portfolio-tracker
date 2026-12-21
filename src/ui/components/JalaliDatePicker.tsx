import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  JALALI_MONTHS,
  JALALI_WEEKDAYS,
  isoToJalali,
  isoToJalaliNumeric,
  jalaliMonthLength,
  jalaliNumericToIso,
  jalaliToIso,
  jalaliWeekday,
  todayTehran,
  isValidISODate,
} from '@/core/calendar';
import { formatJalaliLong, formatJalaliNumeric, toLatinDigits, toPersianDigits } from '@/core/formatting';
import { cn } from '../cn';
import { TextInput } from './primitives';

/**
 * انتخابگر تاریخ شمسی: ورود دستی «۱۴۰۵/۰۹/۲۹» یا انتخاب از تقویم بازشوندهٔ درون‌صفحه
 * (بدون وابستگی به کتابخانه‌های تقویم خارجی؛ تبدیل‌ها با jalaali-js انجام می‌شود).
 */
export function JalaliDatePicker({
  value,
  onChange,
  maxDate,
  minDate,
  id,
  invalid,
  disabled,
}: {
  value: string;
  onChange: (iso: string) => void;
  maxDate?: string;
  minDate?: string;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  const today = todayTehran();
  const effectiveMax = maxDate ?? today;
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(() => (isValidISODate(value) ? toPersianDigits(isoToJalaliNumeric(value)) : ''));
  const [view, setView] = useState(() => {
    const base = isValidISODate(value) ? value : today;
    const j = isoToJalali(base);
    return { jy: j.jy, jm: j.jm };
  });
  const [typedError, setTypedError] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setText(isValidISODate(value) ? toPersianDigits(isoToJalaliNumeric(value)) : '');
      setTypedError(false);
    }
  }, [value, open]);

  useEffect(() => {
    if (open && isValidISODate(value)) {
      const j = isoToJalali(value);
      setView({ jy: j.jy, jm: j.jm });
    }
  }, [open, value]);

  const commitTyped = () => {
    const iso = jalaliNumericToIso(toLatinDigits(text));
    if (!iso) {
      setTypedError(true);
      return;
    }
    if (maxDate && iso > maxDate) {
      setTypedError(true);
      return;
    }
    if (minDate && iso < minDate) {
      setTypedError(true);
      return;
    }
    setTypedError(false);
    onChange(iso);
  };

  const cells = useMemo(() => {
    const len = jalaliMonthLength(view.jy, view.jm);
    const firstIso = jalaliToIso(view.jy, view.jm, 1);
    const offset = firstIso ? jalaliWeekday(firstIso) : 0;
    const out: Array<{ day: number; iso: string | null; disabled: boolean }> = [];
    for (let i = 0; i < offset; i++) out.push({ day: 0, iso: null, disabled: true });
    for (let d = 1; d <= len; d++) {
      const iso = jalaliToIso(view.jy, view.jm, d);
      const dis = !iso || !!maxDate && iso > maxDate || !!minDate && iso < minDate;
      out.push({ day: d, iso, disabled: dis });
    }
    return out;
  }, [view, maxDate, minDate]);

  const shiftMonth = (delta: number) => {
    setView((v) => {
      let jm = v.jm + delta;
      let jy = v.jy;
      if (jm > 12) {
        jm = 1;
        jy += 1;
      } else if (jm < 1) {
        jm = 12;
        jy -= 1;
      }
      return { jy, jm };
    });
  };

  const todayJ = isoToJalali(today);

  return (
    <div ref={rootRef} className="relative">
      <div className="flex items-stretch gap-1.5">
        <TextInput
          id={id}
          numeric
          value={text}
          disabled={disabled}
          invalid={invalid || typedError}
          onChange={(e) => {
            setText(e.target.value);
            setTypedError(false);
          }}
          onBlur={commitTyped}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTyped();
            }
          }}
          placeholder="۱۴۰۵/۰۹/۲۹"
          aria-label="تاریخ شمسی"
          className="text-center"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
          aria-label="باز کردن تقویم شمسی"
          aria-expanded={open}
          className={cn(
            'flex h-[42px] w-10 shrink-0 items-center justify-center rounded-xl border transition-colors',
            open ? 'border-ink-900 bg-ink-900 text-paper' : 'border-paper-line bg-white text-ink-500 hover:border-ink-300 hover:text-ink-900',
          )}
        >
          <CalendarDays size={17} />
        </button>
      </div>
      {typedError ? <p className="mt-1.5 text-[11.5px] text-loss">تاریخ نامعتبر است؛ قالب «سال/ماه/روز» شمسی و حداکثر تا امروز.</p> : null}

      {open ? (
        <div className="mt-2 rounded-2xl border border-paper-line bg-white p-3 shadow-card animate-pop-in">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-900/5 hover:text-ink-900"
              aria-label="ماه قبل"
            >
              <ChevronRight size={17} />
            </button>
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-bold text-ink-900">
                {JALALI_MONTHS[view.jm - 1]} {toPersianDigits(String(view.jy))}
              </span>
              {!(view.jy === todayJ.jy && view.jm === todayJ.jm) ? (
                <button
                  type="button"
                  onClick={() => setView({ jy: todayJ.jy, jm: todayJ.jm })}
                  className="rounded-md px-1.5 py-0.5 text-[11px] text-brass-700 hover:bg-brass-50"
                >
                  ماه جاری
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-900/5 hover:text-ink-900"
              aria-label="ماه بعد"
            >
              <ChevronLeft size={17} />
            </button>
          </div>
          <div className="mb-1 grid grid-cols-7 gap-1">
            {JALALI_WEEKDAYS.map((w) => (
              <div key={w} className="py-1 text-center text-[10.5px] font-medium text-ink-400">
                {w.slice(0, 1)}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {cells.map((c, i) => {
              if (!c.iso) return <div key={`e${i}`} />;
              const selected = c.iso === value;
              const isToday = c.iso === today;
              return (
                <button
                  key={c.iso}
                  type="button"
                  disabled={c.disabled}
                  onClick={() => {
                    onChange(c.iso!);
                    setOpen(false);
                  }}
                  className={cn(
                    'num flex h-8 items-center justify-center rounded-lg text-[12.5px] transition-colors',
                    selected
                      ? 'bg-ink-900 font-bold text-paper'
                      : isToday
                        ? 'border border-brass-400 bg-brass-50 font-semibold text-brass-800 hover:bg-brass-100'
                        : 'text-ink-700 hover:bg-paper-deep',
                    c.disabled && 'cursor-not-allowed text-ink-200 line-through hover:bg-transparent',
                  )}
                >
                  {toPersianDigits(String(c.day))}
                </button>
              );
            })}
          </div>
          {isValidISODate(value) ? (
            <div className="mt-2.5 flex items-center justify-between border-t border-paper-line/70 pt-2.5">
              <span className="text-[11.5px] text-ink-500">{formatJalaliLong(value, { withWeekday: true })}</span>
              <button
                type="button"
                onClick={() => {
                  onChange(effectiveMax);
                  setOpen(false);
                }}
                className="rounded-lg bg-brass-100 px-2.5 py-1 text-[11.5px] font-medium text-brass-800 hover:bg-brass-200"
              >
                {effectiveMax === today ? 'امروز' : `آخرین روز مجاز (${formatJalaliNumeric(effectiveMax)})`}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
