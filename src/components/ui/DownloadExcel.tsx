"use client";

import React, { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import type { ExcelSheet } from "@/lib/excel/tableExcel";

/**
 * "Download Excel": saves exactly the list that is on the screen (same dates, same search).
 * The Excel maker is fetched only when the button is pressed, so pages stay quick to open.
 */
export default function DownloadExcel({
  file,
  sheets,
  disabled,
  className = "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap",
}: {
  file: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sheets: () => ExcelSheet<any>[];
  disabled?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const [{ buildTableWorkbook, excelFileName }, XLSX] = await Promise.all([import("@/lib/excel/tableExcel"), import("xlsx")]);
      const bytes = XLSX.write(buildTableWorkbook(sheets()), { type: "array", bookType: "xlsx" }) as ArrayBuffer;
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = excelFileName(file);
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Phones start the download a moment later
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="inline-flex flex-col items-start gap-1 print:hidden">
      <button type="button" onClick={save} disabled={disabled || busy} className={className}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" strokeWidth={1.5} />}
        Download Excel
      </button>
      {failed && (
        <span role="alert" className="text-sm text-rose-700">
          Could not make the file. Check the internet and press again.
        </span>
      )}
    </span>
  );
}
