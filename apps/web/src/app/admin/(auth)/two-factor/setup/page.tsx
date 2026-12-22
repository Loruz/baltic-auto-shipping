import { messages } from "@bas/i18n";
import { notFound, redirect } from "next/navigation";
import { TwoFactorSetup } from "@/components/admin/TwoFactorSetup";
import { staffAccess } from "@/server/access";
import { adminI18n } from "@/server/admin-i18n";
import { getSession } from "@/server/session";

export default async function TwoFactorSetupPage() {
  const access = staffAccess((await getSession())?.user);
  if (access === "sign-in") redirect("/admin/sign-in");
  if (access === "forbidden") notFound();
  if (access === "allow") redirect("/admin"); // already set up
  const { locale, t } = await adminI18n();
  return <TwoFactorSetup t={t.auth} validation={messages[locale].validation} />;
}
