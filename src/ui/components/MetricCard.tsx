import type { ReactNode } from 'react';
import { Card, InfoHint } from './primitives';
import { cn } from '../cn';

/**
 * کارت شاخص کلیدی (KPI): عنوان با راهنمای اختیاری، برچسب، مقدار بزرگ و توضیح کوتاه.
 * فقط نمایش است؛ همهٔ اعداد از توابع خالص موتور مالی می‌آیند.
 */
export function MetricCard({
  icon,
  title,
  hint,
  badge,
  value,
  valueTone,
  sub,
  className,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
  badge?: ReactNode;
  value: ReactNode;
  valueTone?: string;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('flex min-w-0 flex-col p-3 sm:p-4', className)}>
      <div className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-1 basis-[7.5rem] items-center gap-1.5 text-[12px] font-bold leading-5 text-ink-800 sm:text-[12.5px]">
          {icon ? <span className="shrink-0 text-brass-600">{icon}</span> : null}
          <span className="min-w-0">{title}</span>
          {hint ? <InfoHint text={hint} /> : null}
        </div>
        {badge ? <span className="shrink-0">{badge}</span> : null}
      </div>
      <div className={cn('num mt-1.5 text-[20px] font-extrabold leading-tight sm:mt-2 sm:text-[24px]', valueTone ?? 'text-ink-900')}>{value}</div>
      {sub ? <div className="mt-1.5 text-[11px] leading-5 text-ink-500 sm:text-[11.5px]">{sub}</div> : null}
    </Card>
  );
}
