/**
 * Car auction platform — PostgreSQL schema (Drizzle ORM), plan v3 (2026-12-11).
 *
 * Scope follows the decision log in docs/IMPLEMENTATION-PLAN.md:
 *  - C1: customers bid live themselves in BidManager; no bids are placed on our site.
 *  - C2/C3: a deposit is 10% of a bidding limit the customer picks. Limits are USD; the deposit is
 *    charged in EUR at the ECB rate plus a margin, fixed on the deposit.
 *  - C6: won cars (from BidManager invoices) hold the limit until the broker marks them settled.
 *  - C7: refunds, limit decreases and chargebacks go through support.
 *  - C8: invoice details live on the customer profile and lock after the first invoice.
 *  - Own copy of every lot (active + sold) synced from the data provider (apibara).
 *
 * Conventions
 *  - Money: integer cents in bigint columns. Column name says the currency
 *    (`_usd_cents`, `_eur_cents`). Never floats. Exchange rates are numeric.
 *  - Timestamps: timestamptz, stored in UTC.
 *  - Auth tables follow Better Auth's Drizzle schema (core + admin + twoFactor
 *    plugins). Configure the admin plugin with `defaultRole: "customer"` and
 *    `adminRoles: ["admin"]`. Keep `user_role_chk` and the `customer` default.
 *  - Domain tables use bigint identity PKs; auth tables use text PKs (Better Auth).
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const id = () => bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity();
const cents = (name: string) => bigint(name, { mode: "number" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const createdAt = () => ts("created_at").notNull().defaultNow();
const updatedAt = () => ts("updated_at").notNull().defaultNow();

/* ───────────────────────────── Enums ───────────────────────────── */

export const auctionSource = pgEnum("auction_source", ["copart", "iaai"]);
export const lotStatus = pgEnum("lot_status", [
  "upcoming",
  "live",
  "sold",
  "on_approval",
  "not_sold",
  "removed",
  "unknown", // provider value not mapped yet — raw value kept in lot_raw, sync alerts
]);
/** Document legend: can the car be exported / registered in the EU. */
export const exportStatus = pgEnum("export_status", [
  "green", // export OK + EU registration possible
  "red", // export OK, registration impossible
  "black", // no export
  "double_red", // extra title processing ($200–800)
  "unknown",
]);
export const odometerBrand = pgEnum("odometer_brand", [
  "actual",
  "exempt",
  "not_actual",
  "exceeds_mechanical",
  "unknown",
]);
export const vehicleType = pgEnum("vehicle_type", ["car", "motorcycle", "truck", "atv", "other"]);
export const saleOutcome = pgEnum("sale_outcome", [
  "sold",
  "on_approval",
  "not_sold",
  "cancelled",
  "unknown",
]);
export const syncStatus = pgEnum("sync_status", ["running", "succeeded", "failed"]);

export const customerType = pgEnum("customer_type", ["individual", "company"]);
export const kycProvider = pgEnum("kyc_provider", ["ondato", "veriff", "fake"]); // fake: local stand-in, never in production
export const kycStatus = pgEnum("kyc_status", [
  "created",
  "pending",
  "approved",
  "declined",
  "resubmission_requested",
  "expired",
  "abandoned",
]);

export const paymentMethod = pgEnum("payment_method", [
  "card",
  "bank_transfer",
  "manual", // recorded by staff: money received outside Stripe (plan §4.3)
]);
export const depositStatus = pgEnum("deposit_status", [
  "pending", // checkout started / bank transfer awaited
  "succeeded", // money confirmed → limit granted
  "failed",
  "canceled",
  "closed", // nothing left: fully refunded / forfeited / applied
]);
export const depositTxKind = pgEnum("deposit_tx_kind", [
  "payment",
  "refund",
  "forfeit", // kept to cover an auction penalty (admin panel only — no Stripe event)
  "apply_to_purchase", // credited toward a car price (admin panel only)
]);
export const txOrigin = pgEnum("tx_origin", [
  "platform",
  "stripe_dashboard",
  "manual", // staff recorded money moved outside Stripe
  "system",
]);
export const limitEntryKind = pgEnum("limit_entry_kind", [
  // Effect on limit_accounts.granted (plan §4.3 "Ledger"):
  "grant", // +granted (deposit succeeded)
  "revoke", // −granted (refund / forfeit / apply; capped at current granted)
  "adjust_up", // +granted (staff correction, reason required)
  "adjust_down", // −granted (staff correction, reason required; capped at current granted)
]);

export const wonCarStatus = pgEnum("won_car_status", [
  "unsettled", // won; its bid holds the limit until the broker marks it settled (C6)
  "settled", // car, fees, shipping and customs all paid
  "closed_forfeit", // the customer walked away; closed with a forfeit (plan §4.6)
  "cancelled", // the auction cancelled the invoice
]);

export const actorType = pgEnum("actor_type", [
  "customer",
  "support", // broker staff (plan §5); v2.5 called them operators
  "admin",
  "system",
  "stripe",
]);

