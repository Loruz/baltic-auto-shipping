/**
 * Writes outbox rows (plan §4.7). Call inside the transaction that makes the change, so the message
 * exists only if the change commits. The `outbox.send` job (M6) delivers them.
 */
import type { Db, Tx } from "@bas/db";
import { customerProfiles, notifications, siteSettings, user } from "@bas/db/schema";
import { eq, inArray } from "drizzle-orm";
import type { TemplateKey } from "./index.ts";

/** `site_settings` keys holding the broker's recipients (D5), each a JSON array of strings. */
export const BROKER_RECIPIENT_SETTINGS = {
  email: "broker.alert_emails",
  telegram: "broker.telegram_chat_ids",
} as const;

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

/** Queues one message per broker recipient and channel. Returns the number of rows queued. */
export async function queueBrokerMessage(
  tx: Db | Tx,
  template: BrokerTemplate,
  payload: Record<string, unknown>,
): Promise<number> {
  const rows = await tx
    .select()
    .from(siteSettings)
    .where(inArray(siteSettings.key, Object.values(BROKER_RECIPIENT_SETTINGS)));
  const recipients = (key: string) => {
    const value = rows.find((row) => row.key === key)?.value;
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  };
  const values = [
    ...recipients(BROKER_RECIPIENT_SETTINGS.email).map((recipient) => ({
      channel: "email" as const,
      recipient,
    })),
    ...recipients(BROKER_RECIPIENT_SETTINGS.telegram).map((recipient) => ({
      channel: "telegram" as const,
      recipient,
    })),
  ].map((row) => ({ ...row, template, payload }));
  if (values.length > 0) await tx.insert(notifications).values(values);
  return values.length;
}
