import { z } from "zod";

export const createAffiliateSchema = z.object({
  name: z.string().min(2, "Name must have at least 2 characters"),
  uniqueIdentifier: z
    .string()
    .min(2, "Identifier must have at least 2 characters")
    .regex(/^[A-Za-z0-9_-]+$/, "Use only letters, numbers, - or _"),
  commissionPercentage: z.coerce
    .number()
    .min(0, "Commission must be at least 0")
    .max(100, "Commission must be 100 or less"),
});

export const deleteAffiliateSchema = z.object({
  affiliateId: z.string().trim().min(1, "Missing affiliate id."),
});

export const updateAffiliateSchema = z.object({
  affiliateId: z.string().trim().min(1, "Missing affiliate id."),
  name: z.string().trim().min(2, "Name must have at least 2 characters."),
  commissionPercentage: z
    .preprocess(
      (value) => String(value ?? "").trim(),
      z
        .string()
        .min(1, "Commission is required.")
        .refine((value) => !Number.isNaN(Number(value)), {
          message: "Commission is required.",
        }),
    )
    .transform((value) => Number(value))
    .refine((value) => value >= 0 && value <= 100, {
      message: "Commission must be between 0 and 100.",
    }),
});

export const disconnectPixelSchema = z.object({
  pixelId: z.string().trim().min(1, "No pixel ID found to disconnect."),
});

export const connectPixelSchema = z.object({
  backendUrl: z
    .string()
    .trim()
    .url("backendUrl must be a valid URL.")
    .refine((value) => value.startsWith("https://"), {
      message: "backendUrl must start with https://.",
    }),
  shopDomain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, {
      message: "shopDomain is invalid for this store.",
    }),
  pixelId: z.string().trim().optional().default(""),
});
