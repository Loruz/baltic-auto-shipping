/**
 * Writes outbox rows (plan §4.8). Call inside the transaction that makes the change, so the message
 * exists only if the change commits. The `outbox.send` job delivers them.
 */
import type { Db, Tx } from "@bas/db";
import { customerProfiles, notifications, siteSettings, user } from "@bas/db/schema";
import { eq } from "drizzle-orm";
import type { TemplateKey } from "./index.ts";

/** The `site_settings` key holding the broker's alert email addresses (D5), a JSON array. */
export const BROKER_EMAILS_SETTING = "broker.alert_emails";

type BrokerTemplate = Extract<TemplateKey, `broker.${string}`>;

type CustomerTemplate = Extract<TemplateKey, `customer.${string}`>;

/** Queues an email to the customer, in their locale (the sender picks the template language). */
export async function queueCustomerMessage(
  tx: Db | Tx,
  userId: string,
  template: CustomerTemplate,
  payload: Record<string, unknown>,
): Promise<void> {
  const [row] = await tx
    .select({ email: user.email, locale: customerProfiles.locale })
    .from(user)
    .leftJoin(customerProfiles, eq(customerProfiles.userId, user.id))
    .where(eq(user.id, userId));
  if (!row) throw new Error(`User ${userId} not found`);
  await tx.insert(notifications).values({
    channel: "email",
    recipient: row.email,
    userId,
    template,
    payload: { ...payload, locale: row.locale ?? "lt" },
  });
}

/** Queues one email per broker recipient. Returns the number of rows queued. */
export async function queueBrokerMessage(
  tx: Db | Tx,
  template: BrokerTemplate,
  payload: Record<string, unknown>,
): Promise<number> {
  const [row] = await tx
    .select()
    .from(siteSettings)
    .where(eq(siteSettings.key, BROKER_EMAILS_SETTING));
  const recipients = Array.isArray(row?.value)
    ? row.value.filter((v): v is string => typeof v === "string")
    : [];
  const values = recipients.map((recipient) => ({
    channel: "email" as const,
    recipient,
    template,
    payload,
  }));
  if (values.length > 0) await tx.insert(notifications).values(values);
  return values.length;
}
