import { messages } from "@bas/i18n";
import { TwoFactorVerifyForm } from "@/components/admin/TwoFactorVerifyForm";
import { adminI18n } from "@/server/admin-i18n";

// Reached from sign-in when the account has 2FA; Better Auth holds the pending sign-in in a cookie.
export default async function TwoFactorPage() {
  const { locale, t } = await adminI18n();
  return <TwoFactorVerifyForm t={t.auth} validation={messages[locale].validation} />;
}
