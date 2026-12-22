"use client";

import type { Locale } from "@bas/i18n";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { setAdminLocaleAction } from "@/server/admin-actions";

/** LT / EN for the console; the server action stores the choice and reloads the same page. */
export function LocaleSwitch({ locale, label }: { locale: Locale; label: string }) {
  const pathname = usePathname();
  return (
    <form
      action={setAdminLocaleAction}
      role="group"
      aria-label={label}
      className="flex rounded-lg bg-black/25 p-[3px]"
    >
      <input type="hidden" name="back" value={pathname} />
      {(["lt", "en"] as const).map((code) => (
        <button
          key={code}
          name="locale"
          value={code}
          aria-pressed={code === locale}
          className={cn(
            "h-[30px] flex-1 rounded-md text-[13px] leading-[18px] font-semibold uppercase",
            code === locale ? "bg-white/15 text-white" : "text-white/60 hover:text-white",
          )}
        >
          {code}
        </button>
      ))}
    </form>
  );
}