export const notificationChannel = pgEnum("notification_channel", ["email"]);
export const notificationStatus = pgEnum("notification_status", [
  "queued",
  "sending",
  "sent",
  "failed",
]);

export const rateCardStatus = pgEnum("rate_card_status", ["draft", "active", "archived"]);
export const portKind = pgEnum("port_kind", ["us_export", "eu_import"]);
export const shippingMethod = pgEnum("shipping_method", ["container", "roro"]);

/* ─────────────────── Auth (Better Auth: core + admin + 2FA) ─────────────────── */

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // admin plugin
    role: text("role").notNull().default("customer"),
    banned: boolean("banned").default(false),
    banReason: text("ban_reason"),
    banExpires: ts("ban_expires"),
    // twoFactor plugin
    twoFactorEnabled: boolean("two_factor_enabled").default(false),
  },
  (t) => [check("user_role_chk", sql`${t.role} in ('customer','support','admin')`)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    impersonatedBy: text("impersonated_by"),
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: text("id").primaryKey(),
    secret: text("secret").notNull(),
    backupCodes: text("backup_codes").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // Better Auth 1.7 twoFactor plugin: enrolment confirmation and brute-force lockout.
    verified: boolean("verified").default(true),
    failedVerificationCount: integer("failed_verification_count").default(0),
    lockedUntil: ts("locked_until"),
  },
  (t) => [index("two_factor_secret_idx").on(t.secret), index("two_factor_user_idx").on(t.userId)],
);

/* ───────────────────────────── Customers ───────────────────────────── */

/**
 * One row per customer (0001_user_bootstrap). Invoice details (C8, plan §4.2 step 4), the accepted
 * bidding terms (step 5), suspension (§4.6) and per-customer deposit overrides (C2, dealers).
 */
export const customerProfiles = pgTable(
  "customer_profiles",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    type: customerType("type").notNull().default("individual"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    companyName: text("company_name"),
    companyCode: text("company_code"),
    contactPerson: text("contact_person"),
    vatNumber: text("vat_number"),
    vatVerifiedAt: ts("vat_verified_at"), // VIES
    /** Street and house number (a company's registered address). */
    street: text("street"),
    city: text("city"),
    postcode: text("postcode"),
    country: char("country", { length: 2 }),
    phone: text("phone"),
    phoneVerifiedAt: ts("phone_verified_at"),
    /** Staff set it when the first invoice is issued; after that only staff edit the details. */
    invoiceDetailsLockedAt: ts("invoice_details_locked_at"),
    /** The bidding terms version the customer accepted last (site_settings terms.current_version). */
    termsVersion: text("terms_version"),
    termsAcceptedAt: ts("terms_accepted_at"),
    locale: text("locale").notNull().default("lt"),
    stripeCustomerId: text("stripe_customer_id").unique(), // needed for bank-transfer virtual IBAN
    /** Set by webhook when the latest KYC check is approved; cleared on decline/expiry. */
    kycApprovedAt: ts("kyc_approved_at"),
    /** Support switches the customer off in BidManager (overdue car, chargeback). */
    suspendedAt: ts("suspended_at"),
    suspendedReason: text("suspended_reason"),
    /** Dealer terms set by staff; null = the site setting applies. */
    depositPercentOverride: numeric("deposit_percent_override", { precision: 5, scale: 2 }),
    maxLimitUsdCentsOverride: cents("max_limit_usd_cents_override"),
    brokerNotes: text("broker_notes"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      "customer_overrides_chk",
      sql`(${t.depositPercentOverride} is null or (${t.depositPercentOverride} > 0 and ${t.depositPercentOverride} <= 100))
        and (${t.maxLimitUsdCentsOverride} is null or ${t.maxLimitUsdCentsOverride} > 0)`,
    ),
  ],
);

/** One row per verification session at Ondato/Veriff. Documents stay at the provider. */
export const kycChecks = pgTable(
  "kyc_checks",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: kycProvider("provider").notNull(),
    providerSessionId: text("provider_session_id").notNull(),
    status: kycStatus("status").notNull().default("created"),
    decisionReason: text("decision_reason"),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("kyc_provider_session_uq").on(t.provider, t.providerSessionId),
    index("kyc_user_idx").on(t.userId),
  ],
);

/* ───────────────────────────── Catalogue ───────────────────────────── */

export const yards = pgTable(
  "yards",
  {
    id: id(),
    source: auctionSource("source").notNull(),
    externalCode: text("external_code").notNull(), // vendor/auction yard id
    name: text("name").notNull(),
    city: text("city"),
    state: char("state", { length: 2 }),
    zip: text("zip"),
    country: char("country", { length: 2 }).notNull().default("US"),
    timezone: text("timezone"), // IANA, e.g. America/Chicago
    lat: numeric("lat", { precision: 9, scale: 6 }),
    lon: numeric("lon", { precision: 9, scale: 6 }),
  },
  (t) => [uniqueIndex("yards_source_code_uq").on(t.source, t.externalCode)],
);

