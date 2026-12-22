"use client";

import {
  CarFront,
  Calculator,
  History,
  Inbox,
  Layers,
  LayoutDashboard,
  RefreshCw,
  Users,
  Wallet,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const ICONS = {
  overview: LayoutDashboard,
  customers: Users,
  wonCars: CarFront,
  accessRequests: Inbox,
  deposits: Wallet,
  plans: Layers,
  rates: Calculator,
  sync: RefreshCw,
  audit: History,
} as const;

export interface AdminNavItem {
  href: Route;
  label: string;
  icon: keyof typeof ICONS;
  /** A count that needs action; `urgent` shows it in red. */
  count?: number;
  urgent?: boolean;
}

export interface AdminNavGroup {
  label: string;
  items: AdminNavItem[];
}

/** The sidebar's links; the current section is highlighted (the overview only on /admin itself). */
export function AdminNav({ label, groups }: { label: string; groups: AdminNavGroup[] }) {
  const pathname = usePathname();
  const isCurrent = (href: string) =>
    href === "/admin"
      ? pathname === "/admin"
      : pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label={label} className="flex flex-1 flex-col gap-0.5 px-3 py-2">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          <span className="px-3 pt-4 pb-1.5 text-label text-white/55 uppercase">{group.label}</span>
          {group.items.map((item) => {
            const Icon = ICONS[item.icon];
            const current = isCurrent(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center gap-3 rounded-md px-3 text-[14px] leading-5 text-white/80 hover:bg-white/8 hover:text-white",
                  current && "bg-white/12 font-semibold text-white",
                )}
              >
                <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
                <span className="flex-1">{item.label}</span>
                {item.count ? (
                  <span
                    className={cn(
                      "min-w-5 rounded-full px-1.5 text-center text-xs leading-5 font-semibold text-white",
                      item.urgent ? "bg-danger" : "bg-white/15",
                    )}
                  >
                    {item.count}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
