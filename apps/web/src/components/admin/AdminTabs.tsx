import type { Route } from "next";
import Link from "next/link";

/** Filter tabs on /admin list pages; each tab is a link with its own query. */
export function AdminTabs({
  tabs,
}: {
  tabs: { href: Route; label: React.ReactNode; active: boolean }[];
}) {
  return (
    <nav className="flex gap-2 text-body-strong">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          aria-current={tab.active ? "page" : undefined}
          className={`rounded-sm px-3 py-1 ${tab.active ? "bg-brand text-white" : "text-brand hover:bg-brand-soft"}`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
