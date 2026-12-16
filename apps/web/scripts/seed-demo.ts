/**
 * Demo seed (plan §6 "Demo seed"): pnpm db:seed:demo. Safe to run again: it first removes the
 * previous demo users (@demo.invalid) and everything they own, and nothing else.
 * Needs the fakes (PAYMENT_PROVIDER=fake, BIDDING_PROVIDER=fake) and refuses APP_ENV=production.
 */
import { FakePaymentProvider, storeStripeEvent } from "@bas/billing";
import {
  DEMO_EMAIL_DOMAIN,
  saveDemoTwoFactor,
  seedDemoCustomers,
  wipeDemoData,
} from "@bas/bidmanager/demo";
import { parseServerEnv } from "@bas/config/env";
import { FakeVatChecker } from "@bas/customers";
import { createDb } from "@bas/db";
import { symmetricEncrypt } from "better-auth/crypto";
import { createAuth } from "@/server/auth-config";

/** Every demo login uses this password. */
const PASSWORD = "demo-pass-2026";
/** Demo staff share one TOTP secret, so the presenter needs one authenticator entry. */
const TOTP_SECRET = "BalticAutoShippingDemoTotpSecret";

const env = parseServerEnv();
if (env.APP_ENV === "production") throw new Error("db:seed:demo refuses APP_ENV=production");
if (env.PAYMENT_PROVIDER !== "fake" || env.BIDDING_PROVIDER !== "fake") {
  throw new Error("db:seed:demo needs PAYMENT_PROVIDER=fake and BIDDING_PROVIDER=fake");
}

const { db, client } = createDb(env.DATABASE_URL, { max: 2 });
const auth = createAuth({ env, db });
const email = (name: string) => `${name}@${DEMO_EMAIL_DOMAIN}`;

async function createLogin(name: string, fullName: string, role: "admin" | "support" | "customer") {
  const { user: created } = await auth.api.createUser({
    body: {
      email: email(name),
      password: PASSWORD,
      name: fullName,
      role,
      data: { emailVerified: true },
    },
  });
  if (role !== "customer") await enableTotp(created.id);
  return created.id;
}

/** What Better Auth's two-factor plugin stores after enrolment, with the fixed demo secret. */
async function enableTotp(userId: string) {
  const key = env.BETTER_AUTH_SECRET;
  await saveDemoTwoFactor(db, userId, {
    secret: await symmetricEncrypt({ key, data: TOTP_SECRET }),
    backupCodes: await symmetricEncrypt({ key, data: JSON.stringify([]) }),
  });
}

/** RFC 4648 base32, the form authenticator apps take a key in. */
function base32(text: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const byte of Buffer.from(text)) bits += byte.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i < bits.length; i += 5)
    out += alphabet[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)];
  return out;
}

try {
  await wipeDemoData(db);
  const admin = await createLogin("admin", "Demo Admin", "admin");
  await createLogin("support", "Demo Support", "support");
  const users = {
    admin,
    ready: await createLogin("tomas", "Tomas Mažeika", "customer"),
    company: await createLogin("ruta", "Rūta Kazlauskienė", "customer"),
    fresh: await createLogin("jonas", "Jonas Petraitis", "customer"),
  };
  await seedDemoCustomers(db, users, {
    payments: new FakePaymentProvider({
      checkoutUrl: (sessionId) => `/fake/checkout/${sessionId}`,
      emit: (event) => storeStripeEvent(db, event),
    }),
    vat: new FakeVatChecker(),
  });

  console.log(`Demo data ready. Password for every login: ${PASSWORD}`);
  console.log(`  Staff:     ${email("admin")} (admin), ${email("support")} (support)`);
  console.log(`             2FA key for an authenticator app: ${base32(TOTP_SECRET)}`);
  console.log(`  Customers: ${email("tomas")} (ready to bid, bids, won and settled cars)`);
  console.log(`             ${email("ruta")} (company, $40,000 bank transfer on its way)`);
  console.log(`             ${email("jonas")} (just signed up, no ID check yet)`);
} finally {
  await client.end();
}
