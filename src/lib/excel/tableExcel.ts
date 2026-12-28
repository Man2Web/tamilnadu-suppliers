// ============================================================================
// Any list on the screen as an Excel file: a title, the dates it covers, the
// column names, the lines and a total. Dates are real dates and amounts are
// real numbers, so the accounts person can sort and add them up in Excel.
// ============================================================================

import * as XLSX from "xlsx";

export interface ExcelColumn<T> {
  label: string;
  value: (row: T) => string | number | null | undefined;
  /** money: two decimals and added up in the last line; number: whole or decimal, added up when total is set */
  type?: "text" | "date" | "money" | "number";
  total?: boolean;
  width?: number;
}

export interface ExcelSheet<T> {
  name: string;
  /** Lines above the table: the company, the dates and so on */
  about?: string[];
  columns: ExcelColumn<T>[];
  rows: T[];
  /** Leave out the total line (a running balance is not added up) */
  noTotal?: boolean;
}

const DAY = 86_400_000;
/** 2026-12-05 as the number Excel keeps for a day (no time-zone shift). */
const excelDay = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY + 25569;
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function excelFileName(title: string): string {
  return `${title.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "list"}.xlsx`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildTableWorkbook(sheets: ExcelSheet<any>[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const top = [s.name, ...(s.about || []).filter(Boolean)].map((t) => [t]);
    const head = top.length + 1; // one empty line between
    const ws = XLSX.utils.aoa_to_sheet([...top, [], s.columns.map((c) => c.label)]);
    const put = (r: number, c: number, cell: XLSX.CellObject) => {
      ws[XLSX.utils.encode_cell({ r, c })] = cell;
    };
    s.rows.forEach((row, i) => {
      s.columns.forEach((col, c) => {
        const v = col.value(row);
        const r = head + 1 + i;
        if (v === null || v === undefined || v === "") return;
        if (col.type === "date") {
          const iso = String(v).slice(0, 10);
          put(r, c, /^\d{4}-\d{2}-\d{2}$/.test(iso) ? { t: "n", v: excelDay(iso), z: "dd/mm/yyyy" } : { t: "s", v: String(v) });
        } else if (col.type === "money") put(r, c, { t: "n", v: round2(Number(v) || 0), z: "#,##0.00" });
        else if (col.type === "number") put(r, c, { t: "n", v: Number(v) || 0 });
        else put(r, c, { t: "s", v: String(v) }); // kept as text: a phone number keeps its zeros, and "=…" never runs
      });
    });
    let last = head + s.rows.length;
    if (!s.noTotal && s.rows.length > 0 && s.columns.some((c) => c.type === "money" || c.total)) {
      last += 1;
      put(last, 0, { t: "s", v: "Total" });
      s.columns.forEach((col, c) => {
        if (c === 0 || (col.type !== "money" && !col.total) || col.total === false) return;
        put(last, c, { t: "n", v: round2(s.rows.reduce((n, row) => n + (Number(col.value(row)) || 0), 0)), ...(col.type === "money" ? { z: "#,##0.00" } : {}) });
      });
    }
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: last, c: Math.max(0, s.columns.length - 1) } });
    ws["!cols"] = s.columns.map((c) => ({ wch: c.width || (c.type === "money" ? 14 : c.type === "date" ? 12 : 20) }));
    // Excel allows 31 letters in a sheet name and none of : \ / ? * [ ]
    XLSX.utils.book_append_sheet(wb, ws, s.name.replace(/[:\\/?*[\]]/g, " ").slice(0, 31));
  }
  return wb;
}