/** A physical car (by VIN). One vehicle can appear in many lots / relists / both auctions. */
export const vehicles = pgTable(
  "vehicles",
  {
    id: id(),
    vin: text("vin"), // nullable: some lots have no/partial VIN
    year: integer("year"),
    make: text("make"),
    model: text("model"),
    trim: text("trim"),
    bodyStyle: text("body_style"),
    vehicleType: vehicleType("vehicle_type").notNull().default("car"),
    engine: text("engine"),
    cylinders: integer("cylinders"), // null for EVs — don't show inapplicable fields
    fuel: text("fuel"),
    drive: text("drive"),
    transmission: text("transmission"),
    color: text("color"),
    /** NHTSA vPIC decode result + dataset version; never overwrites auction data blindly. */
    vinDecode: jsonb("vin_decode"),
    vinDecodedAt: ts("vin_decoded_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("vehicles_vin_uq")
      .on(t.vin)
      .where(sql`${t.vin} is not null`),
    index("vehicles_make_model_idx").on(t.make, t.model, t.year),
    // Catalogue search (M4): make and model words typed into the header search. pg_trgm is
    // created by migrate.ts before the migrations run.
    index("vehicles_make_trgm_idx").using("gin", t.make.op("gin_trgm_ops")),
    index("vehicles_model_trgm_idx").using("gin", t.model.op("gin_trgm_ops")),
  ],
);

/**
 * Current state of one auction listing. Relist with the same lot number = same row,
 * new `lot_sales` row. Vendor data only — platform data never lives here.
 */
export const lots = pgTable(
  "lots",
  {
    id: id(),
    source: auctionSource("source").notNull(),
    externalLotId: text("external_lot_id").notNull(),
    vehicleId: bigint("vehicle_id", { mode: "number" })
      .notNull()
      .references(() => vehicles.id),
    yardId: bigint("yard_id", { mode: "number" }).references(() => yards.id),
    status: lotStatus("status").notNull().default("upcoming"),
    saleAt: ts("sale_at"), // UTC; show in yard tz + Europe/Vilnius
    // condition
    odometer: integer("odometer"),
    odometerUnit: text("odometer_unit").notNull().default("mi"),
    odometerBrand: odometerBrand("odometer_brand").notNull().default("unknown"),
    primaryDamage: text("primary_damage"),
    secondaryDamage: text("secondary_damage"),
    hasKeys: boolean("has_keys"),
    runCondition: text("run_condition"), // run_and_drive / starts / stationary (raw vendor value kept in lot_raw)
    // title / documents
    titleType: text("title_type"),
    titleState: char("title_state", { length: 2 }),
    saleDocument: text("sale_document"),
    exportStatus: exportStatus("export_status").notNull().default("unknown"),
    sellerType: text("seller_type"), // insurance / dealer / rental …
    sellerName: text("seller_name"),
    // auction prices (USD, vendor-reported, possibly stale)
    currentBidUsdCents: cents("current_bid_usd_cents"),
    buyNowUsdCents: cents("buy_now_usd_cents"),
    estRetailUsdCents: cents("est_retail_usd_cents"),
    onApproval: boolean("on_approval"), // seller must approve / minimum bid
    images: jsonb("images")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    hasVideo360: boolean("has_video_360").notNull().default(false),
    // No stored landed price (decision A2): it is computed on the lot page / calculator.
    // admin-owned columns (sync never writes these)
    /** Staff correction of the document legend; when set it wins over export_status. */
    exportStatusOverride: exportStatus("export_status_override"),
    // freshness / admin
    sourceUpdatedAt: ts("source_updated_at"), // vendor's own timestamp
    syncedAt: ts("synced_at").notNull().defaultNow(), // when we last wrote it
    hiddenAt: ts("hidden_at"), // admin hide
    reviewedAt: ts("reviewed_at"), // "reviewed lot" badge
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("lots_source_external_uq").on(t.source, t.externalLotId),
    index("lots_vehicle_idx").on(t.vehicleId),
    index("lots_status_sale_idx").on(t.status, t.saleAt),
    index("lots_synced_idx").on(t.syncedAt),
    // Open catalogue by sale time (the default sort of /search).
    index("lots_open_sale_idx")
      .on(t.saleAt, t.id)
      .where(sql`${t.hiddenAt} is null and ${t.status} in ('upcoming', 'live')`),
  ],
);

/** Original vendor payload, kept apart so `lots` stays narrow. Retention per licence. */
export const lotRaw = pgTable("lot_raw", {
  lotId: bigint("lot_id", { mode: "number" })
    .primaryKey()
    .references(() => lots.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // 'apibara'
  payload: jsonb("payload").notNull(),
  receivedAt: ts("received_at").notNull().defaultNow(),
});

/** One row per sale event of a lot — this is the sold-price archive. */
export const lotSales = pgTable(
  "lot_sales",
  {
    id: id(),
    lotId: bigint("lot_id", { mode: "number" })
      .notNull()
      .references(() => lots.id),
    saleAt: ts("sale_at").notNull(),
    outcome: saleOutcome("outcome").notNull(),
    finalBidUsdCents: cents("final_bid_usd_cents"),
    odometerAtSale: integer("odometer_at_sale"),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("lot_sales_lot_sale_uq").on(t.lotId, t.saleAt),
    index("lot_sales_sale_at_idx").on(t.saleAt),
  ],
);

/** Feed cursors + run history → freshness alerts ("no successful sync for 30 min"). */
export const syncRuns = pgTable(
  "sync_runs",
  {
    id: id(),
    provider: text("provider").notNull(), // 'apibara'
    feed: text("feed").notNull(), // 'changes' | 'snapshot' | 'sold' | 'history_backfill'
    status: syncStatus("status").notNull().default("running"),
    cursorFrom: text("cursor_from"),
    cursorTo: text("cursor_to"),
    lotsUpserted: integer("lots_upserted").notNull().default(0),
    lotsRemoved: integer("lots_removed").notNull().default(0),
    requestsUsed: integer("requests_used").notNull().default(0), // apibara quota tracking
    error: text("error"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("sync_runs_feed_started_idx").on(t.provider, t.feed, t.startedAt)],
);

/* ───────────────────────────── Plans & deposits ───────────────────────────── */

/**
 * Preset bidding limits (plan §4.3). A deposit stores its own numbers, so editing a preset never
 * changes past deposits. The active-lots count of the largest preset at or below a customer's
 * limit applies to them.
 */
export const plans = pgTable(
  "plans",
  {
    id: id(),
    code: text("code").notNull().unique(), // starter / standard / pro
    name: text("name").notNull(),
    limitUsdCents: cents("limit_usd_cents").notNull(),
    isPublic: boolean("is_public").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("plans_amounts_chk", sql`${t.limitUsdCents} > 0`)],
);

/**
 * A deposit payment: the first one or a top-up (plan §4.3). It keeps the price it was charged at,
 * so a refund returns exactly the EUR share that was paid (C3).
 */
export const deposits = pgTable(
  "deposits",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** The preset the customer picked; null for a custom amount or a manual payment. */
    planId: bigint("plan_id", { mode: "number" }).references(() => plans.id),
    /** Bidding limit this deposit adds (USD). */
    grantsLimitUsdCents: cents("grants_limit_usd_cents").notNull(),
    /** The deposit in USD: the limit it adds × the deposit percentage. */
    depositUsdCents: cents("deposit_usd_cents").notNull(),
    /** ECB USD→EUR reference rate used, and the broker's margin on top of it (percent). */
    ecbRate: numeric("ecb_rate", { precision: 14, scale: 6 }),
    fxMarginPercent: numeric("fx_margin_percent", { precision: 5, scale: 2 }),
    /** ecb_rate × (1 + margin / 100), rounded to 6 decimals; amount = deposit_usd × applied_rate. */
    appliedRate: numeric("applied_rate", { precision: 14, scale: 6 }),
    /** Charged amount (EUR). */
    amountEurCents: cents("amount_eur_cents").notNull(),
    status: depositStatus("status").notNull().default("pending"),
    paymentMethod: paymentMethod("payment_method"),
    stripeCheckoutSessionId: text("stripe_checkout_session_id").unique(),
    stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
    /** Manual payments: the bank reference or receipt staff entered. */
    manualReference: text("manual_reference"),
    /** Manual payments: the admin form key, so a double click records one payment. */
    idempotencyKey: text("idempotency_key").unique(),
    recordedBy: text("recorded_by").references(() => user.id),
    succeededAt: ts("succeeded_at"),
    closedAt: ts("closed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("deposits_user_idx").on(t.userId),
    check(
      "deposits_amount_chk",
      sql`${t.amountEurCents} > 0 and ${t.grantsLimitUsdCents} > 0 and ${t.depositUsdCents} > 0`,
    ),
    // Stripe deposits carry the rate they were priced at; staff record a manual payment in EUR.
    check(
      "deposits_rate_chk",
      sql`${t.paymentMethod} is not distinct from 'manual' or (${t.ecbRate} is not null and ${t.appliedRate} is not null and ${t.fxMarginPercent} is not null)`,
    ),
  ],
);

/**
 * Refund reservations (plan §4.6). A reservation lowers the customer's limit at once; the money is
 * sent only after BidManager confirms the lower limit (`pushed_version >= bidding_version`).
 * Retries keep the original amount and key. Pending = neither completed nor cancelled.
 */
export const depositRefundRequests = pgTable(
  "deposit_refund_requests",
  {
    idempotencyKey: text("idempotency_key").primaryKey(),
    depositId: bigint("deposit_id", { mode: "number" })
      .notNull()
      .references(() => deposits.id),
    amountEurCents: cents("amount_eur_cents").notNull(),
    /** The customer's BidManager `wanted_version` that already includes this reservation. */
    biddingVersion: integer("bidding_version").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    /** Set before the provider is called: from then on the reservation can't be cancelled. */
    sentAt: ts("sent_at"),
    completedAt: ts("completed_at"),
    /** Staff cancelled it before the money was sent; the limit comes back. */
    cancelledAt: ts("cancelled_at"),
    cancelledBy: text("cancelled_by").references(() => user.id),
  },
  (t) => [
    index("deposit_refund_requests_pending_idx")
      .on(t.depositId)
      .where(sql`${t.completedAt} is null and ${t.cancelledAt} is null`),
    check("deposit_refund_requests_amount_chk", sql`${t.amountEurCents} > 0`),
    check(
      "deposit_refund_requests_state_chk",
      sql`not (${t.completedAt} is not null and ${t.cancelledAt} is not null)
        and not (${t.sentAt} is not null and ${t.cancelledAt} is not null)`,
    ),
  ],
);

/**
 * Every money movement on a deposit, from either side of the Stripe sync.
 * Remaining deposit = payment − refund − forfeit − apply_to_purchase.
 * Dedupe: Stripe-originated rows by (stripe_object_id, kind); staff rows (manual payment or
 * refund, forfeit, apply_to_purchase) by idempotency_key.
 */
export const depositTransactions = pgTable(
  "deposit_transactions",
  {
    id: id(),
    depositId: bigint("deposit_id", { mode: "number" })
      .notNull()
      .references(() => deposits.id),
    kind: depositTxKind("kind").notNull(),
    origin: txOrigin("origin").notNull(),
    amountEurCents: cents("amount_eur_cents").notNull(), // always positive; kind gives direction
    stripeObjectId: text("stripe_object_id"), // re_… / pi_…
    idempotencyKey: text("idempotency_key").unique(), // admin actions (double-click safe)
    reason: text("reason"),
    createdBy: text("created_by").references(() => user.id), // null for webhooks
    createdAt: createdAt(),
  },
  (t) => [
    index("deposit_tx_deposit_idx").on(t.depositId),
    uniqueIndex("deposit_tx_stripe_kind_uq")
      .on(t.stripeObjectId, t.kind)
      .where(sql`${t.stripeObjectId} is not null`),
    check("deposit_tx_amount_chk", sql`${t.amountEurCents} > 0`),
    check(
      "deposit_tx_dedupe_chk",
      sql`${t.stripeObjectId} is not null or ${t.idempotencyKey} is not null`,
    ),
  ],
);

/** Stripe webhook inbox: dedupe by event id, process async in the worker. */
export const stripeEvents = pgTable(
  "stripe_events",
  {
    id: text("id").primaryKey(), // evt_…
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: ts("received_at").notNull().defaultNow(),
    lastAttemptAt: ts("last_attempt_at"),
    processedAt: ts("processed_at"),
    error: text("error"),
  },
  (t) => [
    index("stripe_events_unprocessed_idx")
      .on(t.lastAttemptAt.asc().nullsFirst(), t.receivedAt, t.id)
      .where(sql`${t.processedAt} is null`),
  ],
);

/**
 * The bidding limit (USD, plan §4.3 "Ledger"). Created with zero in the same transaction as the
 * user row (0001_user_bootstrap). `granted` is a cache of limit_entries, updated in the same
 * transaction. The available limit (granted − pending refunds − unsettled won cars) is computed.
 */
export const limitAccounts = pgTable(
  "limit_accounts",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id),
    grantedUsdCents: cents("granted_usd_cents").notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [check("limit_accounts_nonneg_chk", sql`${t.grantedUsdCents} >= 0`)],
);

export const limitEntries = pgTable(
  "limit_entries",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => limitAccounts.userId),
    kind: limitEntryKind("kind").notNull(),
    amountUsdCents: cents("amount_usd_cents").notNull(), // positive; kind gives direction
    depositId: bigint("deposit_id", { mode: "number" }).references(() => deposits.id),
    actorType: actorType("actor_type").notNull(),
    actorId: text("actor_id"),
    reason: text("reason"),
    idempotencyKey: text("idempotency_key").unique(),
    createdAt: createdAt(),
  },
  (t) => [
    index("limit_entries_user_idx").on(t.userId, t.createdAt),
    check("limit_entries_amount_chk", sql`${t.amountUsdCents} > 0`),
  ],
);

