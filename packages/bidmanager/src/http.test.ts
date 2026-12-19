import { describe, expect, it } from "vitest";
import { BidManagerHttpError, BidManagerHttpProvider, RequestPacer } from "./http.ts";

/** A fetch stand-in that records requests and answers from a queue. */
function fakeFetch(
  ...responses: { status?: number; body: unknown; headers?: Record<string, string> }[]
) {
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
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: next.headers,
    });
  }) as typeof fetch;
  return { impl, calls };
}

const limits = {
  perLotAmountLimit: null,
  activeLotsAmountLimit: 10_000,
  activeLotsCountLimit: null,
};

/** No pacing and no real waits in these tests; `waits` records what the client asked for. */
function api(fetchImpl: typeof fetch, key = "k", baseUrl = "https://bm.test") {
  const waits: number[] = [];
  const provider = new BidManagerHttpProvider(
    key,
    baseUrl,
    fetchImpl,
    { take: async () => {} },
    async (ms) => void waits.push(ms),
  );
  return Object.assign(provider, { waits });
}

describe("BidManagerHttpProvider", () => {
  it("creates a customer with the switch and limits, and returns its ID and code", async () => {
    const { impl, calls } = fakeFetch({
      status: 201,
      body: { customer: { _id: "c1", code: "7S2CKX3R", email: "t@demo.invalid" } },
    });
    const customer = await api(impl, "key-1", "https://bm.test/api").createCustomer({
      name: "Tomas Mažeika",
      email: "t@demo.invalid",
      phoneNumber: "+37061234567",
      address: "Savanorių pr. 1, LT-44146 Kaunas, LT",
      active: true,
      bidLimits: limits,
    });
    expect(customer).toEqual({ id: "c1", code: "7S2CKX3R", email: "t@demo.invalid" });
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

  it("finds a customer by ID or login code across pages", async () => {
    const { impl, calls } = fakeFetch(
      {
        body: {
          customers: [{ _id: "a", code: "AAAA1111", email: "t@demo.invalid" }],
          pagination: { hasNextPage: true },
        },
      },
      {
        body: {
          customers: [{ _id: "b", code: "7S2CKX3R", email: "t@demo.invalid" }],
          pagination: { hasNextPage: false },
        },
      },
    );
    // Staff may type the code in lower case; an email is never a match.
    expect(await api(impl).findCustomer(" 7s2ckx3r ")).toMatchObject({ id: "b" });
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
    const { items } = await api(impl).listInvoices("2026-12-01", 1);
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
    await expect(
      api(impl, "bad").updateCustomer("c1", { active: false, bidLimits: limits }),
    ).rejects.toSatisfy((error) => error instanceof BidManagerHttpError && error.status === 401);
  });

  it("waits and tries again after HTTP 429, then gives up after three tries", async () => {
    const tooMany = { status: 429, body: { message: "Too Many Requests" } };
    const { impl, calls } = fakeFetch({ ...tooMany, headers: { "retry-after": "7" } }, tooMany, {
      body: {},
    });
    const client = api(impl);
    await client.updateCustomer("c1", { active: true, bidLimits: limits });
    expect(calls).toHaveLength(3);
    expect(client.waits).toEqual([7_000, 15_000]);

    const stuck = fakeFetch(tooMany, tooMany, tooMany, { body: {} });
    await expect(
      api(stuck.impl).updateCustomer("c1", { active: true, bidLimits: limits }),
    ).rejects.toSatisfy((error) => error instanceof BidManagerHttpError && error.status === 429);
    expect(stuck.calls).toHaveLength(3);
  });
});

describe("RequestPacer", () => {
  it("spaces requests evenly at the rate limit", async () => {
    let now = 1_000_000;
    const waits: number[] = [];
    const pacer = new RequestPacer(
      50,
      () => now,
      async (ms) => void waits.push(ms),
    );
    await Promise.all([pacer.take(), pacer.take(), pacer.take()]);
    expect(waits).toEqual([1_200, 2_400]);
    // After a quiet spell, the next request goes at once.
    now += 60_000;
    await pacer.take();
    expect(waits).toHaveLength(2);
  });
});
