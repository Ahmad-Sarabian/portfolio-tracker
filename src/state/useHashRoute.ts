import { useCallback, useEffect, useState } from 'react';

export type RouteKey = 'dashboard' | 'portfolio' | 'transactions' | 'cash' | 'performance' | 'settings';

export const ROUTE_KEYS: RouteKey[] = ['dashboard', 'portfolio', 'transactions', 'cash', 'performance', 'settings'];

export interface ParsedRoute {
  route: RouteKey;
  params: Record<string, string>;
}

export function parseHash(hash: string): ParsedRoute {
  const clean = hash.replace(/^#\/?/, '');
  const [path, query = ''] = clean.split('?');
  const route = (ROUTE_KEYS as string[]).includes(path) ? (path as RouteKey) : 'dashboard';
  const params: Record<string, string> = {};
  for (const part of query.split('&')) {
    if (!part) continue;
    const [k, v = ''] = part.split('=');
    try {
      params[decodeURIComponent(k)] = decodeURIComponent(v);
    } catch {
      params[k] = v;
    }
  }
  return { route, params };
}

export function buildHash(route: RouteKey, params?: Record<string, string | undefined | null>): string {
  const entries = Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  const q = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join('&');
  return `#/${route}${q ? `?${q}` : ''}`;
}

export function useHashRoute(): { route: RouteKey; params: Record<string, string>; navigate: (route: RouteKey, params?: Record<string, string | undefined | null>) => void } {
  const [parsed, setParsed] = useState<ParsedRoute>(() => parseHash(typeof window === 'undefined' ? '' : window.location.hash));

  useEffect(() => {
    const onChange = () => setParsed(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const navigate = useCallback((route: RouteKey, params?: Record<string, string | undefined | null>) => {
    const next = buildHash(route, params);
    if (window.location.hash !== next) {
      window.location.hash = next;
    } else {
      setParsed(parseHash(next));
    }
  }, []);

  return { ...parsed, navigate };
}
