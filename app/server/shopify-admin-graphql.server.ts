import { apiVersion } from "../shopify.server";

type GraphqlResponse<T> = {
  data?: T;
  errors?: Array<{ message?: string }>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Minimal Admin GraphQL client using the shop offline token.
 * Retries on rate limits (429 / THROTTLED) with exponential backoff.
 */
export async function shopifyAdminGraphql<T>(
  shopDomain: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown>,
  options?: { maxAttempts?: number },
): Promise<GraphqlResponse<T>> {
  const maxAttempts = options?.maxAttempts ?? 4;
  const url = `https://${shopDomain}/admin/api/${apiVersion}/graphql.json`;

  let lastStatus = 0;
  let lastBody = "";

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": accessToken,
      },
      body: JSON.stringify({ query, variables }),
    });

    lastStatus = response.status;
    const text = await response.text();
    lastBody = text;

    if (response.status === 429 || response.status === 503) {
      const retryAfter = Number(response.headers.get("Retry-After") ?? "0");
      const delayMs = Math.max(
        retryAfter * 1000,
        Math.min(8000, 400 * 2 ** attempt),
      );
      console.warn(
        `[shopify-admin] ${response.status} retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxAttempts})`,
      );
      await sleep(delayMs);
      continue;
    }

    let json: GraphqlResponse<T>;
    try {
      json = JSON.parse(text) as GraphqlResponse<T>;
    } catch {
      throw new Error(`Invalid JSON from Shopify Admin API (${response.status})`);
    }

    const throttled = json.errors?.some((e) =>
      String(e.message ?? "").toUpperCase().includes("THROTTLED"),
    );
    if (throttled && attempt < maxAttempts - 1) {
      const delayMs = Math.min(8000, 400 * 2 ** attempt);
      console.warn(
        `[shopify-admin] THROTTLED retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxAttempts})`,
      );
      await sleep(delayMs);
      continue;
    }

    return json;
  }

  throw new Error(
    `Shopify Admin API failed after retries (last HTTP ${lastStatus}): ${lastBody.slice(0, 500)}`,
  );
}
