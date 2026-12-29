"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, Share2, X } from "lucide-react";
import { formatWhatsAppPhone } from "@/lib/whatsapp/share";

type Kind = "BILL" | "QUOTATION";

/**
 * "Send on WhatsApp": the bill or quotation PDF and a short message, never a link (customers cannot open the
 * app's links). On a phone or tablet the PDF and the message go straight to WhatsApp through the share sheet.
 * On a computer WhatsApp cannot take a file from a web page, so the PDF is saved and WhatsApp opens with the
 * message typed in; staff attach the saved PDF there.
 */
export default function WhatsAppSendDialog({
  documentType,
  documentId,
  documentNumber,
  customerName,
  defaultPhone,
  onClose,
  onSent,
}: {
  documentType: Kind;
  documentId: string;
  documentNumber: string;
  customerName?: string | null;
  defaultPhone?: string | null;
  onClose: () => void;
  /** Called once the send is recorded (the bill / quotation is then marked as sent) */
  onSent?: () => void | Promise<void>;
}) {
  const word = documentType === "BILL" ? "bill" : "quotation";
  const [phone, setPhone] = useState(String(defaultPhone || ""));
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [preparing, setPreparing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"shared" | "chat" | null>(null);
  const [canShareFile, setCanShareFile] = useState(false);
  const [isTouch, setIsTouch] = useState(false);

  // Make the PDF and the message ready first, so the button opens WhatsApp at once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const kind = documentType === "BILL" ? "bill" : "quotation";
        const [prep, pdf] = await Promise.all([
          fetch("/api/whatsapp/share", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentType, documentId, prepareOnly: true }),
          }).then(async (r) => {
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || "Could not make the message. Try again.");
            return d as { message?: string; fileName?: string };
          }),
          fetch(`/api/documents/${kind}/${documentId}/pdf?share=1`, { credentials: "include", cache: "no-store" }).then(async (r) => {
            if (!r.ok) throw new Error(`Could not make the ${word} PDF. Try again.`);
            return r.blob();
          }),
        ]);
        if (cancelled) return;
        const f = new File([pdf], prep.fileName || `${word}.pdf`, { type: "application/pdf" });
        setFile(f);
        setMessage(prep.message || "");
        const nav = typeof navigator !== "undefined" ? navigator : null;
        setCanShareFile(Boolean(nav && typeof nav.canShare === "function" && nav.canShare({ files: [f] })));
        setIsTouch(Boolean(nav && nav.maxTouchPoints > 0 && window.matchMedia?.("(pointer: coarse)").matches));
      } catch (e) {
        if (!cancelled) setError((e as Error).message || "Could not get the PDF ready. Try again.");
      } finally {
        if (!cancelled) setPreparing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [documentType, documentId, word]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The send is recorded after WhatsApp opens (a Draft bill becomes Sent, a quotation is marked as sent)
  const record = async (via: "SHARE_FILE" | "CHAT") => {
    try {
      const res = await fetch("/api/whatsapp/share", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType, documentId, phone: phone.trim(), via }),
      });
      if (res.ok) await onSent?.();
    } catch {
      // WhatsApp is already open; the "sent" mark can also be set with Mark as sent
    }
  };

  // Phone / tablet: PDF + message to WhatsApp through the share sheet
  const shareFile = async () => {
    if (!file) return;
    setError(null);
    // Some phones drop the text when a file is shared: the message is also copied, ready to paste
    navigator.clipboard?.writeText(message).catch(() => {});
    try {
      await navigator.share({ files: [file], text: message });
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return; // closed without choosing an app
      setError("Could not open sharing on this device. Use the other button below.");
      return;
    }
    setDone("shared");
    void record("SHARE_FILE");
  };

  // Computer: save the PDF, open the customer's chat with the message typed in
  const openChat = () => {
    if (!file) return;
    setError(null);
    if (phone.replace(/\D/g, "").length < 10) {
      setError("Type the customer's 10-digit WhatsApp number.");
      return;
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    window.open(`https://wa.me/${formatWhatsAppPhone(phone)}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
    setDone("chat");
    void record("CHAT");
  };

  const shareFirst = canShareFile && isTouch;
  const mainBtn =
    "h-12 w-full px-5 inline-flex items-center justify-center gap-2 text-base font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60";
  const otherBtn =
    "h-11 w-full px-4 inline-flex items-center justify-center gap-2 text-base font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60";

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 overflow-y-auto overscroll-contain [&>*]:my-auto" role="dialog" aria-modal="true" aria-labelledby="wa-send-title">
      <div className="w-full max-w-md bg-white rounded-xl shadow-xl border border-slate-200 my-4">
        <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h2 id="wa-send-title" className="text-lg font-semibold text-slate-900">
              Send {word} on WhatsApp
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {documentNumber}
              {customerName ? ` · ${customerName}` : ""} · PDF and a short message, no link
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 text-slate-500 hover:text-slate-800 rounded-lg">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          {preparing && (
            <p className="flex items-center gap-2 text-base text-slate-700">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Getting the PDF ready…
            </p>
          )}

          {!preparing && file && !done && (
            <>
              {!shareFirst && (
                <div>
                  <label htmlFor="wa-send-phone" className="block text-sm font-medium text-slate-700 mb-1">
                    Customer&apos;s WhatsApp number
                  </label>
                  <input
                    id="wa-send-phone"
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit number"
                    className="w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900 focus:outline-none focus:border-emerald-600 focus:ring-4 focus:ring-emerald-100"
                  />
                </div>
              )}
              {shareFirst ? (
                <>
                  <button type="button" onClick={shareFile} className={mainBtn}>
                    <Share2 className="w-5 h-5" aria-hidden="true" /> Send PDF on WhatsApp
                  </button>
                  <p className="text-sm text-slate-600">Choose WhatsApp, then the customer, then press Send.</p>
                </>
              ) : (
                <>
                  <button type="button" onClick={openChat} className={mainBtn}>
                    <Share2 className="w-5 h-5" aria-hidden="true" /> Open WhatsApp with the PDF
                  </button>
                  <p className="text-sm text-slate-600">
                    The PDF is saved on this computer and WhatsApp opens with the message. In WhatsApp, press the clip (Attach)
                    button, choose Document, and pick <span className="font-medium text-slate-800">{file.name}</span>.
                  </p>
                  {canShareFile && (
                    <button type="button" onClick={shareFile} className={otherBtn}>
                      Share the PDF straight to WhatsApp (if WhatsApp is on this computer)
                    </button>
                  )}
                </>
              )}
              {shareFirst && (
                <details className="text-sm text-slate-600">
                  <summary className="cursor-pointer text-slate-700">WhatsApp did not open?</summary>
                  <div className="mt-2 space-y-2">
                    <input
                      type="tel"
                      inputMode="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Customer's 10-digit number"
                      aria-label="Customer's WhatsApp number"
                      className="w-full h-11 bg-white border border-slate-300 rounded-lg px-3 text-base text-slate-900"
                    />
                    <button type="button" onClick={openChat} className={otherBtn}>
                      Save PDF and open the customer&apos;s chat
                    </button>
                  </div>
                </details>
              )}
            </>
          )}

          {done && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-base text-emerald-900 flex gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
              <p>
                {done === "shared"
                  ? "WhatsApp has the PDF. Choose the customer and press Send there. If the message is missing, press and hold in the message box and choose Paste."
                  : `WhatsApp opened with the message. Attach the saved PDF (${file?.name}) with the clip button, then press Send.`}
              </p>
            </div>
          )}

          {error && <p className="text-base text-rose-700" role="alert">{error}</p>}
        </div>

        <div className="px-5 pb-5">
          <button type="button" onClick={onClose} className={otherBtn}>
            {done ? "Done" : "Close"}
          </button>
        </div>
      </div>
    </div>
  );
}
