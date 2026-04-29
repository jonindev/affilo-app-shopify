import { beforeEach, describe, expect, it, vi } from "vitest";

const billReferralAppUsageMock = vi.fn(async () => {});

vi.mock("../../app/server/referral-usage-billing.server", () => {
  return {
    billReferralAppUsage: billReferralAppUsageMock,
  };
});

describe("referral usage queue", () => {
  beforeEach(() => {
    billReferralAppUsageMock.mockClear();
    delete process.env.REDIS_URL;
  });

  it("falls back to in-process scheduling when REDIS_URL is missing", async () => {
    const { enqueueReferralAppUsage } = await import(
      "../../app/server/referral-usage-queue.server"
    );
    await enqueueReferralAppUsage("evt-1");

    expect(billReferralAppUsageMock).toHaveBeenCalledTimes(1);
    expect(billReferralAppUsageMock).toHaveBeenCalledWith("evt-1");
  });
});
