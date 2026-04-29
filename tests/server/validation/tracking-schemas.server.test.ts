import { describe, expect, it } from "vitest";
import {
  attributionSchema,
  conversionPayloadSchema,
} from "../../../app/server/validation/tracking-schemas.server";

describe("tracking schemas", () => {
  it("accepts a valid attribution payload", () => {
    const parsed = attributionSchema.safeParse({
      shopDomain: "My-Shop.myshopify.com",
      clientId: "cid-1",
      affiliateId: "AFF-001",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.shopDomain).toBe("my-shop.myshopify.com");
    }
  });

  it("rejects conversion payload without affiliateId and clientId", () => {
    const parsed = conversionPayloadSchema.safeParse({
      shopDomain: "store.myshopify.com",
      orderId: "1001",
      totalAmount: "75.50",
    });

    expect(parsed.success).toBe(false);
  });

  it("accepts valid conversion payload with clientId fallback", () => {
    const parsed = conversionPayloadSchema.safeParse({
      shopDomain: "store.myshopify.com",
      orderId: "1002",
      totalAmount: "75.50",
      clientId: "cid-2",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.totalAmount).toBe(75.5);
    }
  });
});
