/**
 * Demo data (plan §6 "Demo seed"). Only with the fakes: payments, BidManager and VIES all run in
 * our own tables, so seeding never reaches a real service. Demo rows are the users on the
 * `@demo.invalid` domain and everything they own; a reset removes only those.
 */
import {
  fakeStripeEvents,
  processStripeEvents,
  startCheckout,
  storeStripeEvent,
  type PaymentProvider,
} from "@bas/billing";
import { acceptTerms, saveInvoiceDetails, type VatChecker } from "@bas/customers";
import type { Db } from "@bas/db";
import {
  customerProfiles,
  deposits,
  fxRates,
  lots,
  plans,
  twoFactor,
  user,
  wonCars,
} from "@bas/db/schema";
import { readSettings } from "@bas/db/settings";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { requestAuctionAccess } from "./access.ts";
import { settleWonCar } from "./accounts.ts";
import { FakeBiddingProvider, fakePlaceBid, fakeWinLot } from "./fake.ts";
import { pollBids, pollInvoices } from "./poll.ts";
import { pushBiddingAccounts } from "./push.ts";

export const DEMO_EMAIL_DOMAIN = "demo.invalid";
const DEMO_USERS = sql`(select id from "user" where email like ${`%@${DEMO_EMAIL_DOMAIN}`})`;
const DEMO_DEPOSITS = sql`(select id from deposits where user_id in ${DEMO_USERS})`;
const DEMO_FAKE_CUSTOMERS = sql`(select id from fake_bm_customers where email like ${`%@${DEMO_EMAIL_DOMAIN}`})`;

/**
 * Removes every demo user and what they own. Where a demo staff user acted on a row that is not
 * demo data, only the reference to them is cleared, so real rows are never deleted.
 */
