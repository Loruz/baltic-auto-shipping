/**
 * BidManager deep links (plan §4.4 "Deep links"). No imports, so client components can use it.
 *   sign in:  https://bidmanager.io/app/login/{code}
 *   a lot:    https://bidmanager.io/app/lot/{provider}/USA/{lotNumber}
 */

/** BidManager's upper-case provider names for our catalogue sources. */
export const BIDMANAGER_PROVIDER = { copart: "COPART", iaai: "IAAI" } as const;

export function signInLink(template: string, code: string): string {
  return template.replaceAll("{code}", encodeURIComponent(code));
}

export function lotLink(
  template: string,
  source: keyof typeof BIDMANAGER_PROVIDER,
  lotNumber: string,
): string {
  return template
    .replaceAll("{provider}", BIDMANAGER_PROVIDER[source])
    .replaceAll("{lotNumber}", encodeURIComponent(lotNumber));
}
