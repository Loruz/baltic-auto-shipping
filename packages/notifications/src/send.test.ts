/**
 * The `outbox.send` job against a real, freshly migrated Postgres (plan §4.8 "Outbox").
 */
import { createDb, type Db } from "@bas/db";
import { notifications } from "@bas/db/schema";
import { openScratchDatabase } from "@bas/db/testing";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "./email.ts";
import { RETRY_DELAYS_MS } from "./index.ts";
import { sendOutbox, type OutboxSenders } from "./send.ts";

const baseUrl = process.env.DATABASE_URL;

describe.skipIf(!baseUrl)("outbox.send against Postgres", () => {
  let db: Db;
  let close: () => Promise<void>;
  let emails: EmailMessage[];
  let senders: OutboxSenders;

  beforeAll(async () => {
    const scratch = await openScratchDatabase(baseUrl!, "notifications_test");
    const created = createDb(scratch.url, { max: 4, onnotice: () => {} });
    db = created.db;
    close = async () => {
      await created.client.end();
      await scratch.drop();
    };
  });
  afterAll(() => close?.());

  beforeEach(async () => {
    await db.delete(notifications);
    emails = [];
    senders = {
      email: async (m) => void emails.push(m),
      siteUrl: "https://bas.example/",
    };
  });

  async function customer(): Promise<string> {
    const id = randomUUID();
    await db.execute(
      sql`insert into "user"(id, name, email) values (${id}, 'Rūta K', ${`${id}@demo.invalid`})`,
    );
    return id;
  }

  const row = async (id: number) =>
    (await db.select().from(notifications).where(eq(notifications.id, id)))[0]!;

  it("sends queued customer and broker emails and marks them sent", async () => {
    const userId = await customer();
    const [customerEmail, brokerEmail] = await db
      .insert(notifications)
      .values([
        {
          channel: "email",
          recipient: "ruta@x.lt",
          userId,
          template: "customer.refund_done",
          payload: { amountEurCents: 50_000, locale: "en" },
        },
        {
          channel: "email",
          recipient: "broker@x.lt",
          template: "broker.access_request",
          payload: { userId, auction: "Manheim", note: null },
        },
      ])
      .returning();

    const run = await sendOutbox(db, senders);

    expect(run).toMatchObject({ sent: 2, retried: 0, failed: [], unstuck: 0 });
    expect(emails.map((m) => [m.to, m.subject])).toEqual([
      ["ruta@x.lt", "Baltic Auto Shipping: Deposit refunded"],
      ["broker@x.lt", "[BAS] Access request: Manheim"],
    ]);
    // The customer's name and the admin link come from the user row; no double slash in links.
    expect(emails[1]!.text).toContain(`Rūta K <${userId}@demo.invalid>`);
    expect(emails[1]!.text).toContain(`https://bas.example/admin/customers/${userId}`);
    expect((await row(customerEmail!.id)).status).toBe("sent");
    expect((await row(brokerEmail!.id)).sentAt).not.toBeNull();

    // Nothing is sent twice.
    expect(await sendOutbox(db, senders)).toMatchObject({ sent: 0 });
    expect(emails).toHaveLength(2);
  });

  it("leaves rows that aren't due yet", async () => {
    await db.insert(notifications).values({
      channel: "email",
      recipient: "a@b.lt",
      template: "customer.refund_done",
      payload: {},
      nextAttemptAt: sql`now() + interval '1 minute'`,
    });
    expect(await sendOutbox(db, senders)).toMatchObject({ sent: 0 });
    expect(emails).toHaveLength(0);
  });

  it("retries after 1 min, 5 min, 30 min, 2 h and 6 h, then marks the row failed", async () => {
    const [queued] = await db
      .insert(notifications)
      .values({
        channel: "email",
        recipient: "a@b.lt",
        template: "customer.refund_done",
        payload: {},
      })
      .returning();
    senders.email = vi.fn().mockRejectedValue(new Error("SMTP down"));

    for (const delay of RETRY_DELAYS_MS) {
      expect(await sendOutbox(db, senders)).toMatchObject({ sent: 0, retried: 1 });
      const [wait] = await db.execute<{ s: number }>(
        sql`select extract(epoch from next_attempt_at - now())::float8 as s from notifications where id = ${queued!.id}`,
      );
      expect(wait!.s).toBeGreaterThan(delay / 1000 - 5);
      expect(wait!.s).toBeLessThanOrEqual(delay / 1000);
      expect(await row(queued!.id)).toMatchObject({ status: "queued", lastError: "SMTP down" });
      // Skip the wait.
      await db
        .update(notifications)
        .set({ nextAttemptAt: sql`now()` })
        .where(eq(notifications.id, queued!.id));
    }

    const last = await sendOutbox(db, senders);
    expect(last.failed).toEqual([
      { id: queued!.id, template: "customer.refund_done", error: "SMTP down" },
    ]);
    expect(await row(queued!.id)).toMatchObject({
      status: "failed",
      attempts: RETRY_DELAYS_MS.length + 1,
    });
    // A failed row is never picked up again.
    expect(await sendOutbox(db, senders)).toMatchObject({ sent: 0, retried: 0, failed: [] });
  });

  it("a template the sender doesn't know fails like any other error", async () => {
    const [queued] = await db
      .insert(notifications)
      .values({ channel: "email", recipient: "a@b.lt", template: "customer.gone", payload: {} })
      .returning();
    expect(await sendOutbox(db, senders)).toMatchObject({ retried: 1 });
    expect((await row(queued!.id)).lastError).toMatch(/Unknown template/);
  });

  it("puts rows stuck in sending for 10 minutes back in the queue", async () => {
    const [stuck, recent] = await db
      .insert(notifications)
      .values([
        {
          channel: "email",
          recipient: "stuck@b.lt",
          template: "customer.refund_done",
          payload: {},
          status: "sending",
          attempts: 1,
          nextAttemptAt: sql`now() - interval '11 minutes'`,
        },
        {
          channel: "email",
          recipient: "busy@b.lt",
          template: "customer.refund_done",
          payload: {},
          status: "sending",
          attempts: 1,
          nextAttemptAt: sql`now() - interval '2 minutes'`,
        },
      ])
      .returning();

    expect(await sendOutbox(db, senders)).toMatchObject({ unstuck: 1, sent: 1 });
    expect(emails.map((m) => m.to)).toEqual(["stuck@b.lt"]);
    expect(await row(stuck!.id)).toMatchObject({ status: "sent", attempts: 2 });
    expect((await row(recent!.id)).status).toBe("sending");
  });

  describe("a slow batch", () => {
    /** An email sender that holds each message until the test lets it through. */
    function gatedEmail() {
      const waiting = new Map<string, () => void>();
      const arrived = new Map<string, Promise<void>>();
      const signal = new Map<string, () => void>();
      for (const to of ["a@b.lt", "b@b.lt"]) {
        arrived.set(to, new Promise((resolve) => signal.set(to, resolve)));
      }
      senders.email = async (m) => {
        await new Promise<void>((resolve) => {
          waiting.set(m.to, resolve);
          signal.get(m.to)?.();
        });
        emails.push(m);
      };
      return {
        arrived: (to: string) => arrived.get(to)!,
        release: (to: string) => waiting.get(to)!(),
      };
    }
    const insertTwo = () =>
      db
        .insert(notifications)
        .values(
          ["a@b.lt", "b@b.lt"].map((recipient) => ({
            channel: "email" as const,
            recipient,
            template: "customer.refund_done",
            payload: {},
          })),
        )
        .returning();
    /**
     * In these tests a claim counts as stuck after 1.5 s instead of 10 min. The pauses below keep
     * over a second between a check and the stuck time: on CI every package's tests share one
     * database, and a 100 ms margin was once eaten by slow queries.
     */
    const STUCK_MS = 1_500;
    const STUCK = { stuckAfterMs: STUCK_MS };
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    it("renews each row's claim before sending it, so a long batch isn't taken over", async () => {
      await insertTwo();
      const gate = gatedEmail();
      const first = sendOutbox(db, senders, STUCK);
      await gate.arrived("a@b.lt");
      await pause(1_300);
      gate.release("a@b.lt");
      await gate.arrived("b@b.lt");
      // Over 1.5 s since the batch was claimed, but only 0.3 s since this row's claim was renewed.
      await pause(300);
      expect(await sendOutbox(db, senders, STUCK)).toMatchObject({ unstuck: 0, sent: 0 });
      gate.release("b@b.lt");
      expect(await first).toMatchObject({ sent: 2 });
      expect(emails.map((m) => m.to)).toEqual(["a@b.lt", "b@b.lt"]);
    });

    it("a run that lost its claims neither sends those rows nor overwrites them", async () => {
      const [, second] = await insertTwo();
      const gate = gatedEmail();
      const slow = sendOutbox(db, senders, STUCK);
      await gate.arrived("a@b.lt");
      // The first send hangs past the stuck time: another run takes both rows over.
      await pause(STUCK_MS + 300);
      senders.email = async (m) => void emails.push(m);
      expect(await sendOutbox(db, senders, STUCK)).toMatchObject({ unstuck: 2, sent: 2 });
      gate.release("a@b.lt");
      expect(await slow).toMatchObject({ sent: 0 });
      // Only the hung message can go twice; the slow run skips the row it no longer owns.
      expect(emails.filter((m) => m.to === "b@b.lt")).toHaveLength(1);
      expect(await row(second!.id)).toMatchObject({ status: "sent", attempts: 2 });
    });

    it("a failure after losing the claim doesn't requeue a row another run sent", async () => {
      const [first] = await insertTwo();
      const gate = gatedEmail();
      const original = senders.email;
      senders.email = async (m) => {
        await original(m);
        throw new Error("timed out");
      };
      const slow = sendOutbox(db, senders, STUCK);
      await gate.arrived("a@b.lt");
      await pause(STUCK_MS + 300);
      senders.email = async (m) => void emails.push(m);
      await sendOutbox(db, senders, STUCK);
      gate.release("a@b.lt");
      expect(await slow).toMatchObject({ retried: 0 });
      expect((await row(first!.id)).status).toBe("sent");
    });
  });

  it("two runs at once send each row once", async () => {
    await db.insert(notifications).values(
      Array.from({ length: 30 }, (_, i) => ({
        channel: "email" as const,
        recipient: `c${i}@b.lt`,
        template: "customer.refund_done",
        payload: {},
      })),
    );
    const [a, b] = await Promise.all([sendOutbox(db, senders), sendOutbox(db, senders)]);
    expect(a.sent + b.sent).toBe(30);
    expect(new Set(emails.map((m) => m.to)).size).toBe(30);
    expect(emails).toHaveLength(30);
  });
});
