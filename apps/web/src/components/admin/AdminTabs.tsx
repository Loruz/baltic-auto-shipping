import type { Route } from "next";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** Filter tabs on /admin list pages; each tab is a link with its own query. */
export function AdminTabs({
  label,
  tabs,
}: {
  label: string;
  tabs: { href: Route; label: string; count?: number; active: boolean }[];
}) {
  return (
    <nav
      aria-label={label}
      className="flex flex-wrap gap-1 self-start rounded-[10px] bg-surface-sunken p-1"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={cn(
            "flex h-[34px] items-center gap-1.5 rounded-[7px] px-3.5 text-[14px] leading-5 font-medium text-ink-muted hover:text-ink",
            tab.active && "bg-surface-raised font-semibold text-ink shadow-[var(--ds-shadow-card)]",
          )}
        >
          {tab.label}
          {tab.count !== undefined && (
            <span className="text-ink-subtle tabular-nums">{tab.count}</span>
          )}
        </Link>
      ))}
    </nav>
  );
}
