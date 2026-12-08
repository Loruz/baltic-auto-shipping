"use client";

import { ChevronLeft, ChevronRight, Expand, X, ZoomIn, ZoomOut } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect, useRef, useState, type MouseEvent, type TouchEvent } from "react";
import { Dialog, DialogPortal, DialogTitle } from "@/components/ui/dialog";
import { photoSize } from "@/lib/photos";

export interface GalleryLabels {
  prev: string;
  next: string;
  noPhoto: string;
  /** "{title}, photo {n} of {count}" */
  photoOf: string;
  /** "View all {count} photos" */
  viewAll: string;
  zoomIn: string;
  zoomOut: string;
  close: string;
  /** Dialog title: "Photos of {title}" */
  dialogTitle: string;
}

/** The magnifier: lens on the photo, enlarged view beside it. */
const ZOOM = 3;
/** The viewer's 1:1 zoom. */
const VIEWER_ZOOM = 2.5;

const fillIn = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));

/**
 * Lot page gallery. Hovering a thumbnail shows it large; hovering the large photo shows a magnifier
 * beside it (wide screens with a mouse); clicking a photo opens every photo full screen.
 */
export function LotGallery({
  images,
  title,
  labels,
}: {
  images: string[];
  title: string;
  labels: GalleryLabels;
}) {
  const [index, setIndex] = useState(0);
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [lens, setLens] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const count = images.length;
  const alt = (n: number) => fillIn(labels.photoOf, { title, n: n + 1, count });
  const step = (by: number) => setIndex((i) => (i + by + count) % count);

  function onMove(event: MouseEvent<HTMLDivElement>) {
    // Only where there is room beside the photo and a mouse to steer it.
    if (!window.matchMedia("(hover: hover) and (min-width: 1024px)").matches) return;
    // Not while over the buttons on the photo.
    if ((event.target as HTMLElement).closest("button")) return setLens(null);
    const box = frame.current!.getBoundingClientRect();
    const w = box.width / ZOOM;
    const h = box.height / ZOOM;
    const x = Math.min(Math.max(event.clientX - box.left - w / 2, 0), box.width - w);
    const y = Math.min(Math.max(event.clientY - box.top - h / 2, 0), box.height - h);
    setLens({ x, y, w, h });
  }

  if (count === 0) {
    return (
      <div className="ll-photo overflow-hidden rounded-md">
        <span className="text-sm font-semibold">{labels.noPhoto}</span>
      </div>
    );
  }

  const box = frame.current;
  return (
    <>
      <div className="relative">
        <div
          ref={frame}
          className="ll-photo cursor-zoom-in overflow-hidden rounded-md"
          onMouseMove={onMove}
          onMouseLeave={() => setLens(null)}
          onClick={() => setViewerAt(index)}
        >
          {/* Auction-hosted photos (B15): shown as linked, never copied or cropped by us. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={images[index]}
            alt={alt(index)}
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <span className="ll-photo__count">
            {index + 1}/{count}
          </span>
          {lens && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute z-[1] rounded-sm border border-white/80 bg-white/30"
              style={{ left: lens.x, top: lens.y, width: lens.w, height: lens.h }}
            />
          )}
          {count > 1 && (
            <>
              <button
                className="ll-photo__nav ll-photo__nav--prev !opacity-100"
                type="button"
                aria-label={labels.prev}
                onClick={(e) => {
                  e.stopPropagation();
                  step(-1);
                }}
              >
                ‹
              </button>
              <button
                className="ll-photo__nav ll-photo__nav--next !opacity-100"
                type="button"
                aria-label={labels.next}
                onClick={(e) => {
                  e.stopPropagation();
                  step(1);
                }}
              >
                ›
              </button>
            </>
          )}
          <button
            type="button"
            className="absolute bottom-3 left-3 z-[2] inline-flex items-center gap-2 rounded-md bg-[rgba(14,26,43,.72)] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[rgba(14,26,43,.85)]"
            onClick={(e) => {
              e.stopPropagation();
              setViewerAt(index);
            }}
          >
            <Expand className="size-4" aria-hidden="true" />
            {fillIn(labels.viewAll, { count })}
          </button>
        </div>
        {lens && box && (
          // The enlarged view sits over the column to the right, like the auctions' own magnifiers.
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 z-30 overflow-hidden rounded-md border border-line bg-surface-sunken shadow-[var(--ds-shadow-overlay)]"
            style={{
              left: "calc(100% + 40px)",
              width: box.offsetWidth,
              height: box.offsetHeight,
              backgroundImage: `url("${photoSize(images[index]!, "full")}")`,
              backgroundRepeat: "no-repeat",
              backgroundSize: `${box.offsetWidth * ZOOM}px ${box.offsetHeight * ZOOM}px`,
              backgroundPosition: `${-lens.x * ZOOM}px ${-lens.y * ZOOM}px`,
            }}
          />
        )}
      </div>

      {count > 1 && (
        <div className="grid grid-cols-5 gap-2">
          {images.map((src, i) => (
            <button
              key={src + i}
              type="button"
              className="ll-thumb transition-transform hover:-translate-y-0.5"
              aria-label={alt(i)}
              aria-current={i === index}
              onMouseEnter={() => setIndex(i)}
              onFocus={() => setIndex(i)}
              onClick={() => setViewerAt(i)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoSize(src, "thumb")}
                alt=""
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            </button>
          ))}
        </div>
      )}

      <PhotoViewer
        images={images}
        title={title}
        labels={labels}
        at={viewerAt}
        onClose={(last) => {
          setViewerAt(null);
          setIndex(last);
        }}
      />
    </>
  );
}

/** Every photo full screen: counter, 1:1 zoom that follows the mouse, arrows, thumbnail strip. */
function PhotoViewer({
  images,
  title,
  labels,
  at,
  onClose,
}: {
  images: string[];
  title: string;
  labels: GalleryLabels;
  at: number | null;
  onClose: (last: number) => void;
}) {
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const [origin, setOrigin] = useState("50% 50%");
  const strip = useRef<HTMLDivElement>(null);
  const touchX = useRef<number | null>(null);
  const count = images.length;

  useEffect(() => {
    if (at !== null) {
      setIndex(at);
      setZoomed(false);
    }
  }, [at]);

  const go = useCallback(
    (by: number) => {
      setZoomed(false);
      setIndex((i) => (i + by + count) % count);
    },
    [count],
  );

  // Keep the current thumbnail in view.
  useEffect(() => {
    strip.current
      ?.querySelector<HTMLElement>(`[data-i="${index}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  }, [index]);

  function follow(event: MouseEvent<HTMLImageElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    setOrigin(`${x}% ${y}%`);
  }

  return (
    <Dialog open={at !== null} onOpenChange={(open) => !open && onClose(index)}>
      <DialogPortal>
        {/* No exit fade: closing never waits on an animation (paused in background tabs). */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(6,12,22,.94)] data-open:animate-in data-open:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") go(-1);
            if (e.key === "ArrowRight") go(1);
          }}
        >
          <DialogTitle className="sr-only">{fillIn(labels.dialogTitle, { title })}</DialogTitle>
          <div className="flex h-14 shrink-0 items-center justify-between px-4">
            <span className="ll-num min-w-16 text-[15px] font-semibold" aria-live="polite">
              {index + 1} / {count}
            </span>
            <button
              type="button"
              className="ll-iconbtn text-white"
              aria-label={zoomed ? labels.zoomOut : labels.zoomIn}
              aria-pressed={zoomed}
              onClick={() => setZoomed((z) => !z)}
            >
              {zoomed ? <ZoomOut className="size-5" /> : <ZoomIn className="size-5" />}
            </button>
            <DialogPrimitive.Close
              className="ll-iconbtn min-w-16 justify-items-end text-white"
              aria-label={labels.close}
            >
              <X className="size-6" />
            </DialogPrimitive.Close>
          </div>

          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-4 md:px-20"
            onTouchStart={(e: TouchEvent) => (touchX.current = e.touches[0]!.clientX)}
            onTouchEnd={(e: TouchEvent) => {
              if (touchX.current === null || zoomed) return;
              const dx = e.changedTouches[0]!.clientX - touchX.current;
              if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
              touchX.current = null;
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={images[index]}
              src={photoSize(images[index]!, "full")}
              alt={fillIn(labels.photoOf, { title, n: index + 1, count })}
              referrerPolicy="no-referrer"
              onClick={() => setZoomed((z) => !z)}
              onMouseMove={zoomed ? follow : undefined}
              className={`h-full w-full select-none object-contain transition-transform duration-150 ${zoomed ? "cursor-zoom-out" : "cursor-zoom-in"}`}
              style={{
                transform: zoomed ? `scale(${VIEWER_ZOOM})` : undefined,
                transformOrigin: origin,
              }}
              draggable={false}
            />
            {count > 1 && (
              <>
                <button
                  type="button"
                  className="absolute left-2 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full text-white hover:bg-white/10 md:left-4"
                  aria-label={labels.prev}
                  onClick={() => go(-1)}
                >
                  <ChevronLeft className="size-8" />
                </button>
                <button
                  type="button"
                  className="absolute right-2 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full text-white hover:bg-white/10 md:right-4"
                  aria-label={labels.next}
                  onClick={() => go(1)}
                >
                  <ChevronRight className="size-8" />
                </button>
              </>
            )}
          </div>

          <div
            ref={strip}
            className="flex shrink-0 justify-start gap-2 overflow-x-auto px-4 py-3 md:justify-center"
          >
            {images.map((src, i) => (
              <button
                key={src + i}
                type="button"
                data-i={i}
                aria-label={fillIn(labels.photoOf, { title, n: i + 1, count })}
                aria-current={i === index}
                onClick={() => {
                  setZoomed(false);
                  setIndex(i);
                }}
                className={`h-16 w-[88px] shrink-0 overflow-hidden rounded-sm border-2 transition-opacity ${i === index ? "border-white opacity-100" : "border-transparent opacity-55 hover:opacity-100"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoSize(src, "thumb")}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}

/** A value with a copy button (lot number, VIN). */
export function CopyValue({
  value,
  label,
  copied,
}: {
  value: string;
  label: string;
  copied: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <span className="ll-copy">
      <span className="ll-mono">{value}</span>
      <button
        className="ll-iconbtn"
        type="button"
        aria-label={done ? copied : label}
        title={done ? copied : label}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        <svg className="ll-icon" viewBox="0 0 24 24" aria-hidden="true">
          {done ? (
            <path d="M20 6 9 17l-5-5" />
          ) : (
            <>
              <rect width="14" height="14" x="8" y="8" rx="2" />
              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
            </>
          )}
        </svg>
      </button>
    </span>
  );
}
