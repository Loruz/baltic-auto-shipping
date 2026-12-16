import { describe, expect, it } from "vitest";
import { BidManagerHttpError, BidManagerHttpProvider } from "./http.ts";

/** A fetch stand-in that records requests and answers from a queue. */
function fakeFetch(...responses: { status?: number; body: unknown }[]) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] =
    [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      method: init.method ?? "GET",
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses.shift() ?? { body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  }) as typeof fetch;
  return { impl, calls };
}

const limits = {
  perLotAmountLimit: 10_000,
  activeLotsAmountLimit: 10_000,
  activeLotsCountLimit: 5,
};

describe("BidManagerHttpProvider", () => {
  it("creates a customer with the switch and limits, and returns its ID and code", async () => {
    const { impl, calls } = fakeFetch({
      status: 201,
      body: { customer: { _id: "c1", code: "7Q4K-M2XD", email: "t@demo.invalid" } },
    });
    const api = new BidManagerHttpProvider("key-1", "https://bm.test/api", impl);
    const customer = await api.createCustomer({
      name: "Tomas Mažeika",
      email: "t@demo.invalid",
      phoneNumber: "+37061234567",
      address: "Savanorių pr. 1, LT-44146 Kaunas, LT",
      active: true,
      bidLimits: limits,
    });
    expect(customer).toEqual({ id: "c1", code: "7Q4K-M2XD", email: "t@demo.invalid" });
    expect(calls[0]).toMatchObject({
      url: "https://bm.test/api/customers",
      method: "POST",
      headers: { authorization: "Bearer key-1" },
      body: {
        name: "Tomas Mažeika",
        permissions: { active: true, financialDetails: true },
        bidLimits: limits,
      },
    });
  });

  it("finds a customer by email across pages", async () => {
    const { impl, calls } = fakeFetch(
      {
        body: {
          customers: [{ _id: "a", code: "A", email: "other@demo.invalid" }],
          pagination: { hasNextPage: true },
        },
      },
      {
        body: {
          customers: [{ _id: "b", code: "B", email: "T@Demo.Invalid" }],
          pagination: { hasNextPage: false },
        },
      },
    );
    const api = new BidManagerHttpProvider("k", "https://bm.test", impl);
    expect(await api.findCustomerByEmail("t@demo.invalid")).toMatchObject({ id: "b" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://bm.test/customers?page=1&limit=100",
      "https://bm.test/customers?page=2&limit=100",
    ]);
  });

  it("maps an invoice of a won car", async () => {
    const { impl } = fakeFetch({
      body: {
        invoices: [
          {
            _id: "inv1",
            type: "LOT",
            wonByCustomerId: "c1",
            provider: "COPART",
            providerRegion: "US",
            lotNumber: "68264476",
            vin: "3GKALVEV0KL000001",
            bid: 3400,
            total: 4215,
            due: 4215,
            dueDate: "2026-12-17T00:00:00.000Z",
            open: true,
            canceled: false,
            status: "UNPAID",
            lot: {
              year: 2019,
              make: "GMC",
              model: "Terrain",
              trim: "SLT",
              imageUrl: "https://img/1",
            },
          },
        ],
        pagination: { hasNextPage: false },
      },
    });
    const api = new BidManagerHttpProvider("k", "https://bm.test", impl);
    const { items } = await api.listInvoices("2026-12-01", 1);
    expect(items[0]).toMatchObject({
      id: "inv1",
      wonByCustomerId: "c1",
      title: "2019 GMC Terrain SLT",
      imageUrl: "https://img/1",
      bidUsd: 3400,
      dueAt: new Date("2026-12-17T00:00:00.000Z"),
      open: true,
    });
  });

  it("reports an HTTP error with its status", async () => {
    const { impl } = fakeFetch({ status: 401, body: { statusCode: 401, message: "Unauthorized" } });
    const api = new BidManagerHttpProvider("bad", "https://bm.test", impl);
    await expect(api.updateCustomer("c1", { active: false, bidLimits: limits })).rejects.toSatisfy(
      (error) => error instanceof BidManagerHttpError && error.status === 401,
    );
  });
});