/* ───────────────────────────── Pricing (calculator) ───────────────────────────── */
/* Table shapes are provisional — finalise against the broker's rate spreadsheets. */

/**
 * A versioned set of rates. A new draft is a copy of the active card; drafts are
 * editable; publish (one transaction) archives the old active card and activates
 * the draft. Published/archived cards are never edited.
 */
export const rateCards = pgTable(
  "rate_cards",
  {
    id: id(),
    name: text("name").notNull(),
    status: rateCardStatus("status").notNull().default("draft"),
    notes: text("notes"),
    publishedAt: ts("published_at"),
    publishedBy: text("published_by").references(() => user.id),
    createdBy: text("created_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("rate_cards_one_active_uq")
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
  ],
);

export const ports = pgTable("ports", {
  id: id(),
  code: text("code").notNull().unique(), // e.g. US-NJ, US-SAV, LT-KLJ
  name: text("name").notNull(),
  country: char("country", { length: 2 }).notNull(),
  kind: portKind("kind").notNull(),
  isActive: boolean("is_active").notNull().default(true),
});

/** Copart / IAAI fee schedules as price bands (buyer fee, virtual bid fee, gate, env…). */
export const auctionFeeBands = pgTable(
  "auction_fee_bands",
  {
    id: id(),
    rateCardId: bigint("rate_card_id", { mode: "number" })
      .notNull()
      .references(() => rateCards.id, { onDelete: "cascade" }),
    source: auctionSource("source").notNull(),
    feeCode: text("fee_code").notNull(),
    priceFromCents: cents("price_from_cents").notNull(),
    priceToCents: cents("price_to_cents"), // null = and above
    flatUsdCents: cents("flat_usd_cents"),
    percent: numeric("percent", { precision: 6, scale: 3 }), // 5.000 means 5 % — divide by 100
  },
  (t) => [
    index("fee_bands_lookup_idx").on(t.rateCardId, t.source, t.feeCode, t.priceFromCents),
    check("fee_bands_value_chk", sql`${t.flatUsdCents} is not null or ${t.percent} is not null`),
  ],
);

/** Yard (or state fallback) → US export port. */
export const towingRates = pgTable(
  "towing_rates",
  {
    id: id(),
    rateCardId: bigint("rate_card_id", { mode: "number" })
      .notNull()
      .references(() => rateCards.id, { onDelete: "cascade" }),
    yardId: bigint("yard_id", { mode: "number" }).references(() => yards.id),
    state: char("state", { length: 2 }),
    portId: bigint("port_id", { mode: "number" })
      .notNull()
      .references(() => ports.id),
    vehicleType: vehicleType("vehicle_type").notNull().default("car"),
    priceUsdCents: cents("price_usd_cents").notNull(),
  },
  (t) => [
    index("towing_lookup_idx").on(t.rateCardId, t.yardId, t.state),
    check("towing_target_chk", sql`${t.yardId} is not null or ${t.state} is not null`),
  ],
);

/** US port → EU port (Klaipėda first). */
export const oceanRates = pgTable(
  "ocean_rates",
  {
    id: id(),
    rateCardId: bigint("rate_card_id", { mode: "number" })
      .notNull()
      .references(() => rateCards.id, { onDelete: "cascade" }),
    fromPortId: bigint("from_port_id", { mode: "number" })
      .notNull()
      .references(() => ports.id),
    toPortId: bigint("to_port_id", { mode: "number" })
      .notNull()
      .references(() => ports.id),
    vehicleType: vehicleType("vehicle_type").notNull().default("car"),
    method: shippingMethod("method").notNull().default("container"),
    priceUsdCents: cents("price_usd_cents").notNull(),
    transitDaysMin: integer("transit_days_min"),
    transitDaysMax: integer("transit_days_max"),
  },
  (t) => [
    uniqueIndex("ocean_rates_uq").on(
      t.rateCardId,
      t.fromPortId,
      t.toPortId,
      t.vehicleType,
      t.method,
    ),
  ],
);

/** Flat/percent fees: broker fee, customs agent, unloading, EV surcharge, doc courier… */
export const fixedFees = pgTable(
  "fixed_fees",
  {
    id: id(),
    rateCardId: bigint("rate_card_id", { mode: "number" })
      .notNull()
      .references(() => rateCards.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    label: text("label").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    amountCents: cents("amount_cents"),
    percent: numeric("percent", { precision: 6, scale: 3 }), // 21.000 means 21 % — divide by 100
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }), // e.g. 21.00 for broker fee + VAT
    vehicleType: vehicleType("vehicle_type"), // null = all
    isOptional: boolean("is_optional").notNull().default(false), // shown as "possible extra"
    /** Included in the import-VAT base (confirm each fee with the customs agent). */
    inVatBase: boolean("in_vat_base").notNull().default(false),
  },
  (t) => [uniqueIndex("fixed_fees_uq").on(t.rateCardId, t.code, t.vehicleType)],
);

