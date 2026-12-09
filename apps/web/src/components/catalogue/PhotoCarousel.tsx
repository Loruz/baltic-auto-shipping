"use client";

import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import { fill } from "@/lib/fill";

/**
 * The photo frame of a lot card: auction photos at 4:3, previous/next on hover or focus. A card
 * carries the first few photos only; on the last of them a link leads to the lot page for the rest.
 * Photos are the auction's own links (B15); a lot without photos keeps the empty frame.
 */
export function PhotoCarousel({
  images,
  total,
  title,
  href,
  labels,
}: {
  images: string[];
  total: number;
  title: string;
  href: Route;
  labels: { prev: string; next: string; noPhoto: string; photoOf: string; viewAll: string };
}) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const count = images.length;
  const step = (by: number) => setIndex((i) => (i + by + count) % count);
  const src = images[index];
  const more = total > count && index === count - 1;

  return (
    <div className="bas-photo">
      {src && !failed[index] ? (
        // Auction-hosted photos: plain <img>, nothing is copied or resized by us (B15).
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={fill(labels.photoOf, { title, n: index + 1, count: total })}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed((f) => ({ ...f, [index]: true }))}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <span className="text-[13px] font-semibold">{labels.noPhoto}</span>
      )}
      {total > 0 && (
        <span className="bas-photo__count">
          {index + 1}/{total}
        </span>
      )}
      {more && (
        <Link href={href} className="bas-photo__more bas-on-dark">
          {fill(labels.viewAll, { count: total })}
        </Link>
      )}
      {count > 1 && (
        <>
          <button
            className="bas-photo__nav bas-photo__nav--prev"
            type="button"
            aria-label={labels.prev}
            onClick={() => step(-1)}
          >
            ‹
          </button>
          <button
            className="bas-photo__nav bas-photo__nav--next"
            type="button"
            aria-label={labels.next}
            onClick={() => step(1)}
          >
            ›
          </button>
          <span className="bas-photo__dots" aria-hidden="true">
            {images.slice(0, 5).map((_, i) => (
              <i key={i} data-on={i === Math.min(index, 4) || undefined} />
            ))}
          </span>
        </>
      )}
    </div>
  );
}
