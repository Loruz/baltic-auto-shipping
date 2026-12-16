import type { Route } from "next";
import Image from "next/image";
import Link from "next/link";
import { StaffSignOut } from "@/components/admin/StaffSignOut";
import { requireStaff } from "@/server/session";

// Every console page sits behind this guard: staff role + TOTP 2FA (plan §5).
export default async function ConsoleLayout({ children }: LayoutProps<"/admin">) {
  const { user } = await requireStaff();
  type NavLink = { href: Route; label: string };
  const links: NavLink[] = [
    { href: "/admin", label: "Console" },
    { href: "/admin/customers", label: "Customers" },
    { href: "/admin/won-cars", label: "Won cars" },
    { href: "/admin/access-requests", label: "Access requests" },
  ];
  if (user.role === "admin") {
    links.push(
      { href: "/admin/deposits", label: "Deposits" },
      { href: "/admin/plans", label: "Plans" },
      { href: "/admin/rates", label: "Rate cards" },
      { href: "/admin/sync", label: "Data sync" },
    );
  }
  return (
    <>
      <header className="flex flex-wrap items-center gap-4 bg-harbour px-4 py-2 text-white">
        <Image src="/brand/baltic-logo.svg" alt="Baltic Auto Shipping" width={215} height={32} />
        <span className="text-label text-white/70">Admin</span>
        <nav className="flex gap-4 text-body-strong">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="text-white hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
        <span className="ml-auto text-body-s text-white/80">
          {user.email} · {user.role}
        </span>
        <StaffSignOut />
      </header>
      <main className="p-4">{children}</main>
    </>
  );
}
