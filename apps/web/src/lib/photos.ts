/** Photo links from the auctions; safe to use in client components. */

const SIZES = {
  thumb: { copart: "_thb.jpg", iaai: [160, 120] },
  card: { copart: "_ful.jpg", iaai: [640, 480] },
  /** The full-screen viewer and the magnifier. */
  full: { copart: "_hrs.jpg", iaai: [1600, 1200] },
} as const;

/**
 * The auction's own copy of a photo at another size: Copart names its sizes `_thb`/`_ful`/`_hrs`,
 * IAAI's resizer takes a width and height. Other links are left alone.
 */
export function photoSize(url: string, size: keyof typeof SIZES): string {
  const want = SIZES[size];
  if (/cs\.copart\.com/.test(url)) return url.replace(/_(hrs|ful|thb)\.jpg$/i, want.copart);
  if (/vis\.iaai\.com\/resizer/.test(url)) {
    const [w, h] = want.iaai;
    return url.replace(/width=\d+/, `width=${w}`).replace(/height=\d+/, `height=${h}`);
  }
  return url;
}
