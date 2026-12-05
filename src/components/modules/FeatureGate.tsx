import type { ReactNode } from "react";
import { canAccessModule } from "@/lib/security/rbac";
import type { AppRole, EffectiveModuleMap, ModuleKey } from "@/types/database";

interface FeatureGateProps {
  module: ModuleKey;
  effectiveModules: EffectiveModuleMap;
  role: AppRole;
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * Layer 1 (UI) Enforcement:
 * Renders children ONLY when the module is effectively enabled for the clinic
 * AND the active role is permitted by the RBAC matrix.
 */
export function FeatureGate({
  module,
  effectiveModules,
  role,
  fallback = null,
  children,
}: FeatureGateProps) {
  const isEnabled = effectiveModules[module] === true;
  const isRoleAllowed = canAccessModule(role, module);

  if (!isEnabled || !isRoleAllowed) {
    return <>{fallback}</>;
  }

  return <>{children}</>;
}
