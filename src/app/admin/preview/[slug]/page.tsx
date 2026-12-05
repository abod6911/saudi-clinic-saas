import { redirect } from "next/navigation";
import { canAccessAdminPanel } from "@/lib/security/rbac";
import { getAuthenticatedContext } from "@/lib/security/session";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { clinicSlugSchema } from "@/lib/validation/schemas";

export const dynamic = "force-dynamic";

interface AdminPreviewPageProps {
  params: Promise<{ slug: string }>;
}

export default async function AdminPreviewRedirectPage({
  params,
}: AdminPreviewPageProps) {
  if (!isSupabaseConfigured()) {
    redirect("/");
  }

  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    redirect("/login");
  }

  if (!canAccessAdminPanel(ctx.isSuperAdmin ? "super_admin" : null)) {
    redirect("/forbidden");
  }

  const { slug } = await params;
  const parsed = clinicSlugSchema.safeParse(slug);
  if (!parsed.success) {
    redirect("/admin");
  }

  redirect(`/clinic/${parsed.data}?as=clinic_owner`);
}
