"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Columns2,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import type { EmrAttachmentCategory, EmrAttachmentRow } from "@/types/database";

interface EmrMediaVaultProps {
  clinicSlug: string;
  patientId: string;
  activeEncounterId: string | null;
  attachments: EmrAttachmentRow[];
}

const CATEGORY_LABELS_AR: Readonly<Record<EmrAttachmentCategory, string>> = {
  before: "قبل الجلسة",
  after: "بعد الجلسة",
  xray: "أشعة طبية",
  lab: "تحاليل مخبرية",
  document: "مستند طبي",
};

interface SignedPreviewState {
  attachmentId: string;
  signedUrl: string;
  mimeType: string;
  originalFilename: string;
  category: EmrAttachmentCategory;
  label: string | null;
  expiresInSeconds: number;
}

export function EmrMediaVault({
  clinicSlug,
  patientId,
  activeEncounterId,
  attachments,
}: EmrMediaVaultProps) {
  const router = useRouter();
  const [category, setCategory] = useState<EmrAttachmentCategory>("before");
  const [label, setLabel] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [loadingSignedId, setLoadingSignedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<SignedPreviewState | null>(null);

  // Side-by-side Before / After Comparison state
  const [compareOpen, setCompareOpen] = useState(false);
  const [beforeId, setBeforeId] = useState("");
  const [afterId, setAfterId] = useState("");
  const [compareUrls, setCompareUrls] = useState<{
    beforeUrl: string;
    afterUrl: string;
  } | null>(null);
  const [isLoadingCompare, setIsLoadingCompare] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile) {
      setFeedback({ type: "error", text: "يرجى اختيار ملف أولاً." });
      return;
    }

    setIsUploading(true);
    setFeedback(null);
    try {
      const formData = new FormData();
      formData.set("file", selectedFile);
      formData.set("patientId", patientId);
      if (activeEncounterId) {
        formData.set("encounterId", activeEncounterId);
      }
      formData.set("category", category);
      if (label.trim()) {
        formData.set("label", label.trim());
      }

      const res = await fetch(
        `/api/clinics/${encodeURIComponent(clinicSlug)}/modules/smart_emr/media/upload`,
        {
          method: "POST",
          body: formData,
        }
      );
      const data = (await res.json()) as {
        ok?: boolean;
        messageAr?: string;
        message?: string;
      };
      if (!res.ok) {
        setFeedback({
          type: "error",
          text: data.message ?? data.messageAr ?? "تعذّر رفع الملف.",
        });
        return;
      }

      setFeedback({
        type: "success",
        text: data.messageAr ?? "تم رفع الملف بنجاح.",
      });
      setSelectedFile(null);
      setLabel("");
      router.refresh();
    } catch {
      setFeedback({ type: "error", text: "تعذّر الاتصال بخدمة رفع الملفات." });
    } finally {
      setIsUploading(false);
    }
  }

  async function fetchSignedUrl(
    attachmentId: string
  ): Promise<SignedPreviewState | null> {
    const res = await fetch(
      `/api/clinics/${encodeURIComponent(clinicSlug)}/modules/smart_emr/media/${encodeURIComponent(attachmentId)}/signed-url`,
      { cache: "no-store" }
    );
    const data = (await res.json()) as {
      signedUrl?: string;
      expiresInSeconds?: number;
      mimeType?: string;
      originalFilename?: string;
      category?: EmrAttachmentCategory;
      label?: string | null;
      message?: string;
    };

    if (!res.ok || !data.signedUrl) {
      setFeedback({
        type: "error",
        text: data.message ?? "تعذّر توليد رابط العرض المؤقت.",
      });
      return null;
    }

    return {
      attachmentId,
      signedUrl: data.signedUrl,
      mimeType: data.mimeType ?? "application/octet-stream",
      originalFilename: data.originalFilename ?? "file",
      category: data.category ?? "document",
      label: data.label ?? null,
      expiresInSeconds: data.expiresInSeconds ?? 120,
    };
  }

  async function handleOpenSignedPreview(attachmentId: string) {
    setLoadingSignedId(attachmentId);
    setFeedback(null);
    try {
      const signed = await fetchSignedUrl(attachmentId);
      if (signed) {
        setPreview(signed);
        // Auto-expire client preview after 120 seconds matching server TTL
        setTimeout(() => {
          setPreview((prev) =>
            prev?.attachmentId === attachmentId ? null : prev
          );
        }, signed.expiresInSeconds * 1000);
      }
    } finally {
      setLoadingSignedId(null);
    }
  }

  async function handleLoadComparison() {
    if (!beforeId || !afterId) {
      setFeedback({
        type: "error",
        text: "يرجى اختيار صورة (قبل) وصورة (بعد) للمقارنة.",
      });
      return;
    }
    setIsLoadingCompare(true);
    setFeedback(null);
    try {
      const [b, a] = await Promise.all([
        fetchSignedUrl(beforeId),
        fetchSignedUrl(afterId),
      ]);
      if (b && a) {
        setCompareUrls({ beforeUrl: b.signedUrl, afterUrl: a.signedUrl });
      }
    } finally {
      setIsLoadingCompare(false);
    }
  }

  const imageAttachments = attachments.filter((a) =>
    a.mime_type.startsWith("image/")
  );
  const beforeImages = imageAttachments.filter((a) => a.category === "before");
  const afterImages = imageAttachments.filter((a) => a.category === "after");

  return (
    <div className="space-y-5">
      {feedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <XCircle className="h-4 w-4 text-rose-600" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="opacity-70 hover:opacity-100"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Upload Form */}
      <form
        onSubmit={handleUpload}
        className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-teal-700" />
            <h4 className="text-sm font-bold text-slate-900">
              رفع مرفق طبي إلى المخزن الخاص (clinic-emr-media)
            </h4>
          </div>
          <span className="text-[11px] text-slate-500">
            JPG / PNG / WEBP / PDF • الحد الأقصى 10MB • روابط موقّتة لدقيقتين فقط
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-3">
            <select
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as EmrAttachmentCategory)
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
            >
              {(Object.keys(CATEGORY_LABELS_AR) as EmrAttachmentCategory[]).map(
                (cat) => (
                  <option key={cat} value={cat}>
                    {CATEGORY_LABELS_AR[cat]}
                  </option>
                )
              )}
            </select>
          </div>

          <div className="md:col-span-3">
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="وصف مختصر (مثال: أشعة بانوراما)"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
            />
          </div>

          <div className="md:col-span-4">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs file:me-2 file:rounded-lg file:border-0 file:bg-teal-50 file:px-2.5 file:py-1 file:text-xs file:font-bold file:text-teal-800"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={isUploading || !selectedFile}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-bold text-white transition hover:bg-teal-800 disabled:opacity-50"
            >
              {isUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              رفع آمن
            </button>
          </div>
        </div>
      </form>

      {/* Side-by-Side Before / After Comparison Toggle */}
      {imageAttachments.length >= 2 && (
        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-950">
              <Columns2 className="h-4 w-4 text-indigo-700" />
              <span>مقارنة قبل وبعد (Before / After Side-by-Side)</span>
            </div>
            <button
              type="button"
              onClick={() => setCompareOpen((v) => !v)}
              className="rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-800"
            >
              {compareOpen ? "إغلاق المقارنة" : "فتح وضع المقارنة"}
            </button>
          </div>

          {compareOpen && (
            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <select
                  value={beforeId}
                  onChange={(e) => setBeforeId(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">-- اختر صورة (قبل) --</option>
                  {(beforeImages.length > 0 ? beforeImages : imageAttachments).map(
                    (img) => (
                      <option key={img.id} value={img.id}>
                        {img.label || img.original_filename}
                      </option>
                    )
                  )}
                </select>

                <select
                  value={afterId}
                  onChange={(e) => setAfterId(e.target.value)}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">-- اختر صورة (بعد) --</option>
                  {(afterImages.length > 0 ? afterImages : imageAttachments).map(
                    (img) => (
                      <option key={img.id} value={img.id}>
                        {img.label || img.original_filename}
                      </option>
                    )
                  )}
                </select>

                <button
                  type="button"
                  disabled={isLoadingCompare || !beforeId || !afterId}
                  onClick={() => void handleLoadComparison()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {isLoadingCompare && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  توليد روابط مؤقتة للمقارنة
                </button>
              </div>

              {compareUrls && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-2">
                    <p className="mb-1.5 text-center text-xs font-bold text-slate-700">
                      قبل الجلسة (Before)
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={compareUrls.beforeUrl}
                      alt="قبل الجلسة"
                      className="h-64 w-full rounded-lg object-contain bg-slate-950"
                    />
                  </div>
                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white p-2">
                    <p className="mb-1.5 text-center text-xs font-bold text-slate-700">
                      بعد الجلسة (After)
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={compareUrls.afterUrl}
                      alt="بعد الجلسة"
                      className="h-64 w-full rounded-lg object-contain bg-slate-950"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Attachments List */}
      {attachments.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
          لا توجد صور أو أشعة مرفوعة لهذا المريض بعد.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  {att.mime_type === "application/pdf" ? (
                    <FileText className="h-5 w-5" />
                  ) : (
                    <ImageIcon className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-slate-900">
                    {att.label || att.original_filename}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {CATEGORY_LABELS_AR[att.category]} •{" "}
                    {Math.max(1, Math.round(att.file_size_bytes / 1024))} KB
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={loadingSignedId === att.id}
                onClick={() => void handleOpenSignedPreview(att.id)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {loadingSignedId === att.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
                عرض آمن (2د)
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Ephemeral 2-Minute Signed URL Preview Modal */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  {preview.label || preview.originalFilename}
                </h4>
                <p className="text-[11px] text-amber-700">
                  رابط موقّت مشفّر ينتهي تلقائياً خلال {preview.expiresInSeconds}{" "}
                  ثانية — تم توثيق العرض في سجل التدقيق
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {preview.mimeType === "application/pdf" ? (
              <div className="space-y-3 py-6 text-center">
                <FileText className="mx-auto h-12 w-12 text-teal-700" />
                <a
                  href={preview.signedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-800"
                >
                  فتح ملف PDF في نافذة جديدة (صالح لدقيقتين)
                </a>
              </div>
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={preview.signedUrl}
                alt={preview.label || preview.originalFilename}
                className="max-h-[70vh] w-full rounded-xl bg-slate-950 object-contain"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
