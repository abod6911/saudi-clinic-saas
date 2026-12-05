import { AlertCircle } from "lucide-react";
import { z } from "zod";
import { PublicReviewCard } from "@/components/reviews/PublicReviewCard";
import { createSupabaseAnonServerClient } from "@/lib/supabase/anon";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import type { PublicReviewContextPayload } from "@/types/database";

export const dynamic = "force-dynamic";

interface PublicReviewPageProps {
  params: Promise<{ token: string }>;
}

export default async function PublicReviewPage({
  params,
}: PublicReviewPageProps) {
  const { token } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
        <div className="max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-10 w-10 text-amber-500" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">
            الخدمة غير مهيأة حالياً
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            يرجى المحاولة لاحقاً أو إبلاغ موظف الاستقبال.
          </p>
        </div>
      </main>
    );
  }

  const parsedToken = z.string().uuid().safeParse(token);
  let context: PublicReviewContextPayload | null = null;

  if (parsedToken.success) {
    const anonClient = createSupabaseAnonServerClient();
    const { data, error } = await anonClient.rpc("get_public_review_context", {
      target_token: parsedToken.data,
    });
    if (!error && data && typeof data === "object") {
      context = data as PublicReviewContextPayload;
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-teal-50/60 via-slate-50 to-white px-4 py-10">
      {context ? (
        <PublicReviewCard token={token} context={context} />
      ) : (
        <div className="mx-auto max-w-md rounded-3xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <AlertCircle className="mx-auto h-12 w-12 text-rose-500" />
          <h1 className="mt-4 text-xl font-extrabold text-slate-900">
            رابط التقييم غير صالح أو منتهي
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            تأكد من مسح رمز QR الصحيح في مكتب الاستقبال أو التواصل مع إدارة العيادة.
          </p>
        </div>
      )}
    </main>
  );
}
