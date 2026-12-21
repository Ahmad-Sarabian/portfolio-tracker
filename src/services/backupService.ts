import writeXlsxFile from 'write-excel-file';
import readXlsxFile, { readSheetNames } from 'read-excel-file';
import {
  EXCEL_SHEET_NAMES,
  buildExcelSheets,
  buildJsonBackup,
  collectAllDataForBackup,
  parseExcelSheets,
  parseJsonBackup,
  type BackupData,
  type BackupValidation,
} from '@/db/backup';
import { timeTehran, todayTehran } from '@/core/calendar';

/**
 * لایهٔ فایل‌های پشتیبان در مرورگر: ساخت و دانلود فایل Excel/JSON و خواندن فایل انتخابی کاربر.
 * هیچ داده‌ای به سرور ارسال نمی‌شود؛ همه‌چیز در مرورگر کاربر می‌ماند.
 */

function fileStamp(): string {
  return `${todayTehran().replace(/-/g, '')}-${timeTehran().replace(':', '')}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}

export interface ExportOutcome {
  ok: boolean;
  filename?: string;
  errors: string[];
  counts?: Record<string, number>;
}

export async function exportExcelBackup(): Promise<ExportOutcome> {
  try {
    const data = await collectAllDataForBackup();
    const tables = buildExcelSheets(data);
    const sheetsData = tables.map((t) =>
      t.rows.map((row, rIdx) =>
        rIdx === 0
          ? row.map((v) => ({ value: v ?? '', fontWeight: 'bold' as const, backgroundColor: '#e3ebee', align: 'center' as const, height: 22 }))
          : row.map((v) => (v === null ? null : { value: v, type: String })),
      ),
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const blob = (await writeXlsxFile(sheetsData as any, {
      sheets: tables.map((t) => t.name),
      rightToLeft: true,
      fontFamily: 'Tahoma',
      fontSize: 10,
      stickyRowsCount: 1,
    } as any)) as unknown as Blob;
    const filename = `ragir-portfolio-${fileStamp()}.xlsx`;
    triggerDownload(blob, filename);
    return { ok: true, filename, errors: [], counts: countBackup(data) };
  } catch (e) {
    return { ok: false, errors: [`ساخت فایل Excel ناموفق بود: ${(e as Error).message}`] };
  }
}

export async function exportJsonBackup(): Promise<ExportOutcome> {
  try {
    const data = await collectAllDataForBackup();
    const text = buildJsonBackup(data);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const filename = `ragir-portfolio-full-${fileStamp()}.json`;
    triggerDownload(blob, filename);
    return { ok: true, filename, errors: [], counts: countBackup(data) };
  } catch (e) {
    return { ok: false, errors: [`ساخت فایل پشتیبان ناموفق بود: ${(e as Error).message}`] };
  }
}

function countBackup(d: BackupData): Record<string, number> {
  return {
    portfolios: d.portfolios.length,
    assets: d.assets.length,
    transactions: d.transactions.length,
    cashTransactions: d.cashTransactions.length,
    corporateActions: d.corporateActions.length,
    dailyHistory: d.dailyHistory.length,
    marketData: d.marketData.length,
  };
}

/** خواندن و اعتبارسنجی فایل Excel (بدون هیچ تغییری در دیتابیس) */
export async function parseExcelBackupFile(file: File | Blob): Promise<BackupValidation & { data?: BackupData }> {
  try {
    const names = await readSheetNames(file);
    const missing = EXCEL_SHEET_NAMES.filter((n) => !names.includes(n));
    if (missing.length > 0) {
      return {
        ok: false,
        errors: [`شیت‌های لازم در فایل وجود ندارد: ${missing.join('، ')}`],
        warnings: [],
      };
    }
    const sheetRows: Record<string, unknown[][]> = {};
    for (const n of EXCEL_SHEET_NAMES) {
      const rows = (await readXlsxFile(file, { sheet: n })) as unknown[][];
      sheetRows[n] = rows;
    }
    return parseExcelSheets(sheetRows);
  } catch (e) {
    return { ok: false, errors: [`خواندن فایل Excel ناموفق بود: ${(e as Error).message}`], warnings: [] };
  }
}

/** خواندن و اعتبارسنجی فایل پشتیبان کامل JSON */
export async function parseJsonBackupFile(file: File | Blob): Promise<BackupValidation & { data?: BackupData }> {
  try {
    const text = await file.text();
    return parseJsonBackup(text);
  } catch (e) {
    return { ok: false, errors: [`خواندن فایل ناموفق بود: ${(e as Error).message}`], warnings: [] };
  }
}
