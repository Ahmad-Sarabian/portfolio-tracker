import { afterEach, describe, expect, it } from 'vitest';
import {
  classifySearchItem,
  mapInstrumentInfo,
  normalizeFaText,
  searchInstruments,
} from '@/services/marketData/tsetmc';

function jsonResponse(payload: unknown): Response {
  return {
    status: 200,
    ok: true,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

describe('شناسایی صندوق‌های کالایی در نتایج TSETMC', () => {
  it('صندوق کالایی طلا (flow=7، برد صندوق های کالایی) به‌عنوان صندوق پذیرفته می‌شود', () => {
    const item = classifySearchItem({
      insCode: '34144395039913458',
      lVal18AFC: 'عيار',
      lVal30: 'صندوق طلاي عيار مفيد',
      flow: 7,
      flowTitle: '',
      cgrValCotTitle: 'صندوق های کالایی',
    });
    expect(item).not.toBeNull();
    expect(item!.assetType).toBe('fund');
    expect(item!.symbol).toBe('عيار');
    expect(item!.market).toBe('صندوق های کالایی');
    expect(item!.flow).toBe(7);
  });

  it('صندوق کالایی نقره هم پذیرفته می‌شود', () => {
    const silver = classifySearchItem({
      insCode: '41483334879559487',
      lVal18AFC: 'نقران',
      lVal30: 'صندوق س.كالاي كهربا1',
      flow: 7,
      flowTitle: '',
      cgrValCotTitle: 'صندوق های کالایی',
    });
    expect(silver?.assetType).toBe('fund');
    const silver2 = classifySearchItem({
      insCode: '18156575395080321',
      lVal18AFC: 'سيلور',
      lVal30: 'صندوق س.بازده نقره نوا',
      flow: 7,
      flowTitle: '',
      cgrValCotTitle: 'صندوق های کالایی',
    });
    expect(silver2?.assetType).toBe('fund');
  });

  it('اقلام بورس کالا (پسته، ذرت، اوراق سلف) و ابزارهای مشتقه پذیرفته نمی‌شوند', () => {
    // پسته در بورس کالا با flow=7
    expect(
      classifySearchItem({
        insCode: '2818841722333694',
        lVal18AFC: 'پست0008پ02',
        lVal30: 'پسته فندقي32-30طلاسبززرند0008',
        flow: 7,
        flowTitle: '',
        cgrValCotTitle: 'بورس کالا',
      }),
    ).toBeNull();
    // اوراق سلف موازی طلا در بورس کالا
    expect(
      classifySearchItem({
        insCode: '35814348203811960',
        lVal18AFC: 'عزرشور1',
        lVal30: 'اوراق سلف موازي استاندارد طلا1',
        flow: 7,
        flowTitle: '',
        cgrValCotTitle: 'بورس کالا',
      }),
    ).toBeNull();
    // اختیار خرید (مشتقه)
    expect(
      classifySearchItem({
        insCode: '48081099391445278',
        lVal18AFC: 'ضفنقره1100',
        lVal30: 'اختيارخ فنقره-22000-14051118',
        flow: 3,
        flowTitle: 'بازار مشتقه',
        cgrValCotTitle: 'بازار ابزارهای مشتقه',
      }),
    ).toBeNull();
  });

  it('سهام و صندوق‌های سهامی مثل قبل شناسایی می‌شوند', () => {
    const stock = classifySearchItem({
      insCode: '46348559193224090',
      lVal18AFC: 'فولاد',
      lVal30: 'فولاد مباركه اصفهان',
      flow: 1,
      flowTitle: 'بازار بورس',
      cgrValCotTitle: 'بازار اول (تابلوی اصلی) بورس',
    });
    expect(stock?.assetType).toBe('stock');
    const fund = classifySearchItem({
      insCode: '17914401175772326',
      lVal18AFC: 'اهرم',
      lVal30: 'صندوق سهامی کاریزما- اهرمی',
      flow: 2,
      flowTitle: 'بازار فرابورس',
      cgrValCotTitle: '',
    });
    expect(fund?.assetType).toBe('fund');
    // حق تقدم همچنان کنار گذاشته می‌شود
    expect(
      classifySearchItem({
        insCode: '20726382113311334',
        lVal18AFC: 'حشكوهح',
        lVal30: 'ح.دليجان طلايي شكوه پارس',
        flow: 4,
        flowTitle: 'بازار پایه فرابورس',
        cgrValCotTitle: 'بازار پایه زرد فرابورس',
      }),
    ).toBeNull();
  });

  it('اطلاعات ابزار برای صندوق کالایی نوع «صندوق» و بازار برد را برمی‌گرداند', () => {
    const info = mapInstrumentInfo('34144395039913458', {
      insCode: '34144395039913458',
      lVal18AFC: 'عيار',
      lVal30: 'صندوق طلاي عيار مفيد',
      flow: 7,
      flowTitle: '',
      cgrValCotTitle: 'صندوق های کالایی',
      cIsin: 'IRTKMOFD0006',
      sector: { lSecVal: 'صندوق سرمايه گذاري قابل معامله' },
    });
    expect(info.assetType).toBe('fund');
    expect(info.isin).toBe('IRTKMOFD0006');
    expect(info.flowTitle).toBe('صندوق های کالایی');
  });

  it('یکسان‌سازی حروف عربی/فارسی', () => {
    expect(normalizeFaText('صندوق كالاي')).toBe('صندوق کالای');
    expect(normalizeFaText('  علي   نقره ')).toBe('علی نقره');
  });
});

describe('searchInstruments — افزودن صندوق‌های کالایی به نتایج جست‌وجو', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const rawSilver = [
    { insCode: '35026822153186010', lVal18AFC: 'فنقره', lVal30: 'ذوب گران رنگين فلز', flow: 2, flowTitle: 'بازار فرابورس', cgrValCotTitle: '' },
    { insCode: '18156575395080321', lVal18AFC: 'سيلور', lVal30: 'صندوق س.بازده نقره نوا', flow: 7, flowTitle: '', cgrValCotTitle: 'صندوق های کالایی' },
    { insCode: '33761569293467411', lVal18AFC: 'سيمين', lVal30: 'صندوق س.نقره سيمين هوبر', flow: 7, flowTitle: '', cgrValCotTitle: 'صندوق های کالایی' },
    { insCode: '48081099391445278', lVal18AFC: 'ضفنقره1100', lVal30: 'اختيارخ فنقره-22000-14051118', flow: 3, flowTitle: 'بازار مشتقه', cgrValCotTitle: 'بازار ابزارهای مشتقه' },
  ];
  const rawCommodity = [
    { insCode: '41483334879559487', lVal18AFC: 'نقران', lVal30: 'صندوق س.كالاي كهربا1', flow: 7, flowTitle: '', cgrValCotTitle: 'صندوق های کالایی' },
    { insCode: '34144395039913458', lVal18AFC: 'عيار', lVal30: 'صندوق طلاي عيار مفيد', flow: 7, flowTitle: '', cgrValCotTitle: 'صندوق های کالایی' },
    { insCode: '17244733069907210', lVal18AFC: 'رزگلد', lVal30: 'صندوق س. كالاي آرمان آتي', flow: 7, flowTitle: '', cgrValCotTitle: 'صندوق های کالایی' },
    { insCode: '2818841722333694', lVal18AFC: 'پست0008پ02', lVal30: 'پسته فندقي32-30طلاسبززرند0008', flow: 7, flowTitle: '', cgrValCotTitle: 'بورس کالا' },
  ];

  it('جست‌وجوی «نقره» صندوق‌های کالایی نقره را که کلمهٔ نقره در نام/نمادشان نیست هم برمی‌گرداند', async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.includes(encodeURIComponent('نقره'))) return jsonResponse({ instrumentSearch: rawSilver });
      if (url.includes(encodeURIComponent('کالای'))) return jsonResponse({ instrumentSearch: rawCommodity });
      throw new Error(`unexpected url: ${url}`);
    }) as typeof fetch;

    const items = await searchInstruments('نقره');
    const symbols = items.map((i) => i.symbol);
    expect(symbols).toContain('سيلور');
    expect(symbols).toContain('سيمين');
    expect(symbols).toContain('نقران'); // از فهرست صندوق‌های کالایی اضافه شد
    expect(symbols).not.toContain('عيار'); // طلا است، نه نقره
    expect(symbols).not.toContain('ضفنقره1100'); // اختیار معامله
    expect(symbols).not.toContain('پست0008پ02'); // بورس کالا
    // نمادهایی که «نقره» در نامشان است قبل از نتایج تکمیلی می‌آیند
    expect(symbols.slice(0, 3).sort()).toEqual(['سيلور', 'سيمين', 'فنقره'].sort());
    expect(items.find((i) => i.symbol === 'نقران')?.assetType).toBe('fund');
    expect(items.find((i) => i.symbol === 'فنقره')?.assetType).toBe('stock');
    expect(calls.some((u) => u.includes(encodeURIComponent('کالای')))).toBe(true);
  });

  it('جست‌وجوی «طلا» صندوق‌های کالایی طلا (مثل رزگلد) را اضافه می‌کند و نقره را اضافه نمی‌کند', async () => {
    globalThis.fetch = (async (input: unknown) => {
      const url = String(input);
      if (url.includes(encodeURIComponent('طلا'))) return jsonResponse({ instrumentSearch: [rawCommodity[1]] });
      if (url.includes(encodeURIComponent('کالای'))) return jsonResponse({ instrumentSearch: rawCommodity });
      throw new Error(`unexpected url: ${url}`);
    }) as typeof fetch;

    const items = await searchInstruments('طلا');
    const symbols = items.map((i) => i.symbol);
    expect(symbols).toContain('عيار');
    expect(symbols).toContain('رزگلد');
    expect(symbols).not.toContain('نقران');
    expect(symbols).not.toContain('پست0008پ02');
    expect(symbols[0]).toBe('عيار'); // نتیجهٔ مستقیم جست‌وجو اول
  });

  it('اگر جست‌وجوی تکمیلی ناموفق باشد، نتایج اصلی جست‌وجو سالم برمی‌گردند', async () => {
    let call = 0;
    globalThis.fetch = (async (input: unknown) => {
      call++;
      const url = String(input);
      if (call === 1 && url.includes(encodeURIComponent('نقره'))) return jsonResponse({ instrumentSearch: rawSilver });
      return { status: 404, ok: false, text: async () => '' } as unknown as Response;
    }) as typeof fetch;

    const items = await searchInstruments('نقره');
    expect(items.map((i) => i.symbol)).toContain('سيلور');
    expect(items.map((i) => i.symbol)).not.toContain('نقران');
  });
});
