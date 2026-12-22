import { messages } from "@bas/i18n";
import { StaffSignInForm } from "@/components/admin/StaffSignInForm";
import { adminI18n } from "@/server/admin-i18n";

export default async function StaffSignInPage() {
  const { locale, t } = await adminI18n();
  return <StaffSignInForm t={t.auth} validation={messages[locale].validation} />;
}
