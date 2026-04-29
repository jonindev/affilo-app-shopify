import type { Affiliate } from "@prisma/client";
import prisma from "../db.server";

/**
 * Resolves ref / uniqueIdentifier to an Affiliate for a shop.
 * Tries exact match first, then ASCII case-insensitive (SQLite has no Prisma `mode: insensitive` here).
 */
export async function findAffiliateByRefCode(
  shopId: string,
  refCode: string,
): Promise<Affiliate | null> {
  const trimmed = refCode.trim();
  if (!trimmed) return null;

  const exact = await prisma.affiliate.findFirst({
    where: { shopId, uniqueIdentifier: trimmed },
  });
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  const candidates = await prisma.affiliate.findMany({
    where: { shopId },
  });
  return candidates.find((a) => a.uniqueIdentifier.toLowerCase() === lower) ?? null;
}
