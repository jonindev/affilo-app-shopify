import {register} from "@shopify/web-pixels-extension";

register(({ analytics, browser, init, settings }) => {
  const REF_STORAGE_KEY = "affiliate_ref_id";
  const checkoutContext = init.context?.document?.location?.href ?? "";
  const backendUrl = settings.backendUrl;
  const configuredShopDomain =
    typeof settings.shopDomain === "string" ? settings.shopDomain : null;

  const readRefFromUrl = (urlString: string): string | null => {
    try {
      const url = new URL(urlString);
      const ref = url.searchParams.get("ref");
      return ref && ref.trim().length > 0 ? ref.trim() : null;
    } catch {
      return null;
    }
  };

  const getCheckoutData = (event: unknown): Record<string, unknown> => {
    if (typeof event !== "object" || event === null) {
      return {};
    }

    const eventRecord = event as Record<string, unknown>;
    const data = eventRecord.data;

    if (typeof data !== "object" || data === null) {
      return {};
    }

    return data as Record<string, unknown>;
  };

  const asString = (value: unknown): string | null => {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    return null;
  };

  const asRecord = (value: unknown): Record<string, unknown> | null => {
    if (typeof value === "object" && value !== null) {
      return value as Record<string, unknown>;
    }
    return null;
  };

  const postAttribution = async (
    clientId: string,
    affiliateId: string,
  ): Promise<void> => {
    if (typeof backendUrl !== "string" || backendUrl.trim().length === 0) {
      return;
    }
    const shopDomain =
      configuredShopDomain ?? init.context.document.location.hostname;
    const base = backendUrl.replace(/\/$/, "");
    await fetch(`${base}/api/tracking/attribution`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shopDomain,
        clientId,
        affiliateId,
      }),
      keepalive: true,
    }).catch((error) => {
      console.error("Affiliate pixel attribution request failed", error);
    });
  };

  analytics.subscribe("page_viewed", async (event) => {
    const refFromEvent = readRefFromUrl(
      event.context?.document?.location?.href ?? checkoutContext,
    );

    const clientId =
      typeof (event as { clientId?: unknown }).clientId === "string"
        ? (event as { clientId: string }).clientId
        : null;

    if (refFromEvent && clientId) {
      await postAttribution(clientId, refFromEvent);
    }

    if (!refFromEvent) return;
    await browser.localStorage.setItem(REF_STORAGE_KEY, refFromEvent);
  });

  analytics.subscribe("checkout_completed", async (event) => {
    if (typeof backendUrl !== "string" || backendUrl.trim().length === 0) {
      return;
    }

    const affiliateFromStorage =
      await browser.localStorage.getItem(REF_STORAGE_KEY);
    const clientId =
      typeof (event as { clientId?: unknown }).clientId === "string"
        ? (event as { clientId: string }).clientId
        : null;

    if (!affiliateFromStorage?.trim() && !clientId) return;

    const data = getCheckoutData(event);
    const checkout = asRecord(data.checkout) ?? {};
    const order = asRecord(checkout["order"]);
    const totalPrice = asRecord(checkout["totalPrice"]);

    const orderId =
      asString(order?.["id"]) ??
      asString(checkout["orderId"]) ??
      asString(((event as unknown) as Record<string, unknown>)["id"]);

    const totalAmountRaw =
      totalPrice?.["amount"] ?? totalPrice?.["value"] ?? checkout["totalPrice"];

    const totalAmount =
      typeof totalAmountRaw === "number"
        ? totalAmountRaw
        : Number(totalAmountRaw ?? 0);

    if (!orderId || Number.isNaN(totalAmount) || totalAmount <= 0) {
      return;
    }

    await fetch(`${backendUrl.replace(/\/$/, "")}/api/tracking/conversion`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        shopDomain:
          configuredShopDomain ?? init.context.document.location.hostname,
        orderId,
        totalAmount,
        ...(affiliateFromStorage?.trim()
          ? { affiliateId: affiliateFromStorage.trim() }
          : {}),
        ...(clientId ? { clientId } : {}),
        happenedAt: new Date().toISOString(),
      }),
      keepalive: true,
    }).catch((error) => {
      console.error("Affiliate pixel conversion request failed", error);
    });
  });
});
