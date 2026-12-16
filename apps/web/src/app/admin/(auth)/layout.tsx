import { messages } from "@bas/i18n";
import type { Route } from "next";
import { AuthShell } from "@/components/auth/AuthShell";

/** Staff sign-in and two-factor screens: the customer sign-in layout with the staff panel. */
export default function StaffAuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthShell t={messages.en} panel="staff" homeHref={"/en" as Route}>
      {children}
    </AuthShell>
  );
}