export async function wipeDemoData(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    const run = (statement: ReturnType<typeof sql>) => tx.execute(statement);
    await run(sql`delete from fake_bm_bids where customer_id in ${DEMO_FAKE_CUSTOMERS}`);
    await run(sql`delete from fake_bm_invoices where customer_id in ${DEMO_FAKE_CUSTOMERS}`);
    await run(sql`delete from fake_bm_customers where id in ${DEMO_FAKE_CUSTOMERS}`);
    await run(sql`delete from deposit_refund_requests where deposit_id in ${DEMO_DEPOSITS}`);
    await run(sql`delete from deposit_transactions where deposit_id in ${DEMO_DEPOSITS}`);
    await run(
      sql`update deposit_transactions set created_by = null where created_by in ${DEMO_USERS}`,
    );
    await run(sql`delete from limit_entries where user_id in ${DEMO_USERS}`);
    await run(sql`delete from limit_accounts where user_id in ${DEMO_USERS}`);
    await run(sql`delete from deposits where user_id in ${DEMO_USERS}`);
    await run(sql`update deposits set recorded_by = null where recorded_by in ${DEMO_USERS}`);
    await run(sql`delete from won_cars where user_id in ${DEMO_USERS}`);
    await run(sql`update won_cars set settled_by = null where settled_by in ${DEMO_USERS}`);
    await run(sql`delete from auction_bids where user_id in ${DEMO_USERS}`);
    await run(sql`delete from bidmanager_customers where user_id in ${DEMO_USERS}`);
    await run(sql`delete from access_requests where user_id in ${DEMO_USERS}`);
    await run(sql`update access_requests set handled_by = null where handled_by in ${DEMO_USERS}`);
    await run(sql`delete from audit_log where actor_user_id in ${DEMO_USERS}`);
    await run(
      sql`delete from notifications where user_id in ${DEMO_USERS} or recipient like ${`%@${DEMO_EMAIL_DOMAIN}`}`,
    );
    await run(sql`update site_settings set updated_by = null where updated_by in ${DEMO_USERS}`);
    await run(sql`update rate_cards set created_by = null where created_by in ${DEMO_USERS}`);
    await run(sql`update rate_cards set published_by = null where published_by in ${DEMO_USERS}`);
    // A refund reservation a demo admin started on a real deposit can't lose its author.
    const [left] = await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from deposit_refund_requests where created_by in ${DEMO_USERS} or cancelled_by in ${DEMO_USERS}`,
    );
    if ((left?.n ?? 0) > 0) {
      throw new Error("A demo staff user started a refund on a real deposit; resolve it by hand");
    }
    // Profiles, sessions, sign-in methods and 2FA go with the user (on delete cascade).
    await run(sql`delete from "user" where id in ${DEMO_USERS}`);
  });
}

/**
 * Enrols a demo staff user in TOTP, as Better Auth's two-factor plugin would after a confirmed
 * setup. The caller encrypts both values with the auth secret.
 */
export async function saveDemoTwoFactor(
  db: Db,
  userId: string,
  encrypted: { secret: string; backupCodes: string },
): Promise<void> {
  await db.insert(twoFactor).values({ id: randomUUID(), userId, ...encrypted, verified: true });
  await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, userId));
}

export interface DemoUsers {
  admin: string;
  /** Customer A: ready to bid, with bids, a won car and a settled car. */
  ready: string;
  /** Customer B: a company whose $40,000 bank transfer is still on its way. */
  company: string;
  /** Customer C: just signed up (the sign-up flow starts from here). */
  fresh: string;
}

export interface DemoProviders {
  payments: PaymentProvider;
  vat: VatChecker;
}

/** Fills the demo customers (already created as users) with their story. */
export async function seedDemoCustomers(
  db: Db,
  users: DemoUsers,
  providers: DemoProviders,
): Promise<void> {
  await ensureExchangeRate(db);
  const bidding = new FakeBiddingProvider(db);
  const { "terms.current_version": terms } = await readSettings(db, ["terms.current_version"]);
  const onboard = async (userId: string, details: Record<string, unknown>) => {
    await db
      .update(customerProfiles)
      .set({ kycApprovedAt: sql`now()`, locale: "lt" })
      .where(eq(customerProfiles.userId, userId));
    await saveInvoiceDetails(db, providers.vat, { userId, details });
    await acceptTerms(db, userId, terms);
  };

  // Customer A: $10,000 paid by card, BidManager ready.
  await onboard(users.ready, {
    type: "individual",
    firstName: "Tomas",
    lastName: "Mažeika",
    street: "Savanorių pr. 124",
    city: "Kaunas",
    postcode: "LT-44146",
    country: "LT",
    phone: "+37061234567",
  });
  const [standard] = await db.select().from(plans).where(eq(plans.code, "standard"));
  const paid = await checkout(db, providers.payments, users.ready, { planId: standard!.id });
  await storeStripeEvent(
    db,
    fakeStripeEvents.checkoutCompleted(paid.sessionId, paid.depositId, true),
  );
  await processStripeEvents(db);
  await pushBiddingAccounts(db, bidding);

  const [account] = await db.execute<{ external_id: string }>(
    sql`select external_id from bidmanager_customers where user_id = ${users.ready}`,
  );
  const customerId = account!.external_id;
  const upcoming = await db
    .select({ source: lots.source, externalLotId: lots.externalLotId })
    .from(lots)
    .where(and(eq(lots.status, "upcoming"), gt(lots.saleAt, new Date())))
    .orderBy(asc(lots.saleAt))
    .limit(5);
  const provider = (source: string) => (source === "iaai" ? "IAAI" : "COPART");
  const bid = (lot: (typeof upcoming)[number], amountUsd: number) =>
    fakePlaceBid(db, {
      customerId,
      provider: provider(lot.source),
      lotNumber: lot.externalLotId,
      amountUsd,
    });
  // Two lots won first ($2,100 settled, $3,400 waiting to be settled): a won lot stops counting
  // as an open bid, so the three open bids after them ($5,500) fit the $10,000 limit.
  const [settledLot, waitingLot, ...openLots] = upcoming;
  for (const [lot, amountUsd] of [
    [settledLot, 2_100],
    [waitingLot, 3_400],
  ] as const) {
    if (!lot) continue;
    await bid(lot, amountUsd);
    await fakeWinLot(db, {
      customerId,
      provider: provider(lot.source),
      lotNumber: lot.externalLotId,
      bidUsd: amountUsd,
    });
  }
  await pollInvoices(db, bidding);
  if (settledLot) {
    const [car] = await db
      .select({ id: wonCars.id })
      .from(wonCars)
      .where(and(eq(wonCars.userId, users.ready), eq(wonCars.lotNumber, settledLot.externalLotId)));
    if (car) await settleWonCar(db, { wonCarId: car.id, adminUserId: users.admin });
  }
  await pushBiddingAccounts(db, bidding);
  for (const [i, lot] of openLots.entries()) await bid(lot, [2_500, 1_800, 1_200][i]!);
  await pollBids(db, bidding);
  await requestAuctionAccess(db, {
    userId: users.ready,
    auction: "Copart Canada",
    note: "I also buy from Ontario yards.",
  });

  // Customer B: a company, $40,000 by bank transfer, money not arrived yet.
  await onboard(users.company, {
    type: "company",
    companyName: "UAB Baltijos ratai",
    companyCode: "305123456",
    vatNumber: "LT100012345618",
    contactPerson: "Rūta Kazlauskienė",
    street: "Laisvės al. 10",
    city: "Kaunas",
    postcode: "LT-44001",
    country: "LT",
    phone: "+37069876543",
  });
  const transfer = await checkout(db, providers.payments, users.company, {
    limitUsdCents: 4_000_000,
  });
  await storeStripeEvent(
    db,
    fakeStripeEvents.checkoutCompleted(transfer.sessionId, transfer.depositId, false),
  );
  await processStripeEvents(db);
}

async function checkout(
  db: Db,
  payments: PaymentProvider,
  userId: string,
  choice: { planId: number } | { limitUsdCents: number },
) {
  const { depositId } = await startCheckout(db, payments, {
    userId,
    ...choice,
    successUrl: "http://localhost/ok",
    cancelUrl: "http://localhost/cancel",
  });
  const [row] = await db
    .select({ sessionId: deposits.stripeCheckoutSessionId })
    .from(deposits)
    .where(eq(deposits.id, depositId));
  return { depositId, sessionId: row!.sessionId! };
}

/**
 * A fresh database has no rate until the worker's first `fx.fetch`; the demo then uses 0.95. A
 * real rate already fetched is left alone.
 */
async function ensureExchangeRate(db: Db) {
  const [any] = await db.select({ rateDate: fxRates.rateDate }).from(fxRates).limit(1);
  if (any) return;
  await db
    .insert(fxRates)
    .values({
      rateDate: new Date().toISOString().slice(0, 10),
      base: "USD",
      quote: "EUR",
      rate: "0.950000",
      source: "ECB",
    })
    .onConflictDoNothing();
}