/** Duty / import VAT. Bases documented in `basis`; confirm with the customs agent. */
export const taxRates = pgTable(
  "tax_rates",
  {
    id: id(),
    rateCardId: bigint("rate_card_id", { mode: "number" })
      .notNull()
      .references(() => rateCards.id, { onDelete: "cascade" }),
    code: text("code").notNull(), // customs_duty | import_vat
    ratePercent: numeric("rate_percent", { precision: 6, scale: 3 }).notNull(), // 21.000 = 21 %
    basis: text("basis").notNull(), // e.g. 'CIF' | 'CIF + duty'
    notes: text("notes"),
  },
  (t) => [uniqueIndex("tax_rates_uq").on(t.rateCardId, t.code)],
);

export const fxRates = pgTable(
  "fx_rates",
  {
    rateDate: date("rate_date").notNull(),
    base: char("base", { length: 3 }).notNull(),
    quote: char("quote", { length: 3 }).notNull(),
    rate: numeric("rate", { precision: 14, scale: 6 }).notNull(),
    source: text("source").notNull(), // 'ECB' | 'LB'
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.rateDate, t.base, t.quote] })],
);

/* ───────────────────────────── BidManager (plan §4.4, §4.5) ───────────────────────────── */

/**
 * One row per customer who has bought a limit: what BidManager should have, and what it last
 * confirmed. Any change that can alter the customer's BidManager state bumps `wanted_version`
 * (`requestBiddingSync`); the `bidmanager.push` job computes the state from the database, sends it
 * and records the version it confirmed (C4).
 */
