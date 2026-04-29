import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import prisma from "../db.server";
import { findAffiliateByRefCode } from "../server/affiliate-lookup.server";
import { attributionSchema } from "../server/validation/tracking-schemas.server";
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
  const parsed = attributionSchema.safeParse(payload);

  if (!parsed.success) {
    console.warn("[tracking:attribution] invalid payload", parsed.error.issues);
    return Response.json(
      { error: "Invalid attribution payload", issues: parsed.error.issues },
      { status: 400, headers: corsHeaders },
    );
  }

  const requestOrigin = request.headers.get("origin");
  if (!passesPixelOriginCheck(requestOrigin)) {
    console.warn("[tracking:attribution] blocked origin", requestOrigin);
    return Response.json(
      { accepted: false, reason: "Untrusted request origin" },
      { status: 403, headers: corsHeaders },
    );
  }

  const { affiliateId, clientId, shopDomain } = parsed.data;
  const normalizedDomain = shopDomain.trim().toLowerCase();

  const shop = await prisma.shop.findUnique({
    where: { shopifyDomain: normalizedDomain },
  });

  if (!shop) {
    console.warn("[tracking:attribution] unknown shop", normalizedDomain);
    return Response.json(
      { accepted: false, reason: "Unknown shop domain" },
      { status: 404, headers: corsHeaders },
    );
  }

  const affiliate = await findAffiliateByRefCode(shop.id, affiliateId);

  if (!affiliate) {
    console.warn(
      "[tracking:attribution] unknown affiliate",
      JSON.stringify({
        ref: affiliateId.trim(),
        shop: normalizedDomain,
        hint:
          "This ref code is not created in the app. Open Affiliates and add an affiliate with this exact ref (unique code), or use ?ref= with a code you already created.",
      }),
    );
    return Response.json(
      { accepted: false, reason: "Unknown affiliate identifier" },
      { status: 404, headers: corsHeaders },
    );
  }

  await prisma.affiliatePixelAttribution.upsert({
    where: {
      shopId_clientId: { shopId: shop.id, clientId },
    },
    create: {
      shopId: shop.id,
      clientId,
      affiliateIdentifier: affiliate.uniqueIdentifier,
    },
    update: {
      affiliateIdentifier: affiliate.uniqueIdentifier,
    },
  });

  console.info(
    "[tracking:attribution] stored",
    JSON.stringify({
      shopDomain: normalizedDomain,
      clientId,
      ref: affiliate.uniqueIdentifier,
    }),
  );
  return Response.json({ accepted: true }, { headers: corsHeaders });
};
