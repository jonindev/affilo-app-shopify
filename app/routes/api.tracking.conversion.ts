import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { findAffiliateByRefCode } from "../server/affiliate-lookup.server";
import { enqueueReferralAppUsage } from "../server/referral-usage-queue.server";
import { conversionPayloadSchema } from "../server/validation/tracking-schemas.server";
import { passesPixelOriginCheck } from "../utils/tracking-pixel-origin.server";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  return Response.json(
    { error: "Method not allowed" },
    { status: 405, headers: corsHeaders },
  );
};

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: corsHeaders },
    );
  }

  const payload = await request.json().catch(() => null);
  const parsed = conversionPayloadSchema.safeParse(payload);

  if (!parsed.success) {
    console.warn("[tracking:conversion] invalid payload", parsed.error.issues);
    return Response.json(
      { error: "Invalid conversion payload", issues: parsed.error.issues },
      { status: 400, headers: corsHeaders },
    );
  }

  const { orderId, shopDomain, totalAmount } = parsed.data;
  let affiliateCode =
    parsed.data.affiliateId?.trim() && parsed.data.affiliateId.trim().length > 0
      ? parsed.data.affiliateId.trim()
      : null;
  const clientId =
    parsed.data.clientId?.trim() && parsed.data.clientId.trim().length > 0
      ? parsed.data.clientId.trim()
      : null;

  const normalizedDomain = shopDomain.trim().toLowerCase();
  const requestOrigin = request.headers.get("origin");

  if (!passesPixelOriginCheck(requestOrigin)) {
    console.warn("[tracking:conversion] blocked origin", requestOrigin);
    return Response.json(
      { accepted: false, reason: "Untrusted request origin" },
      { status: 403, headers: corsHeaders },
    );
  }

  const shop = await prisma.shop.findUnique({
    where: { shopifyDomain: normalizedDomain },
  });

  if (!shop) {
    console.warn("[tracking:conversion] unknown shop", normalizedDomain);
    return Response.json(
      { accepted: false, reason: "Unknown shop domain" },
      { status: 404, headers: corsHeaders },
    );
  }

  if (!affiliateCode && clientId) {
    const touch = await prisma.affiliatePixelAttribution.findUnique({
      where: {
        shopId_clientId: { shopId: shop.id, clientId },
      },
    });
    if (touch) {
      affiliateCode = touch.affiliateIdentifier;
    }
  }

  if (!affiliateCode) {
    console.warn(
      "[tracking:conversion] missing attribution",
      JSON.stringify({ shopDomain: normalizedDomain, clientId }),
    );
    return Response.json(
      {
        accepted: false,
        reason: "Missing affiliate attribution (ref on storefront or prior page_view)",
      },
      { status: 400, headers: corsHeaders },
    );
  }

  const affiliate = await findAffiliateByRefCode(shop.id, affiliateCode);

  if (!affiliate) {
    console.warn(
      "[tracking:conversion] unknown affiliate",
      JSON.stringify({
        ref: affiliateCode,
        shop: normalizedDomain,
        hint:
          "No affiliate exists with this ref code. In the app, Affiliates tab, create an affiliate with unique code matching your ?ref= (e.g. TATI-1) before testing checkout.",
      }),
    );
    return Response.json(
      { accepted: false, reason: "Unknown affiliate identifier" },
      { status: 404, headers: corsHeaders },
    );
  }

  const existingEvent = await prisma.referralEvent.findUnique({
    where: { orderId },
  });

  if (existingEvent) {
    console.info(
      "[tracking:conversion] idempotent hit",
      JSON.stringify({ orderId, referralEventId: existingEvent.id }),
    );
    if (existingEvent.status === "PENDING") {
      try {
        await enqueueReferralAppUsage(existingEvent.id);
      } catch (err) {
        console.error(
          "[tracking:conversion] billing retry failed (idempotent)",
          existingEvent.id,
          err,
        );
      }
    }
    return Response.json(
      {
        accepted: true,
        idempotent: true,
        referralEventId: existingEvent.id,
      },
      { headers: corsHeaders },
    );
  }

  const appCommission = Number((totalAmount * 0.05).toFixed(2));
  const affiliateCommission = Number(
    ((totalAmount * affiliate.commissionPercentage) / 100).toFixed(2),
  );

  const referralEvent = await prisma.referralEvent.create({
    data: {
      affiliateId: affiliate.id,
      orderId,
      totalAmount,
      appCommission,
      affiliateCommission,
      status: "PENDING",
      shopId: shop.id,
    },
  });

  try {
    await enqueueReferralAppUsage(referralEvent.id);
  } catch (err) {
    console.error(
      "[tracking:conversion] billing failed (event remains PENDING)",
      referralEvent.id,
      err,
    );
  }

  return Response.json(
    {
      accepted: true,
      idempotent: false,
      referralEventId: referralEvent.id,
    },
    { headers: corsHeaders },
  );
};
