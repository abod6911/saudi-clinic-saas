import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, History, ShieldOff } from "lucide-react";
import { ClinicWorkspaceShell } from "@/components/clinic/ClinicWorkspaceShell";
import { SetupRequiredBanner } from "@/components/common/SetupRequiredBanner";
import { loadClinicWorkspaceContext } from "@/lib/clinic/loader";
import { canViewAuditLogs, ROLE_LABELS_AR } from "@/lib/security/rbac";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuditLogRow } from "@/types/database";

export const dynamic = "force-dynamic";

interface ClinicAuditPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ as?: string }>;
}

export default async function ClinicAuditPage({
  params,
  searchParams,
}: ClinicAuditPageProps) {
  if (!isSupabaseConfigured()) {
    return <SetupRequiredBanner />;
  }

  const { slug } = await params;
  const { as: previewAs } = await searchParams;
  const workspace = await loadClinicWorkspaceContext(slug, previewAs);

  if (!workspace) {
    notFound();
  }

  const { clinic, effectiveViewRole, isSuperAdmin } = workspace;
  const querySuffix = isSuperAdmin ? `?as=${effectiveViewRole}` : "";

  if (!canViewAuditLogs(effectiveViewRole)) {
    return (
      <ClinicWorkspaceShell
        workspace={workspace}
        activePath="audit"
        currentRelativePath={`/clinic/${clinic.slug}/audit`}
      >
        <section className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-200">
            <ShieldOff className="h-7 w-7" />
          </div>
          <p className="ltr-field text-xs font-bold tracking-widest text-rose-600 uppercase">
            HTTP 403 • AUDIT_LOG_ACCESS_DENIED
          </p>
          <h2 className="mt-2 text-xl font-bold text-slate-900">
            ليس لديك صلاحية الاطلاع على سجل التدقيق
          </h2>
          <p className="mt-2 text-sm text-slate-600">
            الاطلاع على سجل تدقيق العيادة محصور بـ «مالك العيادة» و«مدير المنصة»
            فقط. دورك النشط ({ROLE_LABELS_AR[effectiveViewRole]}) غير مصرّح له.
          </p>
          <Link
            href={`/clinic/${clinic.slug}${querySuffix}`}
            className="mt-6 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800"
          >
            <ArrowRight className="h-4 w-4" />
            العودة إلى لوحة العيادة
          </Link>
        </section>
      </ClinicWorkspaceShell>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("audit_logs")
    .select(
      "id, clinic_id, actor_user_id, actor_role, action, entity_type, entity_id, metadata, ip_address, created_at"
    )
    .eq("clinic_id", clinic.id)
    .order("created_at", { ascending: false })
    .limit(50);

  const logs = (data ?? []) as AuditLogRow[];

  return (
    <ClinicWorkspaceShell
      workspace={workspace}
      activePath="audit"
      currentRelativePath={`/clinic/${clinic.slug}/audit`}
    >
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-3 border-b border-slate-100 px-6 py-4">
          <History className="h-5 w-5 text-teal-700" />
          <div>
            <h2 className="text-base font-bold text-slate-900">
              سجل تدقيق عيادة {clinic.name}
            </h2>
            <p className="text-xs text-slate-500">
              سجل محمي بسياسات العزل RLS (إضافة فقط — لا يقبل التعديل أو الحذف).
            </p>
          </div>
        </div>

        {logs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            لا توجد سجلات تدقيق مسجلة لهذه العيادة بعد.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-3 text-start">الوقت</th>
                  <th className="px-4 py-3 text-start">الإجراء</th>
                  <th className="px-4 py-3 text-start">الدور المنفّذ</th>
                  <th className="px-4 py-3 text-start">البيانات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="ltr-field whitespace-nowrap px-4 py-3 font-mono text-slate-600">
                      {new Date(log.created_at).toLocaleString("en-GB")}
                    </td>
                    <td className="ltr-field px-4 py-3 font-mono font-semibold text-teal-800">
                      {log.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {log.actor_role === "system"
                        ? "النظام"
                        : ROLE_LABELS_AR[log.actor_role]}
                    </td>
                    <td className="ltr-field max-w-md truncate px-4 py-3 font-mono text-slate-600">
                      {JSON.stringify(log.metadata)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </ClinicWorkspaceShell>
  );
}
