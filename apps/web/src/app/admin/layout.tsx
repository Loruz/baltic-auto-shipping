import type { Metadata } from "next";
import { adminI18n } from "@/server/admin-i18n";
import { fontVariables } from "../fonts";
import "../globals.css";

export const metadata: Metadata = {
  title: "Admin · Baltic Auto Shipping",
  robots: { index: false },
};

// Operator console (plan §5). The (console) group is guarded; (auth) holds sign-in and 2FA.
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  const { locale } = await adminI18n();
  return (
    <html lang={locale} className={fontVariables}>
      <body>{children}</body>
    </html>
  );
}
