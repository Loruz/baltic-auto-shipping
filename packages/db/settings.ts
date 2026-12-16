/**
 * Typed reads of `site_settings` (plan §5 "Settings keys"). Every key has its development default
 * here (plan §10), so a missing or malformed row never breaks a page: the default applies.
 */
import { inArray } from "drizzle-orm";
import type { Db, Tx } from "./client.ts";
import { siteSettings } from "./schema.ts";

export const SETTING_DEFAULTS = {
  /** Deposit as a percentage of the limit it buys (C2). */
  "deposit.percent": 10,
  /** Added on top of the ECB USD→EUR rate when pricing a deposit in euros (C3). */
  "deposit.fx_margin_percent": 2,
  /** Custom limits, in whole US dollars. */
  "deposit.custom_min_usd": 2000,
  "deposit.custom_max_usd": 100000,
  "deposit.custom_step_usd": 500,
  /** Cars at once for a customer whose limit is below every preset; null = no cap. */
  "limits.default_active_lots_count": null as number | null,
  /** The bidding terms version customers must accept before a deposit (plan §4.2 step 5). */
  "terms.current_version": "draft",
  /**
   * While true, won cars that aren't settled reduce the limit sent to BidManager. Turn it off only
   * if BidManager confirms its own "active lots" count includes won but unpaid cars (plan §10 E2).
   */
  "limits.subtract_unsettled_wins": true,
  /** BidManager auction account IDs every new customer gets; empty = every US account (C12). */
  "bidmanager.account_ids": [] as string[],
  /** Deep links (plan §4.4): `{code}`, and `{provider}` + `{lotNumber}`. */
  "bidmanager.deeplink_signin_template": "https://bidmanager.io/app/login/{code}",
  "bidmanager.deeplink_lot_template": "https://bidmanager.io/app/lot/{provider}/USA/{lotNumber}",
  /** Support contact shown where customers are told to contact support (plan §4.6). */
  "contact.email": "[Support email]",
  "contact.phone": "[Broker phone]",
} as const;

export type SettingKey = keyof typeof SETTING_DEFAULTS;
type Widen<T> = T extends number
  ? number
  : T extends string
    ? string
    : T extends boolean
      ? boolean
      : T;
export type SettingValue<K extends SettingKey> = Widen<(typeof SETTING_DEFAULTS)[K]>;
export type Settings<K extends SettingKey> = { [P in K]: SettingValue<P> };

/** Number keys that may also be set to null ("no cap"). */
const NULLABLE_NUMBERS: ReadonlySet<SettingKey> = new Set(["limits.default_active_lots_count"]);

/** A stored value counts only if it has the default's type. */
function accepts(key: SettingKey, value: unknown): boolean {
  if (value === null) return NULLABLE_NUMBERS.has(key);
  const fallback = SETTING_DEFAULTS[key];
  if (Array.isArray(fallback)) {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
  }
  return typeof value === (NULLABLE_NUMBERS.has(key) ? "number" : typeof fallback);
}

/** Reads the given keys in one query; each falls back to its default. */
export async function readSettings<K extends SettingKey>(
  db: Db | Tx,
  keys: readonly K[],
): Promise<Settings<K>> {
  const rows = await db
    .select()
    .from(siteSettings)
    .where(inArray(siteSettings.key, [...keys]));
  const result = {} as Record<SettingKey, unknown>;
  for (const key of keys) {
    const row = rows.find((candidate) => candidate.key === key);
    result[key] = row && accepts(key, row.value) ? row.value : SETTING_DEFAULTS[key];
  }
  return result as Settings<K>;
}
