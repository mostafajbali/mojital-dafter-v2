import type { StoreSnapshot } from './types';

// Safe CSV generation with OWASP Formula Injection protection & strict backup validation
// Catches leading spaces/tabs/newlines before = + - @ as well as direct triggers.
const FORMULA_TRIGGER_RE = /^[\s\t\r\n]*[=+\-@]|^[\t\r\n]/;

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = FORMULA_TRIGGER_RE.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildCsv(headers: string[], rows: unknown[][]): string {
  const bom = '\uFEFF'; // UTF-8 BOM for Arabic Excel compatibility
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return `${bom}${[headerLine, ...dataLines].join('\r\n')}`;
}

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export function validateBackupFile(file: { name: string; size: number; type?: string }): void {
  if (!file.name.toLowerCase().endsWith('.json')) {
    throw new Error('صيغة الملف غير مدعومة. يرجى اختيار ملف نسخة احتياطية بصيغة JSON.');
  }
  if (file.size <= 0 || file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error('حجم الملف غير صالح (الحد الأقصى 10 ميجابايت).');
  }
}

const VALID_CURRENCIES = new Set(['ILS', 'USD', 'USDT']);
const REQUIRED_ARRAY_KEYS: Array<keyof StoreSnapshot> = [
  'suppliers',
  'customers',
  'accounts',
  'accountHistory',
  'purchases',
  'sales',
  'payments',
  'expenses',
  'invoices',
  'notifications',
  'activityLogs',
];

export function validateBackupEnvelope(parsed: unknown): { data: StoreSnapshot } {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('بنية ملف النسخة الاحتياطية غير صالحة.');
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'MOJITAL_DAFTER') {
    throw new Error('ملف النسخة الاحتياطية لا يخص MOJITAL DAFTER.');
  }
  if (obj.schema_version !== 1) {
    throw new Error(`إصدار مخطط النسخة الاحتياطية غير مدعوم (${String(obj.schema_version)}).`);
  }
  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('بيانات النسخة الاحتياطية مفقودة.');
  }

  const data = obj.data as Record<string, unknown>;
  for (const key of REQUIRED_ARRAY_KEYS) {
    if (!Array.isArray(data[key])) {
      throw new Error(`حقل النسخة الاحتياطية "${key}" مفقود أو ليس مصفوفة صالحة.`);
    }
    for (const item of data[key] as unknown[]) {
      if (!item || typeof item !== 'object' || typeof (item as Record<string, unknown>).id !== 'string') {
        throw new Error(`سجل غير صالح داخل "${key}" (معرّف مفقود).`);
      }
      const rec = item as Record<string, unknown>;
      if ('currency' in rec && !VALID_CURRENCIES.has(String(rec.currency))) {
        throw new Error(`عملة غير مدعومة داخل "${key}": ${String(rec.currency)}`);
      }
    }
  }

  return { data: data as unknown as StoreSnapshot };
}
