import type { CurrencyCode } from './currencies.js';
import { formatMoney, parseMajorToMinor } from './money.js';
import {
  CATEGORY_TONES,
  PRODUCT_UNITS,
  type CategoryToneDto,
  type ProductDto,
  type ProductUnit,
} from './catalogue-schemas.js';

export interface ParsedCsvProductRow {
  rowNumber: number;
  name: string;
  sku: string;
  barcode: string | null;
  categoryName: string;
  categoryTone: CategoryToneDto;
  priceMinor: number;
  costPriceMinor: number;
  taxRateBps: number | null;
  unit: ProductUnit;
  lowStockThreshold: number | null;
  status: 'active' | 'inactive';
  initialStock: number;
}

export interface CsvRowError {
  rowNumber: number;
  field: string;
  message: string;
}

export interface CsvParseResult {
  validRows: ParsedCsvProductRow[];
  errors: CsvRowError[];
  totalDataRows: number;
}

const EXPECTED_HEADERS = [
  'name',
  'sku',
  'barcode',
  'category',
  'category_color',
  'price',
  'cost_price',
  'tax_rate_percent',
  'unit',
  'low_stock_threshold',
  'status',
  'initial_stock',
] as const;

/**
 * RFC-4180 CSV parser supporting quoted fields, escaped double quotes, and CRLF/LF.
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

export function parseProductsCsv(csvText: string, currency: CurrencyCode): CsvParseResult {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length === 0) {
    return {
      validRows: [],
      errors: [{ rowNumber: 1, field: 'file', message: 'CSV file is empty' }],
      totalDataRows: 0,
    };
  }

  const headerRow = matrix[0]!.map((h) => h.toLowerCase().trim());
  const colIndex = new Map<string, number>();
  headerRow.forEach((h, idx) => colIndex.set(h, idx));

  const requiredCols = ['name', 'sku', 'price'];
  const missingCols = requiredCols.filter((c) => !colIndex.has(c));
  if (missingCols.length > 0) {
    return {
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          field: 'header',
          message: `Missing required CSV column(s): ${missingCols.join(', ')}`,
        },
      ],
      totalDataRows: Math.max(0, matrix.length - 1),
    };
  }

  const validRows: ParsedCsvProductRow[] = [];
  const errors: CsvRowError[] = [];
  const seenSkus = new Set<string>();

  const getCell = (cells: string[], col: string): string => {
    const idx = colIndex.get(col);
    return idx !== undefined ? (cells[idx] ?? '').trim() : '';
  };

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i]!;
    const rowNumber = i + 1;
    const rowErrors: CsvRowError[] = [];

    const name = getCell(cells, 'name');
    if (!name) {
      rowErrors.push({ rowNumber, field: 'name', message: 'Product name is required' });
    }

    const sku = getCell(cells, 'sku');
    if (!sku) {
      rowErrors.push({ rowNumber, field: 'sku', message: 'SKU is required' });
    } else if (!/^[A-Za-z0-9._-]+$/.test(sku)) {
      rowErrors.push({
        rowNumber,
        field: 'sku',
        message: `Invalid SKU "${sku}" (use letters, numbers, ., _, - only)`,
      });
    } else if (seenSkus.has(sku.toUpperCase())) {
      rowErrors.push({
        rowNumber,
        field: 'sku',
        message: `Duplicate SKU "${sku}" in CSV file`,
      });
    }

    const barcodeRaw = getCell(cells, 'barcode');
    const barcode = barcodeRaw || null;

    const categoryName = getCell(cells, 'category') || 'General';
    const toneRaw = (getCell(cells, 'category_color') || 'stone').toLowerCase();
    let categoryTone: CategoryToneDto = 'stone';
    if ((CATEGORY_TONES as readonly string[]).includes(toneRaw)) {
      categoryTone = toneRaw as CategoryToneDto;
    } else {
      rowErrors.push({
        rowNumber,
        field: 'category_color',
        message: `Unknown category_color "${toneRaw}" (expected: ${CATEGORY_TONES.join(', ')})`,
      });
    }

    let priceMinor = 0;
    const priceRaw = getCell(cells, 'price');
    if (!priceRaw) {
      rowErrors.push({ rowNumber, field: 'price', message: 'Price is required' });
    } else {
      try {
        priceMinor = parseMajorToMinor(priceRaw, currency);
        if (priceMinor < 0) {
          rowErrors.push({ rowNumber, field: 'price', message: 'Price cannot be negative' });
        }
      } catch (err) {
        rowErrors.push({
          rowNumber,
          field: 'price',
          message: err instanceof Error ? err.message : `Invalid price "${priceRaw}"`,
        });
      }
    }

    let costPriceMinor = 0;
    const costRaw = getCell(cells, 'cost_price');
    if (costRaw) {
      try {
        costPriceMinor = parseMajorToMinor(costRaw, currency);
        if (costPriceMinor < 0) {
          rowErrors.push({
            rowNumber,
            field: 'cost_price',
            message: 'Cost price cannot be negative',
          });
        }
      } catch (err) {
        rowErrors.push({
          rowNumber,
          field: 'cost_price',
          message: err instanceof Error ? err.message : `Invalid cost_price "${costRaw}"`,
        });
      }
    }

    let taxRateBps: number | null = null;
    const taxRaw = getCell(cells, 'tax_rate_percent');
    if (taxRaw) {
      const parsedTax = Number(taxRaw);
      if (!Number.isFinite(parsedTax) || parsedTax < 0 || parsedTax > 100) {
        rowErrors.push({
          rowNumber,
          field: 'tax_rate_percent',
          message: `Invalid tax_rate_percent "${taxRaw}" (must be 0 to 100)`,
        });
      } else {
        taxRateBps = Math.round(parsedTax * 100);
      }
    }

    const unitRaw = (getCell(cells, 'unit') || 'each').toLowerCase();
    let unit: ProductUnit = 'each';
    if ((PRODUCT_UNITS as readonly string[]).includes(unitRaw)) {
      unit = unitRaw as ProductUnit;
    } else {
      rowErrors.push({
        rowNumber,
        field: 'unit',
        message: `Invalid unit "${unitRaw}" (expected: ${PRODUCT_UNITS.join(', ')})`,
      });
    }

    let lowStockThreshold: number | null = null;
    const lowRaw = getCell(cells, 'low_stock_threshold');
    if (lowRaw) {
      if (!/^\d+$/.test(lowRaw)) {
        rowErrors.push({
          rowNumber,
          field: 'low_stock_threshold',
          message: `Invalid low_stock_threshold "${lowRaw}" (must be a non-negative integer)`,
        });
      } else {
        lowStockThreshold = Number(lowRaw);
      }
    }

    const statusRaw = (getCell(cells, 'status') || 'active').toLowerCase();
    let status: 'active' | 'inactive' = 'active';
    if (statusRaw === 'active' || statusRaw === 'inactive') {
      status = statusRaw;
    } else {
      rowErrors.push({
        rowNumber,
        field: 'status',
        message: `Invalid status "${statusRaw}" (expected: active or inactive)`,
      });
    }

    let initialStock = 0;
    const stockRaw = getCell(cells, 'initial_stock');
    if (stockRaw) {
      if (!/^\d+$/.test(stockRaw)) {
        rowErrors.push({
          rowNumber,
          field: 'initial_stock',
          message: `Invalid initial_stock "${stockRaw}" (must be a non-negative integer)`,
        });
      } else {
        initialStock = Number(stockRaw);
      }
    }

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
    } else {
      seenSkus.add(sku.toUpperCase());
      validRows.push({
        rowNumber,
        name,
        sku,
        barcode,
        categoryName,
        categoryTone,
        priceMinor,
        costPriceMinor,
        taxRateBps,
        unit,
        lowStockThreshold,
        status,
        initialStock,
      });
    }
  }

  return {
    validRows,
    errors,
    totalDataRows: matrix.length - 1,
  };
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function minorToMajorPlain(amountMinor: number, currency: CurrencyCode): string {
  // Strip currency symbol & grouping commas for portable CSV export
  return formatMoney(amountMinor, currency).replace(/[^0-9.-]/g, '');
}

export function serializeProductsCsv(
  products: readonly ProductDto[],
  currency: CurrencyCode,
): string {
  const headers = [...EXPECTED_HEADERS, 'current_stock'];
  const lines = [headers.join(',')];

  for (const p of products) {
    const row = [
      p.name,
      p.sku,
      p.barcode ?? '',
      p.categoryName ?? '',
      p.categoryTone,
      minorToMajorPlain(p.priceMinor, currency),
      minorToMajorPlain(p.costPriceMinor, currency),
      p.taxRateBps !== null ? String(p.taxRateBps / 100) : '',
      p.unit,
      p.lowStockThreshold !== null ? String(p.lowStockThreshold) : '',
      p.status,
      '0',
      String(p.currentStock),
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\n');
}
