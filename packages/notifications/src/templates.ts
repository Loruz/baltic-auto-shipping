/**
 * Message texts for the outbox (plan §4.8 "Templates"). Customer emails are in the customer's locale
 * (stored on the row when it was queued); broker messages are in English, like /admin. Plain text.
 */
import type { TemplateKey } from "./index.ts";

export type MessageLocale = "lt" | "en";

export interface RenderContext {
  /** The site's public URL, without a trailing slash (BETTER_AUTH_URL). */
  siteUrl: string;
  /** The customer the message is about, for broker messages (payload.userId). */
  customer?: { name: string; email: string } | null;
}

export interface RenderedMessage {
  subject: string;
  text: string;
}

const APP_NAME = "Baltic Auto Shipping";
const LOCALE_TAGS: Record<MessageLocale, string> = { lt: "lt-LT", en: "en-GB" };

type Payload = Record<string, unknown>;

const num = (p: Payload, key: string): number | null =>
  typeof p[key] === "number" ? (p[key] as number) : null;
const str = (p: Payload, key: string): string | null =>
  typeof p[key] === "string" && p[key] !== "" ? (p[key] as string) : null;

function money(cents: number | null, currency: "EUR" | "USD", locale: MessageLocale): string {
  if (cents === null) return "?";
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(LOCALE_TAGS[locale], {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

function date(iso: string | null, locale: MessageLocale): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(LOCALE_TAGS[locale], {
    dateStyle: "medium",
    timeZone: "Europe/Vilnius",
  }).format(parsed);
}

/** "Copart lot 12345678", or the car's title first when the invoice has one. */
function carName(p: Payload): string {
  const lot = [str(p, "provider"), str(p, "lotNumber") && `#${str(p, "lotNumber")}`]
    .filter(Boolean)
    .join(" ");
  const title = str(p, "title");
  return title ? `${title} (${lot})` : lot;
}

function lotUrl(p: Payload, ctx: RenderContext, locale: MessageLocale): string | null {
  const source = str(p, "lotSource");
  const lotNumber = str(p, "lotNumber");
  return source && lotNumber
    ? `${ctx.siteUrl}/${locale}/lot/${source}/${encodeURIComponent(lotNumber)}`
    : null;
}

const lines = (...parts: (string | null | false)[]) =>
  parts.filter((x) => x !== null && x !== false).join("\n");

/* ───────────────────────────── Customer emails ───────────────────────────── */

type CustomerRender = (p: Payload, ctx: RenderContext, locale: MessageLocale) => RenderedMessage;

const SIGN_OFF = `—\n${APP_NAME}`;

const CUSTOMER: Record<Extract<TemplateKey, `customer.${string}`>, CustomerRender> = {
  "customer.deposit_succeeded": (p, ctx, l) => {
    const amount = money(num(p, "amountEurCents"), "EUR", l);
    const limit = money(num(p, "limitUsdCents"), "USD", l);
    const account = `${ctx.siteUrl}/${l}/account`;
    return l === "lt"
      ? {
          subject: "Užstatas gautas",
          text: lines(
            `Gavome jūsų ${amount} užstatą. Jūsų limitas padidėjo ${limit}.`,
            "",
            `Limitą ir prisijungimą prie BidManager rasite paskyroje: ${account}`,
          ),
        }
      : {
          subject: "Deposit received",
          text: lines(
            `We received your deposit of ${amount}. Your limit went up by ${limit}.`,
            "",
            `Your limit and BidManager sign-in are on your account page: ${account}`,
          ),
        };
  },
  // Links to the account page only: the email never carries the BidManager code (C9).
  "customer.bidding_ready": (_p, ctx, l) => {
    const account = `${ctx.siteUrl}/${l}/account`;
    return l === "lt"
      ? {
          subject: "Galite statyti BidManager",
          text: lines(
            "Jūsų BidManager paskyra paruošta. Prisijungimo nuorodą rasite paskyroje:",
            account,
          ),
        }
      : {
          subject: "You can bid in BidManager",
          text: lines(
            "Your BidManager account is ready. The sign-in link is on your account page:",
            account,
          ),
        };
  },
  "customer.car_won": (p, ctx, l) => {
    const bid = money(num(p, "bidUsdCents"), "USD", l);
    const due = date(str(p, "dueAt"), l);
    const lot = lotUrl(p, ctx, l);
    const account = `${ctx.siteUrl}/${l}/account`;
    return l === "lt"
      ? {
          subject: `Laimėjote: ${carName(p)}`,
          text: lines(
            `Sveikiname! Laimėjote ${carName(p)} už ${bid}.`,
            due && `Aukciono sąskaitą reikia apmokėti iki ${due}.`,
            lot && `Lotas: ${lot}`,
            "",
            `Jūsų statymai ir automobiliai: ${account}`,
          ),
        }
      : {
          subject: `You won: ${carName(p)}`,
          text: lines(
            `Congratulations! You won ${carName(p)} for ${bid}.`,
            due && `The auction invoice is due by ${due}.`,
            lot && `Lot: ${lot}`,
            "",
            `Your bids and cars: ${account}`,
          ),
        };
  },
  "customer.refund_done": (p, _ctx, l) => {
    const amount = money(num(p, "amountEurCents"), "EUR", l);
    return l === "lt"
      ? {
          subject: "Užstatas grąžintas",
          text: `Grąžinome ${amount} tuo pačiu būdu, kuriuo mokėjote. Pinigai paprastai pasiekia sąskaitą per 5–10 darbo dienų.`,
        }
      : {
          subject: "Deposit refunded",
          text: `We refunded ${amount} to the way you paid. It usually reaches your account within 5–10 working days.`,
        };
  },
  "customer.access_granted": (p, ctx, l) => {
    const auction = str(p, "auction") ?? "?";
    const account = `${ctx.siteUrl}/${l}/account`;
    return l === "lt"
      ? {
          subject: `Prieiga suteikta: ${auction}`,
          text: lines(
            `Dabar galite statyti aukcione ${auction} per BidManager.`,
            "",
            `Paskyra: ${account}`,
          ),
        }
      : {
          subject: `Access granted: ${auction}`,
          text: lines(
            `You can now bid at ${auction} through BidManager.`,
            "",
            `Account: ${account}`,
          ),
        };
  },
};

/* ───────────────────────────── Broker messages ───────────────────────────── */

type BrokerRender = (p: Payload, ctx: RenderContext) => RenderedMessage;

/** "Rūta K <ruta@example.lt> — https://…/admin/customers/<id>", or nothing without a customer. */
function customerLine(p: Payload, ctx: RenderContext): string | null {
  const userId = str(p, "userId");
  if (!userId) return null;
  const who = ctx.customer ? `${ctx.customer.name} <${ctx.customer.email}>` : userId;
  return `Customer: ${who} — ${ctx.siteUrl}/admin/customers/${userId}`;
}

/** Titles for `broker.alert` codes; unknown codes show as they are. */
export const ALERT_TITLES: Record<string, string> = {
  won_car_cancelled: "Won car cancelled by the auction",
  won_car_relisted: "Relist invoice for a customer's won car",
  refund_failed: "Refund failed in Stripe",
  refund_from_stripe_dashboard: "Refund made in the Stripe dashboard",
  payment_for_closed_checkout: "Payment for a closed checkout",
  unmatched_bank_transfer: "Unmatched bank transfer",
};

const BROKER: Record<Extract<TemplateKey, `broker.${string}`>, BrokerRender> = {
  "broker.deposit_succeeded": (p, ctx) => ({
    subject: `Deposit paid: ${money(num(p, "amountEurCents"), "EUR", "en")}`,
    text: lines(
      `Deposit #${num(p, "depositId") ?? "?"} paid: ${money(num(p, "amountEurCents"), "EUR", "en")}, limit +${money(num(p, "limitUsdCents"), "USD", "en")}.`,
      customerLine(p, ctx),
    ),
  }),
  "broker.car_won": (p, ctx) => {
    const due = date(str(p, "dueAt"), "en");
    const available = num(p, "availableUsdCents");
    const lot = lotUrl(p, ctx, "en");
    return {
      subject: `Car won: ${carName(p)}`,
      text: lines(
        `Won ${carName(p)} for ${money(num(p, "bidUsdCents"), "USD", "en")}.`,
        customerLine(p, ctx),
        due && `Invoice due: ${due}`,
        available !== null && `Available limit after the win: ${money(available, "USD", "en")}`,
        lot && `Lot: ${lot}`,
      ),
    };
  },
  "broker.car_overdue": (p, ctx) => {
    const due = date(str(p, "dueAt"), "en");
    return {
      subject: `Car overdue: ${carName(p)}`,
      text: lines(
        `The auction invoice for ${carName(p)} is past its due date${due ? ` (${due})` : ""} and still open.`,
        customerLine(p, ctx),
        `Won cars: ${ctx.siteUrl}/admin/won-cars`,
      ),
    };
  },
  "broker.access_request": (p, ctx) => ({
    subject: `Access request: ${str(p, "auction") ?? "?"}`,
    text: lines(
      `A customer asked for access to ${str(p, "auction") ?? "?"}.`,
      str(p, "note") && `Note: ${str(p, "note")}`,
      customerLine(p, ctx),
      `Access requests: ${ctx.siteUrl}/admin/access-requests`,
    ),
  }),
  "broker.alert": (p, ctx) => {
    const code = str(p, "alert") ?? "unknown";
    const title = ALERT_TITLES[code] ?? code;
    // Every other field, as "key: value", so new alert kinds need no template change.
    const details = Object.entries(p)
      .filter(([key, value]) => key !== "alert" && key !== "userId" && value !== null)
      .map(([key, value]) =>
        key.endsWith("EurCents") && typeof value === "number"
          ? `${key}: ${money(value, "EUR", "en")}`
          : key.endsWith("UsdCents") && typeof value === "number"
            ? `${key}: ${money(value, "USD", "en")}`
            : `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
      );
    return {
      subject: `Alert: ${title}`,
      text: lines(title, ...details, customerLine(p, ctx)),
    };
  },
};

/** The subject and text for one outbox row. Throws on a template this code doesn't know. */
export function renderMessage(
  template: string,
  payload: unknown,
  ctx: RenderContext,
): RenderedMessage {
  const p: Payload = payload && typeof payload === "object" ? (payload as Payload) : {};
  if (template in CUSTOMER) {
    const locale: MessageLocale = p.locale === "en" ? "en" : "lt";
    const message = CUSTOMER[template as keyof typeof CUSTOMER](p, ctx, locale);
    return { subject: `${APP_NAME}: ${message.subject}`, text: `${message.text}\n\n${SIGN_OFF}` };
  }
  if (template in BROKER) {
    const message = BROKER[template as keyof typeof BROKER](p, ctx);
    return { subject: `[BAS] ${message.subject}`, text: message.text };
  }
  throw new Error(`Unknown template "${template}"`);
}
