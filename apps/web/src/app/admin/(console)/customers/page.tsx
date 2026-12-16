import { adminCustomerList } from "@bas/customers";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/money";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

/** Plan §5 "Customers": find a customer; the export of invoice details is for admins. */
export default async function CustomersPage({ searchParams }: PageProps<"/admin/customers">) {
  const { user } = await requireStaff();
  const { q } = await searchParams;
  const query = typeof q === "string" ? q : "";
  const customers = await adminCustomerList(getDb().db, { query });

  return (
    <section className="space-y-4">
      <h1 className="text-heading-l">Customers</h1>
      <form className="flex max-w-xl gap-2" role="search">
        <Input
          name="q"
          defaultValue={query}
          aria-label="Search customers"
          placeholder="Name, email or company"
        />
        <Button variant="outline">Search</Button>
      </form>
      {customers.length === 0 ? (
        <p className="text-ink-muted">No customers found.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-surface">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-normal">Customer</th>
                <th className="px-3 py-2 font-normal">Type</th>
                <th className="px-3 py-2 font-normal">ID check</th>
                <th className="px-3 py-2 font-normal">Status</th>
                <th className="px-3 py-2 font-normal">Signed up</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((c) => (
                <tr
                  key={c.id}
                  className="border-b border-line last:border-0 hover:bg-brand-soft/40"
                >
                  <td className="px-3 py-2">
                    <Link
                      href={`/admin/customers/${encodeURIComponent(c.id)}`}
                      className="text-brand underline"
                    >
                      {c.name || c.email}
                    </Link>
                    <div className="text-body-s text-ink-muted">{c.email}</div>
                  </td>
                  <td className="px-3 py-2">
                    {c.type === "company" ? (c.companyName ?? "Company") : "Individual"}
                  </td>
                  <td className="px-3 py-2">{c.kycApproved ? "Approved" : "Not yet"}</td>
                  <td className="px-3 py-2">
                    {c.suspendedAt ? (
                      <span className="font-semibold text-danger">Suspended</span>
                    ) : (
                      "Active"
                    )}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(c.createdAt, "en")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {user.role === "admin" && <ExportForm />}
    </section>
  );
}

/** Plan §5 "Invoice details export": a CSV for the broker's accounting software. */
function ExportForm() {
  return (
    <form
      action="/admin/export/invoice-details"
      method="post"
      className="max-w-3xl space-y-3 rounded-md border border-line bg-surface p-6"
    >
      <h2 className="text-heading-s">Export invoice details</h2>
      <p className="text-body-s text-ink-muted">
        A CSV of every customer with complete invoice details. Locking them means that from then on
        only staff can change a customer&apos;s details, as after the first invoice.
      </p>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="onlyNew" defaultChecked /> Only customers not exported before
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="lock" /> Lock the exported customers&apos; details
      </label>
      <Button variant="outline">Download CSV</Button>
    </form>
  );
}
