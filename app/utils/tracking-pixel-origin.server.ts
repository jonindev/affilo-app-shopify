/**
 * Web Pixel fetch() from the storefront uses *.myshopify.com; checkout uses
 * checkout.shopify.com / shop.app. Same browser localStorage is not shared
 * across those origins, so server routes that accept pixel POSTs must allow
 * these Origins (see .cursorrules: input validation, secure defaults).
 */
export function isAllowedShopifyPixelOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    const h = hostname.toLowerCase();
    if (h.endsWith(".myshopify.com")) return true;
    if (h === "checkout.shopify.com") return true;
    if (h === "shop.app") return true;
    return false;
  } catch {
    return false;
  }
}

export function passesPixelOriginCheck(requestOrigin: string | null): boolean {
  if (!requestOrigin) return true;
  const appUrl = process.env.SHOPIFY_APP_URL;
  if (appUrl) {
    try {
      if (new URL(appUrl).origin === requestOrigin) return true;
    } catch {
      // misconfigured env — fall through to Shopify host checks only
    }
  }
  return isAllowedShopifyPixelOrigin(requestOrigin);
}