export const bidmanagerCustomers = pgTable(
  "bidmanager_customers",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id),
    /** BidManager's customer `_id`; null until the first push creates the customer. */
    externalId: text("external_id").unique(),
    /** BidManager's login `code` (C9): shown only inside the customer's account, never emailed. */
    code: text("code"),
    /**
     * Set before `POST /customers` and cleared once the ID is saved. BidManager has no unique field
     * we could search by, so a mark left behind means a customer may exist there that we don't
     * know: the push stops and staff link it or retry by hand (docs/phase-0/bidmanager-api.md, 2).
     */
    createStartedAt: ts("create_started_at"),
    /** When the broker's auction accounts were assigned (or found in place, for a linked account). */
    accountsAssignedAt: ts("accounts_assigned_at"),
    wantedVersion: integer("wanted_version").notNull().default(1),
    pushedVersion: integer("pushed_version").notNull().default(0),
    pushedAt: ts("pushed_at"),
    /** What BidManager confirmed last: the on/off switch and the limits sent. */
    pushedActive: boolean("pushed_active"),
    pushedLimits: jsonb("pushed_limits"),
    lastError: text("last_error"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("bidmanager_customers_behind_idx")
      .on(t.nextAttemptAt)
      .where(sql`${t.pushedVersion} < ${t.wantedVersion}`),
    check("bidmanager_customers_version_chk", sql`${t.pushedVersion} <= ${t.wantedVersion}`),
  ],
);

