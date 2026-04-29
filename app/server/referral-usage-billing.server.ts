import prisma from "../db.server";
import { shopifyAdminGraphql } from "./shopify-admin-graphql.server";

const CREATE_USAGE_RECORD = `#graphql
mutation AppUsageRecordCreate(
  $description: String!
  $price: MoneyInput!
  $subscriptionLineItemId: ID!
  $idempotencyKey: String
) {
  appUsageRecordCreate(
    description: $description
    price: $price
    subscriptionLineItemId: $subscriptionLineItemId
    idempotencyKey: $idempotencyKey
  ) {
    userErrors {
      field
      message
    }
    appUsageRecord {
      id
      price {
        amount
        currencyCode
      }
    }
  }
}
`;

type CreateUsageData = {
  appUsageRecordCreate?: {
    userErrors: Array<{ field?: string[] | null; message: string }>;
    appUsageRecord?: { id: string } | null;
  };
};

function summarizeUserErrors(
  errors: Array<{ message: string }>,
): string {
  return errors.map((e) => e.message).join("; ");
}

/**
 * Charges the app's usage-based subscription for the 5% appCommission on a referral.
 * Idempotent via Shopify idempotencyKey + local status guard.
 */
export async function billReferralAppUsage(referralEventId: string): Promise<void> {
  const event = await prisma.referralEvent.findUnique({
    where: { id: referralEventId },
    include: { shop: true },
  });

  if (!event) return;
  if (event.status !== "PENDING") return;

  const shop = event.shop;
  if (!shop.billingActive || !shop.usageLineItemId) {
    console.info(
      "[billing:usage] skip (billing inactive or missing usage line item)",
      JSON.stringify({
        shop: shop.shopifyDomain,
        referralEventId,
        billingActive: shop.billingActive,
      }),
    );
    return;
  }

  const amount = Number(event.appCommission.toFixed(2));
  if (amount <= 0) {
    await prisma.referralEvent.update({
      where: { id: referralEventId },
      data: {
        status: "PROCESSED",
        billingError: null,
      },
    });
    return;
  }

  const nextUsage = Number((shop.currentUsage + amount).toFixed(2));
  if (nextUsage > shop.cappedAmount + 0.0001) {
    await prisma.referralEvent.update({
      where: { id: referralEventId },
      data: {
        status: "FAILED",
        billingError: `Usage would exceed capped amount (${shop.cappedAmount} USD). Current usage: ${shop.currentUsage.toFixed(2)} USD.`,
      },
    });
    console.warn("[billing:usage] capped amount would be exceeded", {
      shop: shop.shopifyDomain,
      referralEventId,
      nextUsage,
      capped: shop.cappedAmount,
    });
    return;
  }

  const idempotencyKey = `referral-${referralEventId}`.slice(0, 255);
  const description = `Affiliate app fee (5%) — order ${event.orderId}`.slice(0, 500);

  const response = await shopifyAdminGraphql<CreateUsageData>(
    shop.shopifyDomain,
    shop.accessToken,
    CREATE_USAGE_RECORD,
    {
      description,
      price: { amount, currencyCode: "USD" },
      subscriptionLineItemId: shop.usageLineItemId,
      idempotencyKey,
    },
  );

  if (response.errors?.length) {
    const msg = response.errors.map((e) => e.message ?? "GraphQL error").join("; ");
    await prisma.referralEvent.update({
      where: { id: referralEventId },
      data: { status: "FAILED", billingError: msg },
    });
    console.warn("[billing:usage] graphql errors", msg);
    return;
  }

  const payload = response.data?.appUsageRecordCreate;
  const userErrors = payload?.userErrors ?? [];
  if (userErrors.length > 0) {
    const msg = summarizeUserErrors(userErrors);
    await prisma.referralEvent.update({
      where: { id: referralEventId },
      data: { status: "FAILED", billingError: msg },
    });
    console.warn("[billing:usage] userErrors", msg);
    return;
  }

  const recordId = payload?.appUsageRecord?.id;
  if (!recordId) {
    await prisma.referralEvent.update({
      where: { id: referralEventId },
      data: {
        status: "FAILED",
        billingError: "Missing appUsageRecord id in Shopify response.",
      },
    });
    return;
  }

  await prisma.$transaction(async (tx) => {
    const fresh = await tx.referralEvent.findUnique({ where: { id: referralEventId } });
    if (!fresh || fresh.status !== "PENDING") return;

    await tx.referralEvent.update({
      where: { id: referralEventId },
      data: {
        status: "PROCESSED",
        appUsageRecordId: recordId,
        billingError: null,
      },
    });

    await tx.shop.update({
      where: { id: shop.id },
      data: {
        currentUsage: { increment: amount },
      },
    });
  });

  console.info(
    "[billing:usage] recorded",
    JSON.stringify({ shop: shop.shopifyDomain, referralEventId, recordId, amount }),
  );
}
