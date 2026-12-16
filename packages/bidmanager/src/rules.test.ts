import { describe, expect, it } from "vitest";
import { bidStatus, carStatus } from "./accounts.ts";
import { lotLink, signInLink } from "./links.ts";
import { bidLimitsFor, isWantedActive } from "./wanted.ts";

describe("the limits BidManager gets (plan §4.4 Wanted limits)", () => {
  it("caps one lot and all open bids at the available limit, in whole dollars", () => {
    expect(bidLimitsFor(1_234_599, 5)).toEqual({
      perLotAmountLimit: 12_345,
      activeLotsAmountLimit: 12_345,
      activeLotsCountLimit: 5,
    });
  });

  it("leaves the count out when there is no cap, and never goes below zero", () => {
    expect(bidLimitsFor(-50_000, null)).toEqual({ perLotAmountLimit: 0, activeLotsAmountLimit: 0 });
  });

  it("switches the customer off when suspended or with less than a dollar to bid with", () => {
    expect(isWantedActive(false, 100)).toBe(true);
    expect(isWantedActive(false, 99)).toBe(false);
    expect(isWantedActive(true, 1_000_000)).toBe(false);
  });
});

describe("statuses on My bids and cars (plan §4.4, §4.5)", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);

  it("a catalogue lot is active until its sale ends, then not won after 24 hours", () => {
    const bid = { capturedAt: hoursAgo(50) };
    expect(bidStatus({ ...bid, lotStatus: "upcoming", saleAt: hoursAgo(-5) }, now)).toBe("active");
    expect(bidStatus({ ...bid, lotStatus: "sold", saleAt: hoursAgo(5) }, now)).toBe("pending");
    expect(bidStatus({ ...bid, lotStatus: "sold", saleAt: hoursAgo(25) }, now)).toBe("not_won");
  });

  it("a lot outside our catalogue is active for 3 days and not won after 14", () => {
    const outside = { lotStatus: null, saleAt: null };
    expect(bidStatus({ ...outside, capturedAt: hoursAgo(48) }, now)).toBe("active");
    expect(bidStatus({ ...outside, capturedAt: hoursAgo(24 * 5) }, now)).toBe("pending");
    expect(bidStatus({ ...outside, capturedAt: hoursAgo(24 * 15) }, now)).toBe("not_won");
  });

  it("a won car waits to be settled, is overdue past its due date while unpaid", () => {
    const car = { status: "unsettled" as const, invoiceOpen: true };
    expect(carStatus({ ...car, dueAt: hoursAgo(-24) }, now)).toBe("waiting");
    expect(carStatus({ ...car, dueAt: hoursAgo(1) }, now)).toBe("overdue");
    expect(carStatus({ ...car, invoiceOpen: false, dueAt: hoursAgo(1) }, now)).toBe("waiting");
    expect(carStatus({ ...car, status: "settled", dueAt: null }, now)).toBe("settled");
    expect(carStatus({ ...car, status: "cancelled", dueAt: null }, now)).toBe("closed");
  });
});

describe("deep links (plan §4.4)", () => {
  it("fills the sign-in and lot templates", () => {
    expect(signInLink("https://bidmanager.io/app/login/{code}", "7Q4K-M2XD")).toBe(
      "https://bidmanager.io/app/login/7Q4K-M2XD",
    );
    expect(
      lotLink("https://bidmanager.io/app/lot/{provider}/USA/{lotNumber}", "copart", "73743486"),
    ).toBe("https://bidmanager.io/app/lot/COPART/USA/73743486");
    expect(lotLink("/fake/bidmanager/lot/{provider}/USA/{lotNumber}", "iaai", "46128091")).toBe(
      "/fake/bidmanager/lot/IAAI/USA/46128091",
    );
  });
});