export const accessRequestStatus = pgEnum("access_request_status", [
  "new",
  "in_progress",
  "granted",
  "declined",
]);

/**
 * "Request access to other auctions" (plan §4.6, C10): the customer asks, support agrees terms
 * outside the platform, then grants a BidManager auction account or declines.
 */
export const accessRequests = pgTable(
  "access_requests",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** What the customer asked for, in their words: "Copart Canada", "Manheim"… */
    auction: text("auction").notNull(),
    note: text("note"),
    status: accessRequestStatus("status").notNull().default("new"),
    /**
     * The BidManager auction account support assigned when granting. On a request still open, a
     * grant of this account was sent and its answer lost: it may be assigned (see access.ts).
     */
    grantedAccountId: text("granted_account_id"),
    staffNotes: text("staff_notes"),
    handledBy: text("handled_by").references(() => user.id),
    handledAt: ts("handled_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("access_requests_open_idx")
      .on(t.createdAt)
      .where(sql`${t.status} in ('new', 'in_progress')`),
    index("access_requests_user_idx").on(t.userId),
  ],
);

/** A customer's bid as BidManager reports it (`GET /bids/customer/{id}`), linked to our lot. */
export const auctionBids = pgTable(
  "auction_bids",
  {
    id: id(),
    externalId: text("external_id").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    /** BidManager's provider name: COPART, IAAI, or another auction (C10). */
    provider: text("provider").notNull(),
    providerRegion: text("provider_region"),
    lotNumber: text("lot_number").notNull(),
    /** Our catalogue lot, when we have it. */
    lotId: bigint("lot_id", { mode: "number" }).references(() => lots.id),
    amountUsdCents: cents("amount_usd_cents").notNull(),
    bidType: text("bid_type"), // PREBID, BID
    auctionPhase: text("auction_phase"), // VIRTUAL, LIVE
    app: text("app"), // MOBILE, WEB
    auctionAccount: text("auction_account"),
    capturedAt: ts("captured_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("auction_bids_user_idx").on(t.userId, t.capturedAt),
    index("auction_bids_lot_idx").on(t.provider, t.lotNumber),
  ],
);

/**
 * A car a customer won: an auction invoice made out to them in BidManager (C5). Its bid holds the
 * limit while `unsettled` (C6). Phase 2 links shipments here.
 */
export const wonCars = pgTable(
  "won_cars",
  {
    id: id(),
    invoiceExternalId: text("invoice_external_id").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    provider: text("provider").notNull(),
    providerRegion: text("provider_region"),
    lotNumber: text("lot_number").notNull(),
    lotId: bigint("lot_id", { mode: "number" }).references(() => lots.id),
    vin: text("vin"),
    /** "2019 GMC Terrain SLT", from the invoice's lot data. */
    title: text("title"),
    imageUrl: text("image_url"),
    bidUsdCents: cents("bid_usd_cents").notNull(),
    invoiceTotalUsdCents: cents("invoice_total_usd_cents"),
    dueUsdCents: cents("due_usd_cents"),
    /** The auction invoice's due date: the payment deadline (plan §4.5). */
    dueAt: ts("due_at"),
    invoiceOpen: boolean("invoice_open").notNull().default(true),
    invoiceStatus: text("invoice_status"),
    invoiceLot: jsonb("invoice_lot"),
    status: wonCarStatus("status").notNull().default("unsettled"),
    settledAt: ts("settled_at"),
    settledBy: text("settled_by").references(() => user.id),
    closedAt: ts("closed_at"),
    closeReason: text("close_reason"),
    overdueAlertedAt: ts("overdue_alerted_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("won_cars_user_idx").on(t.userId, t.status),
    check("won_cars_bid_chk", sql`${t.bidUsdCents} > 0`),
  ],
);

/*
 * The local stand-in for BidManager (BIDDING_PROVIDER=fake, never in production): its customers,
 * bids and invoices live here so the web app's demo pages and the worker share them (plan §6).
 */
export const fakeBmCustomers = pgTable("fake_bm_customers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email"),
  phoneNumber: text("phone_number"),
  address: text("address"),
  code: text("code").notNull().unique(),
  active: boolean("active").notNull().default(true),
  bidLimits: jsonb("bid_limits"),
  accountIds: jsonb("account_ids").notNull().default([]),
  createdAt: createdAt(),
});

