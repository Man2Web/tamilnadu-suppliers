"use client";

import { formatDate } from "@/components/makebill/shared";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, FileText, Loader2, Paperclip, Trash2, Upload, X } from "lucide-react";
import type { Attachment, AttachmentEntityType } from "@/lib/types/modules";
import { ALLOWED_ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES } from "@/lib/types/modules";

interface Props {
  entityType: AttachmentEntityType;
  entityId: string;
  /** Bill / purchase number, shown in the all-attachments list. */
  entityLabel?: string;
  canEdit: boolean;
  title?: string;
  /** Called after an upload or delete, with the new list. */
  onChange?: (items: Attachment[]) => void;
}

const MAX_IMAGE_SIDE = 2000;

/** Shrinks large phone photos (JPEG/PNG/WEBP) so they fit the 5 MB limit; other files pass through. */
async function prepareFile(file: File): Promise<File> {
  const shrinkable = ["image/jpeg", "image/png", "image/webp"].includes(file.type);
  if (!shrinkable || (file.size <= 1.5 * 1024 * 1024 && file.type !== "image/png")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.(png|webp|jpe?g)$/i, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function AttachmentsPanel({ entityType, entityId, entityLabel, canEdit, title = "Attachments", onChange }: Props) {
  const [items, setItems] = useState<Attachment[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [preview, setPreview] = useState<Attachment | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!entityId) return;
    try {
      const res = await fetch(`/api/attachments?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`, { credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load attachments.");
      setItems(data);
      onChange?.(data);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entityType, entityId]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/attachments?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`, { credentials: "include" })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "Could not load attachments.");
        setItems(data);
      })
      .catch((e: Error) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [entityType, entityId]);

  const upload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      for (const original of Array.from(fileList)) {
        if (!ALLOWED_ATTACHMENT_TYPES.includes(original.type)) {
          throw new Error(`${original.name}: only photos (JPG, PNG, WEBP, HEIC) and PDF files can be attached.`);
        }
        const file = await prepareFile(original);
        if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${original.name} is larger than 5 MB.`);
        const form = new FormData();
        form.append("file", file);
        form.append("entityType", entityType);
        form.append("entityId", entityId);
        if (entityLabel) form.append("entityLabel", entityLabel);
        if (caption.trim()) form.append("caption", caption.trim());
        const res = await fetch("/api/attachments", { method: "POST", body: form, credentials: "include" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Could not upload ${original.name}.`);
      }
      setCaption("");
      await load();
    } catch (e: any) {
      setError(e.message);
      await load();
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
      if (cameraInput.current) cameraInput.current.value = "";
    }
  };

  const remove = async (att: Attachment) => {
    if (!window.confirm(`Delete ${att.fileName}? This cannot be undone.`)) return;
    setError(null);
    const res = await fetch(`/api/attachments/${att.id}`, { method: "DELETE", credentials: "include" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError(data.error || "Could not delete the file.");
    await load();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold text-slate-800 flex items-center gap-2">
          <Paperclip className="w-4 h-4 text-indigo-600" />
          {title}
          <span className="font-normal text-slate-500 normal-case tracking-normal">({items.length})</span>
        </div>
      </div>

      {error && (
        <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 flex items-start justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss" className="text-rose-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {canEdit && (
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Caption (optional), e.g. Delivery photo"
            className="flex-1 bg-white border border-slate-300 rounded-lg px-3 py-2 text-slate-900"
          />
          <input ref={fileInput} type="file" multiple accept={ALLOWED_ATTACHMENT_TYPES.join(",")} className="hidden" onChange={(e) => upload(e.target.files)} />
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files)} />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold disabled:opacity-60"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading ? "Uploading…" : "Add files"}
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => cameraInput.current?.click()}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold border border-slate-300 disabled:opacity-60"
          >
            <Camera className="w-3.5 h-3.5" />
            Take photo
          </button>
        </div>
      )}
      {canEdit && <p className="text-xs text-slate-500">Photos and PDF files, up to 5 MB each. Large photos are shrunk automatically.</p>}

      {loading ? (
        <div className="py-6 text-center text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading files…
        </div>
      ) : items.length === 0 ? (
        <div className="py-6 text-center text-slate-500">No files attached yet.</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {items.map((att) => {
            const isImage = att.mimeType.startsWith("image/") && !/hei[cf]/.test(att.mimeType);
            return (
              <div key={att.id} className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 flex flex-col">
                <button
                  type="button"
                  onClick={() => (isImage ? setPreview(att) : window.open(`/api/attachments/${att.id}`, "_blank", "noopener"))}
                  className="h-28 flex items-center justify-center bg-white"
                  title={`Open ${att.fileName}`}
                >
                  {isImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/attachments/${att.id}`} alt={att.caption || att.fileName} className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <FileText className="w-10 h-10 text-slate-500" />
                  )}
                </button>
                <div className="p-2 space-y-0.5">
                  <div className="font-semibold text-slate-800 truncate" title={att.fileName}>
                    {att.caption || att.fileName}
                  </div>
                  <div className="text-2xs text-slate-500 truncate">
                    {formatSize(att.sizeBytes)} · {formatDate(att.createdAt)}
                    {att.uploadedBy ? ` · ${att.uploadedBy}` : ""}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <a href={`/api/attachments/${att.id}?download=1`} className="text-indigo-600 font-semibold hover:underline">
                      Download
                    </a>
                    {canEdit && (
                      <button type="button" onClick={() => remove(att)} className="text-rose-600 hover:text-rose-800" aria-label={`Delete ${att.fileName}`}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {preview && (
        <div role="dialog" aria-modal="true" aria-label={preview.fileName} className="fixed inset-0 z-[60] bg-slate-900/80 flex items-center justify-center p-4" onClick={() => setPreview(null)}>
          <div className="relative max-w-5xl max-h-full" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setPreview(null)} aria-label="Close preview" className="absolute -top-3 -right-3 bg-white rounded-full p-1.5 shadow">
              <X className="w-4 h-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api/attachments/${preview.id}`} alt={preview.caption || preview.fileName} className="max-h-[85vh] max-w-full rounded-lg bg-white" />
            <div className="mt-2 text-center text-white text-xs">{preview.caption || preview.fileName}</div>
          </div>
        </div>
      )}
    </div>
  );
}
