import type { Locale, Messages } from "@bas/i18n";
import type { AuctionSource, CostLine, LandedCost } from "@bas/pricing";
import { fill } from "@/lib/fill";
import { formatNumber } from "@/lib/money";
import { sourceName } from "@/lib/sources";

export type CostMessages = Messages["cost"];

/** A fee's name: our translation for known codes, otherwise the rate card's own label. */
function feeName(line: CostLine, m: CostMessages): string {
  const known = m.fixedFees as Record<string, string>;
  return known[line.code ?? ""] ?? line.label ?? line.code ?? "";
}

/** The row label of one cost line, e.g. "Towing to Houston TX" or "Import VAT (21 %)". */
export function costLineLabel(
  line: CostLine,
  context: { result: LandedCost; source: AuctionSource; m: CostMessages; locale: Locale },
): string {
  const { result, source, m, locale } = context;
  const rate = formatNumber(Number(line.percent ?? 0), locale);
  switch (line.kind) {
    case "hammer":
      return m.hammer;
    case "auction_fee": {
      const fees = m.auctionFees as Record<string, string>;
      const fee = fees[line.code ?? ""] ?? (line.code ?? "").replaceAll("_", " ");
      return fill(m.auctionFee, { source: sourceName(source), fee });
    }
    case "towing":
      return result.exportPort ? fill(m.towing, { port: result.exportPort.name }) : m.towingNoPort;
    case "ocean":
      return fill(m.ocean, { port: result.destination?.name ?? "" });
    case "customs_duty":
    case "import_vat":
      return fill(m[line.kind], { rate });
    case "fee":
      return feeName(line, m);
    case "fee_vat":
      return fill(m.feeVat, { fee: feeName(line, m), rate });
  }
}
