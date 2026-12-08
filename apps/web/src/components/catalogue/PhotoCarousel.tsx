"use client";

import { useState } from "react";

/**
 * The photo frame of a lot card: auction photos at 4:3, previous/next on hover or focus.
 * Photos are the auction's own links (B15); a lot without photos keeps the empty frame.
 */
export function PhotoCarousel({
  images,
  total,
  title,
  labels,
}: {
  images: string[];
  total: number;
  title: string;
  labels: { prev: string; next: string; noPhoto: string; photoOf: string };
}) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const count = images.length;
  const step = (by: number) => setIndex((i) => (i + by + count) % count);
  const src = images[index];

  return (
    <div className="ll-photo">
      {src && !failed[index] ? (
        // Auction-hosted photos: plain <img>, nothing is copied or resized by us (B15).
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={labels.photoOf
            .replace("{title}", title)
            .replace("{n}", String(index + 1))
            .replace("{count}", String(total))}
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
        <span className="ll-photo__count">
          {index + 1}/{total}
        </span>
      )}
      {count > 1 && (
        <>
          <button
            className="ll-photo__nav ll-photo__nav--prev"
            type="button"
            aria-label={labels.prev}
            onClick={() => step(-1)}
          >
            ‹
          </button>
          <button
            className="ll-photo__nav ll-photo__nav--next"
            type="button"
            aria-label={labels.next}
            onClick={() => step(1)}
          >
            ›
          </button>
          <span className="ll-photo__dots" aria-hidden="true">
            {images.slice(0, 5).map((_, i) => (
              <i
                key={i}
                style={
                  i === Math.min(index, 4)
                    ? { background: "#fff" }
                    : { background: "rgba(255,255,255,.6)" }
                }
              />
            ))}
          </span>
        </>
      )}
    </div>
  );
}
