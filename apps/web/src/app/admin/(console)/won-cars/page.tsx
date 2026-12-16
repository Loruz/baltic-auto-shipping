import { adminWonCars, type AdminWonCarRow } from "@bas/bidmanager";
import { AdminNotice } from "@/components/admin/AdminNotice";
import { AdminTabs } from "@/components/admin/AdminTabs";
import { Button } from "@/components/ui/button";
import { bidCarTitle } from "@/lib/catalogue";
import { formatDate, formatMoney } from "@/lib/money";
import { settleWonCarAction } from "@/server/admin-actions";
import { getDb } from "@/server/db";
import { requireStaff } from "@/server/session";

const usd = (cents: number | null) => (cents === null ? "–" : formatMoney(cents, "USD", "en"));

/**
 * Plan §4.5 "Won cars": cars customers won in BidManager. Each one holds the customer's limit until
 * support marks it settled, once the car and everything with it is paid.
 */
export default async function WonCarsPage({ searchParams }: PageProps<"/admin/won-cars">) {
  await requireStaff();
  const { show, error, done } = await searchParams;
  const all = await adminWonCars(getDb().db);
  const open = all.filter((car) => car.status === "unsettled");
  const rows = show === "all" ? all : open;

  return (
    <section className="space-y-4">
      <h1 className="text-heading-l">Won cars</h1>
      <AdminNotice error={error} done={done} />
      <AdminTabs
        tabs={[
          {
            href: "/admin/won-cars",
            label: `Waiting to be settled (${open.length})`,
            active: show !== "all",
          },
          {
            href: "/admin/won-cars?show=all",
            label: `All (${all.length})`,
            active: show === "all",
          },
        ]}
      />
      {rows.length === 0 ? (
        <p className="text-ink-muted">
          {show === "all" ? "No won cars yet." : "No car is waiting to be settled."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-line bg-surface">
          <table className="w-full text-left text-body">
            <thead className="text-label text-ink-muted">
              <tr className="border-b border-line">
                <th className="px-3 py-2 font-normal">Car</th>
                <th className="px-3 py-2 font-normal">Customer</th>
                <th className="px-3 py-2 text-right font-normal">Winning bid</th>
                <th className="px-3 py-2 text-right font-normal">Invoice due</th>
                <th className="px-3 py-2 font-normal">Due date</th>
                <th className="px-3 py-2 font-normal">Status</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((car) => (
                <tr key={car.id} className="border-b border-line last:border-0">
                  <td className="px-3 py-2">
                    <div>{bidCarTitle(car, `${car.provider} lot ${car.lotNumber}`)}</div>
                    <div className="text-body-s text-ink-muted">
                      {car.provider} <span className="font-mono">{car.lotNumber}</span>
                      {car.vin && <span className="font-mono"> · {car.vin}</span>}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div>{car.customerName}</div>
                    <div className="text-body-s text-ink-muted">{car.customerEmail}</div>
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{usd(car.bidUsdCents)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    {car.invoiceOpen ? usd(car.dueUsdCents) : "Paid"}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {car.dueAt ? formatDate(car.dueAt, "en") : "–"}
                  </td>
                  <td className="px-3 py-2">
                    <StatusText car={car} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {car.status === "unsettled" && (
                      <form action={settleWonCarAction}>
                        <input type="hidden" name="wonCarId" value={car.id} />
                        <Button size="sm" variant="outline">
                          Mark settled
                        </Button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function StatusText({ car }: { car: AdminWonCarRow }) {
  if (car.overdue) return <span className="font-semibold text-danger">Invoice overdue</span>;
  const label = {
    unsettled: "Waiting to be settled",
    settled: `Settled${car.settledAt ? ` ${formatDate(car.settledAt, "en")}` : ""}`,
    closed_forfeit: "Closed, deposit forfeited",
    cancelled: "Cancelled by the auction",
  }[car.status];
  return <span>{label}</span>;
}