export const fakeBmBids = pgTable("fake_bm_bids", {
  id: text("id").primaryKey(),
  customerId: text("customer_id")
    .notNull()
    .references(() => fakeBmCustomers.id),
  provider: text("provider").notNull(),
  providerRegion: text("provider_region").notNull(),
  lotNumber: text("lot_number").notNull(),
  /** Whole US dollars, as BidManager reports amounts. */
  bid: integer("bid").notNull(),
  type: text("type").notNull(),
  auctionPhase: text("auction_phase").notNull(),
  capturedAt: ts("captured_at").notNull().defaultNow(),
});

export const fakeBmInvoices = pgTable("fake_bm_invoices", {
  id: text("id").primaryKey(),
  customerId: text("customer_id")
    .notNull()
    .references(() => fakeBmCustomers.id),
  provider: text("provider").notNull(),
  providerRegion: text("provider_region").notNull(),
  lotNumber: text("lot_number").notNull(),
  vin: text("vin"),
  lot: jsonb("lot"),
  bid: integer("bid").notNull(),
  total: integer("total").notNull(),
  due: integer("due").notNull(),
  dueDate: ts("due_date").notNull(),
  open: boolean("open").notNull().default(true),
  canceled: boolean("canceled").notNull().default(false),
  createdAt: createdAt(),
});

/* ───────────────────────────── Customer features ───────────────────────────── */

export const favorites = pgTable(
  "favorites",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lotId: bigint("lot_id", { mode: "number" })
      .notNull()
      .references(() => lots.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lotId] }), index("favorites_lot_idx").on(t.lotId)],
);

export const savedSearches = pgTable(
  "saved_searches",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    query: jsonb("query").notNull(), // normalised filter object (same shape as search URL params)
    alertsEnabled: boolean("alerts_enabled").notNull().default(true),
    lastNotifiedAt: ts("last_notified_at"),
    createdAt: createdAt(),
  },
  (t) => [index("saved_searches_user_idx").on(t.userId)],
);

/* ───────────────────────────── Notifications / admin ───────────────────────────── */

/**
 * Transactional outbox: rows are inserted in the SAME transaction as the bid/deposit
 * change, then the worker delivers them (email) with retries.
 * Broker bid alerts (B8) go through here.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    channel: notificationChannel("channel").notNull(),
    recipient: text("recipient").notNull(), // email address
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    template: text("template").notNull(), // 'broker.deposit_succeeded', 'customer.car_won', …
    payload: jsonb("payload").notNull(),
    status: notificationStatus("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: ts("next_attempt_at").notNull().defaultNow(),
    createdAt: createdAt(),
    sentAt: ts("sent_at"),
  },
  (t) => [index("notifications_queue_idx").on(t.status, t.nextAttemptAt)],
);

/** Runtime settings editable in admin: cutoff minutes, takeover step, alert channels… */
export const siteSettings = pgTable("site_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: text("updated_by").references(() => user.id),
  updatedAt: updatedAt(),
});

/**
 * Every staff (admin/support) action: refunds, forfeits, settled cars, suspensions, rate edits,
 * settings. System and webhook changes are NOT written here; they are recorded in
 * limit_entries / deposit_transactions with actor_type.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    actorUserId: text("actor_user_id").references(() => user.id),
    action: text("action").notNull(), // 'deposit.refund', 'won_car.settle', 'rate_card.publish'…
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    ipAddress: text("ip_address"),
    createdAt: createdAt(),
  },
  (t) => [
    index("audit_entity_idx").on(t.entityType, t.entityId),
    index("audit_actor_idx").on(t.actorUserId, t.createdAt),
  ],
);
