import { z } from "zod";

export const attributionSchema = z.object({
  shopDomain: z.string().min(1).toLowerCase(),
  clientId: z.string().min(1),
  affiliateId: z.string().min(1),
});

export const conversionPayloadSchema = z
  .object({
    shopDomain: z.string().min(1).toLowerCase(),
    orderId: z.string().min(1),
    totalAmount: z.coerce.number().positive(),
    affiliateId: z.string().min(1).optional(),
    clientId: z.string().min(1).optional(),
    happenedAt: z.string().optional(),
  })
  .refine((d) => Boolean(d.affiliateId?.trim()) || Boolean(d.clientId?.trim()), {
    message: "affiliateId or clientId is required",
  });
