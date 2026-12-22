"use client";

import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/**
 * Below the `md` breakpoint the sidebar becomes a menu button that slides the same sidebar in
 * from the left; it closes itself once a link changes the page.
 */
export function AdminMobileNav({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={label}
        className="flex size-10 shrink-0 items-center justify-center rounded-md border border-line text-ink-muted hover:bg-brand-soft md:hidden"
      >
        <Menu className="size-5" strokeWidth={1.75} aria-hidden />
      </SheetTrigger>
      <SheetContent
        side="left"
        className="w-[280px] max-w-[85vw] gap-0 overflow-y-auto border-0 bg-harbour p-0 text-white [&>button]:text-white"
      >
        <SheetTitle className="sr-only">{label}</SheetTitle>
        {children}
      </SheetContent>
    </Sheet>
  );
}
