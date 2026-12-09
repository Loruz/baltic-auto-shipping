import type { Route } from "next";
import Link from "next/link";

/** Page numbers around the current one, with gaps: 1 … 4 5 6 … 24. */
export function pageList(page: number, pages: number): (number | "gap")[] {
  const wanted = [1, page - 1, page, page + 1, pages].filter((p) => p >= 1 && p <= pages);
  const sorted = [...new Set(wanted)].sort((a, b) => a - b);
  return sorted.flatMap((p, i) => (i > 0 && p - sorted[i - 1]! > 1 ? ["gap" as const, p] : [p]));
}

/** One button of the bar; without a link (no previous page) it shows disabled. */
function PageButton({
  href,
  current,
  children,
}: {
  href: Route | null;
  current?: boolean;
  children: React.ReactNode;
}) {
  const look = `bas-btn bas-btn--sm ${current ? "bas-btn--primary" : "bas-btn--secondary"}`;
  if (!href) {
    return (
      <span className={`${look} opacity-45`} aria-disabled="true">
        {children}
      </span>
    );
  }
  return (
    <Link className={look} href={href} aria-current={current ? "page" : undefined}>
      {children}
    </Link>
  );
}

/** Previous, page numbers and next. Renders nothing for a single page. */
export function Pagination({
  page,
  pages,
  hrefFor,
  labels,
}: {
  page: number;
  pages: number;
  hrefFor: (page: number) => Route;
  labels: { nav: string; previous: string; next: string };
}) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={labels.nav} className="flex flex-wrap justify-center gap-2 pt-2">
      <PageButton href={page > 1 ? hrefFor(page - 1) : null}>{labels.previous}</PageButton>
      {pageList(page, pages).map((p, i) =>
        p === "gap" ? (
          <span key={`gap-${i}`} className="self-center text-ink-subtle">
            …
          </span>
        ) : (
          <PageButton key={p} href={hrefFor(p)} current={p === page}>
            {p}
          </PageButton>
        ),
      )}
      <PageButton href={page < pages ? hrefFor(page + 1) : null}>{labels.next}</PageButton>
    </nav>
  );
}
