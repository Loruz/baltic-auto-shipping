import Image from "next/image";
import { StaffSignOut } from "@/components/admin/StaffSignOut";
import { requireStaff } from "@/server/session";

// Every console page sits behind this guard: staff role + TOTP 2FA (plan §5).
export default async function ConsoleLayout({ children }: LayoutProps<"/admin">) {
  const { user } = await requireStaff();
  return (
    <>
      <header className="flex items-center gap-4 bg-harbour px-4 py-2 text-white">
        <Image src="/brand/baltic-logo.svg" alt="Baltic Auto Shipping" width={215} height={32} />
        <span className="text-label text-white/70">Admin</span>
        <span className="ml-auto text-body-s text-white/80">
          {user.email} · {user.role}
        </span>
        <StaffSignOut />
      </header>
      <main className="p-4">{children}</main>
    </>
  );
}
