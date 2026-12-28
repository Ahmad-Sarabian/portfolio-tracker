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
    <Card className={cn('flex flex-col p-4', className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-bold leading-5 text-ink-800">
          {icon ? <span className="shrink-0 text-brass-600">{icon}</span> : null}
          <span>{title}</span>
          {hint ? <InfoHint text={hint} /> : null}
        </div>
        {badge ? <span className="shrink-0">{badge}</span> : null}
      </div>
      <div className={cn('num mt-2 text-[24px] font-extrabold leading-tight', valueTone ?? 'text-ink-900')}>{value}</div>
      {sub ? <div className="mt-1.5 text-[11.5px] leading-5 text-ink-500">{sub}</div> : null}
    </Card>
  );
}
