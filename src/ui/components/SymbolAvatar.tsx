import { cn } from '../cn';

const PALETTE = [
  'bg-[#0d2a33] text-[#f5f2ea]',
  'bg-[#c08630] text-[#fffaf0]',
  'bg-[#0d7a5f] text-[#f0fbf6]',
  'bg-[#5b4a7a] text-[#f7f4fc]',
  'bg-[#8f2a23] text-[#fff4f2]',
  'bg-[#2a5a7a] text-[#f1f7fb]',
  'bg-[#7e4f22] text-[#fff6ec]',
  'bg-[#3a5867] text-[#f2f7f9]',
];

function hashSymbol(symbol: string): number {
  let h = 0;
  for (let i = 0; i < symbol.length; i++) {
    h = (h * 31 + symbol.charCodeAt(i)) >>> 0;
  }
  return h;
}

export function symbolColorClass(symbol: string): string {
  return PALETTE[hashSymbol(symbol) % PALETTE.length];
}

/** نشان نماد: حرف نخست نماد در کاشی رنگی ثابت (بر اساس هش نماد) */
export function SymbolAvatar({ symbol, size = 'md', className }: { symbol: string; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const first = (symbol || '؟').trim().slice(0, 1);
  const sizeCls = size === 'sm' ? 'h-8 w-8 text-[12px] rounded-lg' : size === 'lg' ? 'h-12 w-12 text-[18px] rounded-2xl' : 'h-10 w-10 text-[14px] rounded-xl';
  return (
    <span className={cn('inline-flex shrink-0 items-center justify-center font-bold shadow-sm', symbolColorClass(symbol), sizeCls, className)} aria-hidden="true">
      {first}
    </span>
  );
}
