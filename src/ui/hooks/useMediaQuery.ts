import { useEffect, useState } from 'react';

/** مقدار اولیه بدون دسترسی به window (محیط تست/SSR) */
function matchesSafe(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false;
}

/** نتیجهٔ زندهٔ یک media query؛ با تغییر اندازهٔ صفحه به‌روز می‌شود */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchesSafe(query));

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

/** صفحهٔ باریک (موبایل؛ کمتر از breakpoint اسمی Tailwind یعنی ۶۴۰px) */
export function useIsNarrow(): boolean {
  return useMediaQuery('(max-width: 639px)');
}
