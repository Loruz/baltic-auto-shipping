import { exportInvoiceDetails, toCsv } from "@bas/customers";
import { getDb } from "@/server/db";
import { getEnv } from "@/server/env";
import { requireAdmin } from "@/server/session";

/**
 * Plan §5 "Invoice details export". A POST, because locking changes data; the form on
 * /admin/customers sends it. Admins only.
 */
export async function POST(request: Request) {
  const { user } = await requireAdmin();
  // Only this site's own form: locking changes data.
  if (request.headers.get("origin") !== new URL(getEnv().BETTER_AUTH_URL).origin) {
    return new Response("Forbidden", { status: 403 });
  }
  const form = await request.formData();
  const rows = await exportInvoiceDetails(getDb().db, {
    onlyNew: form.get("onlyNew") === "on",
    lock: form.get("lock") === "on",
    staffUserId: user.id,
  });
  const day = new Date().toISOString().slice(0, 10);
  return new Response(toCsv(rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="invoice-details-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
}
