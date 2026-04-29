import { describe, expect, it } from "vitest";
import {
  connectPixelSchema,
  createAffiliateSchema,
  deleteAffiliateSchema,
  disconnectPixelSchema,
  updateAffiliateSchema,
} from "../../../app/server/validation/admin-action-schemas.server";

describe("admin action schemas", () => {
  it("validates affiliate creation payload", () => {
    const parsed = createAffiliateSchema.safeParse({
      name: "Alice",
      uniqueIdentifier: "ALICE_01",
      commissionPercentage: "15",
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.commissionPercentage).toBe(15);
    }
  });

  it("rejects blank affiliate id in delete intent", () => {
    const parsed = deleteAffiliateSchema.safeParse({ affiliateId: "   " });
    expect(parsed.success).toBe(false);
  });

  it("rejects out-of-range commission in update intent", () => {
    const parsed = updateAffiliateSchema.safeParse({
      affiliateId: "aff-1",
      name: "Alice",
      commissionPercentage: "120",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects non-https backend URL for pixel connection", () => {
    const parsed = connectPixelSchema.safeParse({
      backendUrl: "http://example.com",
      shopDomain: "my-store.myshopify.com",
      pixelId: "",
    });
    expect(parsed.success).toBe(false);
  });

  it("validates disconnect intent", () => {
    const parsed = disconnectPixelSchema.safeParse({ pixelId: "gid://pixel/1" });
    expect(parsed.success).toBe(true);
  });
});
