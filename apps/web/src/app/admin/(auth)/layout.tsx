import { messages } from "@bas/i18n";
import type { Route } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { adminI18n } from "@/server/admin-i18n";

/** Staff sign-in and two-factor screens: the customer sign-in layout with the staff panel. */
export default async function StaffAuthLayout({ children }: { children: React.ReactNode }) {
  const { locale } = await adminI18n();
  return (
    <AuthShell t={messages[locale]} panel="staff" homeHref={`/${locale}` as Route}>
      {children}
    </AuthShell>
  );
}
