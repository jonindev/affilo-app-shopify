import prisma from "./db.server";
import { USAGE_CAPPED_AMOUNT, USAGE_PLAN } from "./shopify.server";
import type { authenticate } from "./shopify.server";

function extractUsageLineItemId(subscription: {
  lineItems?: Array<{
    id: string;
    plan: { pricingDetails: unknown };
  }>;
} | null): string | null {
  if (!subscription?.lineItems) return null;
  for (const lineItem of subscription.lineItems) {
    const details = lineItem.plan?.pricingDetails;
    if (details && typeof details === "object" && "balanceUsed" in details) {
      return lineItem.id;
    }
  }
  return null;
}

type EnsureBillingArgs = {
  billing: Awaited<ReturnType<typeof authenticate.admin>>["billing"];
  shop: string;
  accessToken: string;
};

export async function ensureShopBilling({
  billing,
  shop,
  accessToken,
}: EnsureBillingArgs) {
  const isTestStore = process.env.NODE_ENV !== "production";
  const shouldBypassBillingFailureInDev =
    process.env.BILLING_STRICT_MODE !== "true";

  // In local development we skip the live billing handshake entirely unless
  // strict mode is enabled, keeping admin routes (e.g. pixel settings) usable.
  if (isTestStore && shouldBypassBillingFailureInDev) {
    await prisma.shop.upsert({
      where: { shopifyDomain: shop },
      update: {
        accessToken,
        billingActive: false,
        planName: USAGE_PLAN,
        subscriptionId: null,
        usageLineItemId: null,
        cappedAmount: USAGE_CAPPED_AMOUNT,
        isActive: true,
      },
      create: {
        shopifyDomain: shop,
        accessToken,
        billingActive: false,
        planName: USAGE_PLAN,
        subscriptionId: null,
        usageLineItemId: null,
        cappedAmount: USAGE_CAPPED_AMOUNT,
        currentUsage: 0,
        isActive: true,
      },
    });
    return;
  }

  let billingCheck:
    | Awaited<ReturnType<typeof billing.require>>
    | undefined;

  try {
    billingCheck = await billing.require({
      plans: [USAGE_PLAN],
      isTest: isTestStore,
      onFailure: async () =>
        billing.request({
          plan: USAGE_PLAN,
          isTest: isTestStore,
        }),
    });
  } catch (error) {
    if (!isTestStore || !shouldBypassBillingFailureInDev) {
      throw error;
    }

    // In local development we keep the app usable if the billing flow is not available yet.
    await prisma.shop.upsert({
      where: { shopifyDomain: shop },
      update: {
        accessToken,
        billingActive: false,
        planName: USAGE_PLAN,
        subscriptionId: null,
        usageLineItemId: null,
        cappedAmount: USAGE_CAPPED_AMOUNT,
        isActive: true,
      },
      create: {
        shopifyDomain: shop,
        accessToken,
        billingActive: false,
        planName: USAGE_PLAN,
        subscriptionId: null,
        usageLineItemId: null,
        cappedAmount: USAGE_CAPPED_AMOUNT,
        currentUsage: 0,
        isActive: true,
      },
    });

    console.warn("Billing flow unavailable in dev mode:", error);
    return;
  }

  const activeSubscription = billingCheck.appSubscriptions[0];
  const usageLineItemId = extractUsageLineItemId(activeSubscription ?? null);

  await prisma.shop.upsert({
    where: { shopifyDomain: shop },
    update: {
      accessToken,
      billingActive: true,
      planName: activeSubscription?.name ?? USAGE_PLAN,
      subscriptionId: activeSubscription?.id ?? null,
      usageLineItemId,
      cappedAmount: USAGE_CAPPED_AMOUNT,
      isActive: true,
    },
    create: {
      shopifyDomain: shop,
      accessToken,
      billingActive: true,
      planName: activeSubscription?.name ?? USAGE_PLAN,
      subscriptionId: activeSubscription?.id ?? null,
      usageLineItemId,
      cappedAmount: USAGE_CAPPED_AMOUNT,
      currentUsage: 0,
      isActive: true,
    },
  });
}
