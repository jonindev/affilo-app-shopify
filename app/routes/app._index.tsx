import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useFetcher, useLoaderData, useSearchParams } from "react-router";
import type { Affiliate, Prisma } from "@prisma/client";
import { useAppBridge } from "@shopify/app-bridge-react";
import {
  AppProvider as PolarisAppProvider,
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  Card,
  EmptyState,
  IndexTable,
  InlineGrid,
  InlineStack,
  Modal,
  Page,
  Pagination,
  Tabs,
  Text,
  TextField,
} from "@shopify/polaris";
import "@shopify/polaris/build/esm/styles.css";
import enTranslations from "@shopify/polaris/locales/en.json";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import prisma from "../db.server";
import {
  connectPixelSchema,
  createAffiliateSchema,
  deleteAffiliateSchema,
  disconnectPixelSchema,
  updateAffiliateSchema,
} from "../server/validation/admin-action-schemas.server";

type ActionData = {
  ok?: boolean;
  intent?: string;
  message?: string;
  fieldErrors?: {
    name?: string;
    uniqueIdentifier?: string;
    commissionPercentage?: string;
  };
};

const CONVERSIONS_PAGE_SIZE = 25;
const CONVERSIONS_FILTER_MIN_LENGTH = 3;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const listUrl = new URL(request.url);
  const orderRaw = (listUrl.searchParams.get("order") ?? "").trim();
  const affiliateRaw = (listUrl.searchParams.get("affiliate") ?? "").trim();
  const orderQ =
    orderRaw.length >= CONVERSIONS_FILTER_MIN_LENGTH ? orderRaw : "";
  const affiliateQ =
    affiliateRaw.length >= CONVERSIONS_FILTER_MIN_LENGTH ? affiliateRaw : "";
  const pageParam = listUrl.searchParams.get("page");
  let page = Math.max(1, parseInt(pageParam ?? "1", 10) || 1);

  const affqRaw = (listUrl.searchParams.get("affq") ?? "").trim();
  const affq =
    affqRaw.length >= CONVERSIONS_FILTER_MIN_LENGTH ? affqRaw : "";
  const affPageParam = listUrl.searchParams.get("affpage");
  let affPage = Math.max(1, parseInt(affPageParam ?? "1", 10) || 1);
  const isProduction = process.env.NODE_ENV === "production";
  const defaultBackendUrl = process.env.SHOPIFY_APP_URL || "";
  let currentPixel: { id: string; settings: string | null } | null = null;

  try {
    const response = await admin.graphql(
      `#graphql
        query CurrentWebPixel {
          webPixel {
            id
            settings
          }
        }`,
    );
    const json = (await response.json()) as {
      data?: {
        webPixel?: {
          id: string;
          settings: string | null;
        } | null;
      };
    };
    currentPixel = json.data?.webPixel ?? null;
  } catch (error) {
    console.warn("No web pixel yet for this app:", error);
  }

  let configuredBackendUrl = "";

  if (currentPixel?.settings) {
    try {
      const parsed = JSON.parse(currentPixel.settings) as {
        backendUrl?: string;
      };
      configuredBackendUrl = parsed.backendUrl ?? "";
    } catch {
      configuredBackendUrl = "";
    }
  }

  const desiredBackendUrl =
    defaultBackendUrl.trim().length > 0
      ? defaultBackendUrl.trim()
      : configuredBackendUrl.trim();
  const desiredSettings = JSON.stringify({
    backendUrl: desiredBackendUrl,
    shopDomain: session.shop,
  });
  let pixelAutoSyncMessage: string | null = null;

  if (
    isProduction &&
    desiredBackendUrl.startsWith("https://") &&
    session.shop.endsWith(".myshopify.com")
  ) {
    try {
      if (!currentPixel) {
        const createResponse = await admin.graphql(
          `#graphql
            mutation CreateWebPixel($settings: JSON!) {
              webPixelCreate(webPixel: { settings: $settings }) {
                webPixel {
                  id
                  settings
                }
                userErrors {
                  message
                }
              }
            }`,
          { variables: { settings: desiredSettings } },
        );
        const createJson = (await createResponse.json()) as {
          data?: {
            webPixelCreate?: {
              webPixel?: { id: string; settings: string | null } | null;
              userErrors?: Array<{ message: string }>;
            };
          };
        };
        const createErrors = createJson.data?.webPixelCreate?.userErrors ?? [];
        if (createErrors.length > 0) {
          pixelAutoSyncMessage = createErrors[0]?.message ?? "Pixel auto-sync failed.";
        } else {
          currentPixel = createJson.data?.webPixelCreate?.webPixel ?? null;
        }
      } else if (currentPixel.settings !== desiredSettings) {
        const updateResponse = await admin.graphql(
          `#graphql
            mutation UpdateWebPixel($id: ID!, $settings: JSON!) {
              webPixelUpdate(id: $id, webPixel: { settings: $settings }) {
                webPixel {
                  id
                  settings
                }
                userErrors {
                  message
                }
              }
            }`,
          { variables: { id: currentPixel.id, settings: desiredSettings } },
        );
        const updateJson = (await updateResponse.json()) as {
          data?: {
            webPixelUpdate?: {
              webPixel?: { id: string; settings: string | null } | null;
              userErrors?: Array<{ message: string }>;
            };
          };
        };
        const updateErrors = updateJson.data?.webPixelUpdate?.userErrors ?? [];
        if (updateErrors.length > 0) {
          pixelAutoSyncMessage = updateErrors[0]?.message ?? "Pixel auto-sync failed.";
        } else {
          currentPixel = updateJson.data?.webPixelUpdate?.webPixel ?? currentPixel;
        }
      }
    } catch (error) {
      console.warn("Pixel auto-sync in production failed:", error);
      pixelAutoSyncMessage = "Pixel auto-sync failed. Please review app logs.";
    }
  }

  const shop = await prisma.shop.findUnique({
    where: { shopifyDomain: session.shop },
    select: { id: true },
  });

  const shopId = shop?.id ?? null;

  let affiliates: Affiliate[] = [];
  let affiliatesTotal = 0;
  let affiliatesPage = 1;
  let affiliatesTotalPages = 1;
  let affiliatesShopCount = 0;

  if (shopId) {
    affiliatesShopCount = await prisma.affiliate.count({ where: { shopId } });
    const affWhere: Prisma.AffiliateWhereInput = { shopId };
    if (affq.length > 0) {
      affWhere.OR = [
        { name: { contains: affq } },
        { uniqueIdentifier: { contains: affq } },
      ];
    }
    affiliatesTotal = await prisma.affiliate.count({ where: affWhere });
    affiliatesTotalPages = Math.max(
      1,
      Math.ceil(affiliatesTotal / CONVERSIONS_PAGE_SIZE),
    );
    if (affPage > affiliatesTotalPages) {
      affPage = affiliatesTotalPages;
    }
    affiliatesPage = affPage;
    const affSkip = (affiliatesPage - 1) * CONVERSIONS_PAGE_SIZE;
    affiliates = await prisma.affiliate.findMany({
      where: affWhere,
      orderBy: { createdAt: "desc" },
      skip: affSkip,
      take: CONVERSIONS_PAGE_SIZE,
    });
  }

  const aggregate = shopId
    ? await prisma.referralEvent.aggregate({
        where: { shopId },
        _count: { id: true },
        _sum: {
          totalAmount: true,
          appCommission: true,
          affiliateCommission: true,
        },
      })
    : {
        _count: { id: 0 },
        _sum: { totalAmount: 0, appCommission: 0, affiliateCommission: 0 },
      };

  type ConversionsListRow = Prisma.ReferralEventGetPayload<{
    include: {
      affiliate: { select: { name: true; uniqueIdentifier: true } };
    };
  }>;
  let conversions: ConversionsListRow[] = [];
  let conversionsTotal = 0;
  let conversionsPage = 1;
  let conversionsTotalPages = 1;

  if (shopId) {
    const where: Prisma.ReferralEventWhereInput = { shopId };
    if (orderQ.length > 0) {
      where.orderId = { contains: orderQ };
    }
    if (affiliateQ.length > 0) {
      where.affiliate = {
        OR: [
          { name: { contains: affiliateQ } },
          { uniqueIdentifier: { contains: affiliateQ } },
        ],
      };
    }
    conversionsTotal = await prisma.referralEvent.count({ where });
    conversionsTotalPages = Math.max(
      1,
      Math.ceil(conversionsTotal / CONVERSIONS_PAGE_SIZE),
    );
    if (page > conversionsTotalPages) {
      page = conversionsTotalPages;
    }
    conversionsPage = page;
    const skip = (conversionsPage - 1) * CONVERSIONS_PAGE_SIZE;
    conversions = await prisma.referralEvent.findMany({
      where,
      include: {
        affiliate: {
          select: { name: true, uniqueIdentifier: true },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: CONVERSIONS_PAGE_SIZE,
    });
  }

  return {
    isProduction,
    pixelAutoSyncMessage,
    pixelId: currentPixel?.id ?? null,
    effectiveBackendUrl:
      defaultBackendUrl.trim().length > 0
        ? defaultBackendUrl
        : configuredBackendUrl,
    shopDomain: session.shop,
    affiliates,
    affiliatesShopCount,
    affiliatesQuery: {
      search: affq,
      page: affiliatesPage,
      pageSize: CONVERSIONS_PAGE_SIZE,
      total: affiliatesTotal,
      totalPages: affiliatesTotalPages,
    },
    metrics: {
      conversions: aggregate._count.id ?? 0,
      totalAmount: Number((aggregate._sum.totalAmount ?? 0).toFixed(2)),
      appCommission: Number((aggregate._sum.appCommission ?? 0).toFixed(2)),
      affiliateCommission: Number(
        (aggregate._sum.affiliateCommission ?? 0).toFixed(2),
      ),
    },
    conversions: conversions.map((event) => ({
      id: event.id,
      orderId: event.orderId,
      totalAmount: event.totalAmount,
      appCommission: event.appCommission,
      affiliateCommission: event.affiliateCommission,
      status: event.status,
      affiliateName: event.affiliate.name,
      affiliateCode: event.affiliate.uniqueIdentifier,
      createdAt: event.createdAt.toISOString(),
    })),
    conversionsQuery: {
      order: orderQ,
      affiliate: affiliateQ,
      page: conversionsPage,
      pageSize: CONVERSIONS_PAGE_SIZE,
      total: conversionsTotal,
      totalPages: conversionsTotalPages,
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const formData = await request.formData();
  const intent = String(formData.get("intent") ?? "");

  if (intent === "affiliate-create") {
    const commissionRaw = String(
      formData.get("commissionPercentage") ?? "",
    ).trim();
    if (commissionRaw.length === 0) {
      return {
        ok: false,
        intent: "affiliate-create",
        message: "Commission is required.",
        fieldErrors: {
          commissionPercentage: "Commission is required.",
        },
      };
    }

    const parsed = createAffiliateSchema.safeParse({
      name: String(formData.get("name") ?? "").trim(),
      uniqueIdentifier: String(formData.get("uniqueIdentifier") ?? "")
        .trim()
        .toUpperCase(),
      commissionPercentage: commissionRaw,
    });

    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key) fieldErrors[key] = issue.message;
      }
      return {
        ok: false,
        intent: "affiliate-create",
        message: parsed.error.issues[0]?.message ?? "Invalid affiliate form.",
        fieldErrors,
      };
    }

    const shop = await prisma.shop.findUnique({
      where: { shopifyDomain: session.shop },
      select: { id: true },
    });

    if (!shop) {
      return {
        ok: false,
        intent: "affiliate-create",
        message: "Shop record not found. Open the app again and retry.",
      };
    }

    try {
      await prisma.affiliate.create({
        data: {
          name: parsed.data.name,
          uniqueIdentifier: parsed.data.uniqueIdentifier,
          commissionPercentage: parsed.data.commissionPercentage,
          shopId: shop.id,
        },
      });
      return { ok: true, intent: "affiliate-create", message: "Affiliate created." };
    } catch {
      return {
        ok: false,
        intent: "affiliate-create",
        message:
          "Affiliate identifier already exists. Use a different unique code.",
        fieldErrors: {
          uniqueIdentifier: "This code already exists. Use a different code.",
        },
      };
    }
  }

  if (intent === "affiliate-delete") {
    const parsed = deleteAffiliateSchema.safeParse({
      affiliateId: formData.get("affiliateId"),
    });
    if (!parsed.success) {
      return {
        ok: false,
        intent: "affiliate-delete",
        message: parsed.error.issues[0]?.message ?? "Invalid delete request.",
      };
    }
    const { affiliateId } = parsed.data;

    const shop = await prisma.shop.findUnique({
      where: { shopifyDomain: session.shop },
      select: { id: true },
    });

    if (!shop) {
      return { ok: false, intent: "affiliate-delete", message: "Shop record not found." };
    }

    await prisma.affiliate.deleteMany({
      where: { id: affiliateId, shopId: shop.id },
    });
    return { ok: true, intent: "affiliate-delete", message: "Affiliate deleted." };
  }

  if (intent === "affiliate-update") {
    const parsed = updateAffiliateSchema.safeParse({
      affiliateId: formData.get("affiliateId"),
      name: formData.get("name"),
      commissionPercentage: formData.get("commissionPercentage"),
    });
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "");
        if (key) fieldErrors[key] = issue.message;
      }
      return {
        ok: false,
        intent: "affiliate-update",
        message: parsed.error.issues[0]?.message ?? "Invalid update request.",
        fieldErrors,
      };
    }
    const { affiliateId, name, commissionPercentage } = parsed.data;

    const shop = await prisma.shop.findUnique({
      where: { shopifyDomain: session.shop },
      select: { id: true },
    });

    if (!shop) {
      return { ok: false, intent: "affiliate-update", message: "Shop record not found." };
    }

    await prisma.affiliate.updateMany({
      where: { id: affiliateId, shopId: shop.id },
      data: { name, commissionPercentage },
    });

    return { ok: true, intent: "affiliate-update", message: "Affiliate updated." };
  }

  if (intent === "disconnect") {
    const parsed = disconnectPixelSchema.safeParse({
      pixelId: formData.get("pixelId"),
    });
    if (!parsed.success) {
      return {
        ok: false,
        intent: "disconnect",
        message: parsed.error.issues[0]?.message ?? "Invalid disconnect request.",
      };
    }
    const { pixelId } = parsed.data;

    const response = await admin.graphql(
      `#graphql
        mutation DeleteWebPixel($id: ID!) {
          webPixelDelete(id: $id) {
            deletedWebPixelId
            userErrors {
              message
            }
          }
        }`,
      { variables: { id: pixelId } },
    );
    const json = (await response.json()) as {
      data?: {
        webPixelDelete?: {
          userErrors?: Array<{ message: string }>;
        };
      };
    };
    const errors = json.data?.webPixelDelete?.userErrors ?? [];
    if (errors.length > 0) {
      return { ok: false, intent: "disconnect", message: errors[0]?.message ?? "Disconnect failed." };
    }
    return { ok: true, intent: "disconnect", message: "Pixel disconnected." };
  }

  const parsedConnect = connectPixelSchema.safeParse({
    backendUrl: formData.get("backendUrl"),
    shopDomain: formData.get("shopDomain"),
    pixelId: formData.get("pixelId"),
  });
  if (!parsedConnect.success) {
    return {
      ok: false,
      intent: "connect",
      message: parsedConnect.error.issues[0]?.message ?? "Invalid connect request.",
    };
  }
  const { backendUrl, shopDomain, pixelId: currentPixelId } = parsedConnect.data;

  const settings = JSON.stringify({ backendUrl, shopDomain });

  if (currentPixelId) {
    const response = await admin.graphql(
      `#graphql
        mutation UpdateWebPixel($id: ID!, $settings: JSON!) {
          webPixelUpdate(id: $id, webPixel: { settings: $settings }) {
            webPixel {
              id
            }
            userErrors {
              message
            }
          }
        }`,
      { variables: { id: currentPixelId, settings } },
    );
    const json = (await response.json()) as {
      data?: {
        webPixelUpdate?: {
          userErrors?: Array<{ message: string }>;
        };
      };
    };
    const errors = json.data?.webPixelUpdate?.userErrors ?? [];
    if (errors.length > 0) {
      return { ok: false, intent: "connect", message: errors[0]?.message ?? "Update failed." };
    }
    return { ok: true, intent: "connect", message: "Pixel updated and connected." };
  }

  const response = await admin.graphql(
    `#graphql
      mutation CreateWebPixel($settings: JSON!) {
        webPixelCreate(webPixel: { settings: $settings }) {
          webPixel {
            id
          }
          userErrors {
            message
          }
        }
      }`,
    { variables: { settings } },
  );
  const json = (await response.json()) as {
    data?: {
      webPixelCreate?: {
        userErrors?: Array<{ message: string }>;
      };
    };
  };
  const errors = json.data?.webPixelCreate?.userErrors ?? [];
  if (errors.length > 0) {
    return { ok: false, intent: "connect", message: errors[0]?.message ?? "Create failed." };
  }

  return {
    ok: true,
    intent: "connect",
    message: "Pixel connected.",
  };
};

function statusTone(status: string): "success" | "attention" | "critical" {
  if (status === "PROCESSED") return "success";
  if (status === "PENDING") return "attention";
  return "critical";
}

export default function Index() {
  const {
    isProduction,
    pixelAutoSyncMessage,
    pixelId,
    effectiveBackendUrl,
    shopDomain,
    affiliates,
    affiliatesShopCount,
    affiliatesQuery,
    metrics,
    conversions,
    conversionsQuery,
  } =
    useLoaderData<typeof loader>();
  const [searchParams, setSearchParams] = useSearchParams();
  const fetcher = useFetcher<ActionData>();
  const shopify = useAppBridge();
  const isSubmitting = fetcher.state === "submitting";

  const [orderSearchInput, setOrderSearchInput] = useState(
    () => searchParams.get("order") ?? "",
  );
  const [affiliateSearchInput, setAffiliateSearchInput] = useState(
    () => searchParams.get("affiliate") ?? "",
  );

  useEffect(() => {
    const ot = orderSearchInput.trim();
    const at = affiliateSearchInput.trim();
    const o = ot.length >= CONVERSIONS_FILTER_MIN_LENGTH ? ot : "";
    const a = at.length >= CONVERSIONS_FILTER_MIN_LENGTH ? at : "";
    const curO = (searchParams.get("order") ?? "").trim();
    const curA = (searchParams.get("affiliate") ?? "").trim();
    if (o === curO && a === curA) return;
    const next = new URLSearchParams(searchParams);
    if (o) next.set("order", o);
    else next.delete("order");
    if (a) next.set("affiliate", a);
    else next.delete("affiliate");
    next.set("page", "1");
    setSearchParams(next, { preventScrollReset: true });
  }, [orderSearchInput, affiliateSearchInput, searchParams, setSearchParams]);

  const clearConversionFilters = useCallback(() => {
    setOrderSearchInput("");
    setAffiliateSearchInput("");
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("order");
        next.delete("affiliate");
        next.delete("page");
        return next;
      },
      { preventScrollReset: true },
    );
  }, [setSearchParams]);

  const conversionsTableHelpers = useMemo(() => {
    const rangeStart =
      conversionsQuery.total === 0
        ? 0
        : (conversionsQuery.page - 1) * conversionsQuery.pageSize + 1;
    const rangeEnd = Math.min(
      conversionsQuery.page * conversionsQuery.pageSize,
      conversionsQuery.total,
    );
    const goToPage = (nextPage: number) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const ot = orderSearchInput.trim();
          const at = affiliateSearchInput.trim();
          if (ot.length >= CONVERSIONS_FILTER_MIN_LENGTH) next.set("order", ot);
          else next.delete("order");
          if (at.length >= CONVERSIONS_FILTER_MIN_LENGTH)
            next.set("affiliate", at);
          else next.delete("affiliate");
          next.set("page", String(nextPage));
          return next;
        },
        { preventScrollReset: true },
      );
    };
    return { rangeStart, rangeEnd, goToPage };
  }, [orderSearchInput, affiliateSearchInput, conversionsQuery, setSearchParams]);

  const [affiliateListSearchInput, setAffiliateListSearchInput] = useState(
    () => searchParams.get("affq") ?? "",
  );

  useEffect(() => {
    const t = affiliateListSearchInput.trim();
    const q = t.length >= CONVERSIONS_FILTER_MIN_LENGTH ? t : "";
    const cur = (searchParams.get("affq") ?? "").trim();
    if (q === cur) return;
    const next = new URLSearchParams(searchParams);
    if (q) next.set("affq", q);
    else next.delete("affq");
    next.set("affpage", "1");
    setSearchParams(next, { preventScrollReset: true });
  }, [affiliateListSearchInput, searchParams, setSearchParams]);

  const clearAffiliateListFilters = useCallback(() => {
    setAffiliateListSearchInput("");
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("affq");
        next.delete("affpage");
        return next;
      },
      { preventScrollReset: true },
    );
  }, [setSearchParams]);

  const affiliatesTableHelpers = useMemo(() => {
    const rangeStart =
      affiliatesQuery.total === 0
        ? 0
        : (affiliatesQuery.page - 1) * affiliatesQuery.pageSize + 1;
    const rangeEnd = Math.min(
      affiliatesQuery.page * affiliatesQuery.pageSize,
      affiliatesQuery.total,
    );
    const goToPage = (nextPage: number) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          const t = affiliateListSearchInput.trim();
          if (t.length >= CONVERSIONS_FILTER_MIN_LENGTH) next.set("affq", t);
          else next.delete("affq");
          next.set("affpage", String(nextPage));
          return next;
        },
        { preventScrollReset: true },
      );
    };
    return { rangeStart, rangeEnd, goToPage };
  }, [affiliateListSearchInput, affiliatesQuery, setSearchParams]);
  const [backendUrlValue, setBackendUrlValue] = useState(effectiveBackendUrl);
  const [nameValue, setNameValue] = useState("");
  const [codeValue, setCodeValue] = useState("");
  const [commissionValue, setCommissionValue] = useState("");
  const [editingAffiliateId, setEditingAffiliateId] = useState<string | null>(null);
  const [editingInitialName, setEditingInitialName] = useState("");
  const [editingInitialCommission, setEditingInitialCommission] = useState("");
  const [editNameValue, setEditNameValue] = useState("");
  const [editCommissionValue, setEditCommissionValue] = useState("");
  const [selectedTab, setSelectedTab] = useState(0);
  const [createFieldErrors, setCreateFieldErrors] = useState<
    NonNullable<ActionData["fieldErrors"]>
  >({});
  const [editFieldErrors, setEditFieldErrors] = useState<
    NonNullable<ActionData["fieldErrors"]>
  >({});
  const [pendingDeleteAffiliate, setPendingDeleteAffiliate] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [confirmDiscardEditOpen, setConfirmDiscardEditOpen] = useState(false);

  const currencyFormatter = useMemo(
    () =>
      new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }),
    [],
  );

  useEffect(() => {
    setBackendUrlValue(effectiveBackendUrl);
  }, [effectiveBackendUrl]);

  useEffect(() => {
    if (fetcher.data?.message) {
      shopify.toast.show(fetcher.data.message);
      if (fetcher.data.ok) {
        if (fetcher.data.intent === "affiliate-create") {
          setNameValue("");
          setCodeValue("");
          setCommissionValue("");
          setCreateFieldErrors({});
        }
        if (fetcher.data.intent === "affiliate-update") {
          setEditingAffiliateId(null);
          setEditFieldErrors({});
        }
        if (fetcher.data.intent === "affiliate-delete") {
          setPendingDeleteAffiliate(null);
        }
      } else {
        if (fetcher.data.intent === "affiliate-create") {
          setCreateFieldErrors(fetcher.data.fieldErrors ?? {});
        }
        if (fetcher.data.intent === "affiliate-update") {
          setEditFieldErrors(fetcher.data.fieldErrors ?? {});
        }
      }
    }
  }, [fetcher.data?.message, shopify]);

  const hasUnsavedEditChanges =
    editingAffiliateId !== null &&
    (editNameValue !== editingInitialName ||
      editCommissionValue !== editingInitialCommission);

  const tabs = [
    {
      id: "dashboard",
      content: "Resumen",
      panelID: "dashboard-panel",
    },
    {
      id: "affiliates",
      content: "Afiliados",
      panelID: "affiliates-panel",
    },
    {
      id: "pixel",
      content: "Pixel",
      panelID: "pixel-panel",
      badge: pixelId ? "Connected" : "Pending",
    },
  ].filter((tab) => !(isProduction && tab.id === "pixel"));

  useEffect(() => {
    if (selectedTab > tabs.length - 1) {
      setSelectedTab(0);
    }
  }, [selectedTab, tabs.length]);

  return (
    <PolarisAppProvider i18n={enTranslations}>
      <Page title="Dashboard">
        <BlockStack gap="500">
        {fetcher.data?.ok === false && fetcher.data?.message ? (
          <Banner tone="critical">{fetcher.data.message}</Banner>
        ) : null}
        {isProduction && pixelAutoSyncMessage ? (
          <Banner tone="warning">{pixelAutoSyncMessage}</Banner>
        ) : null}

          <Tabs
            tabs={tabs}
            selected={selectedTab}
            onSelect={setSelectedTab}
            fitted
          >
            <Box paddingBlockStart="400">
              <div
                style={{
                  background: "var(--p-color-bg-surface-secondary)",
                  border: "1px solid var(--p-color-border)",
                  borderRadius: "12px",
                  padding: "16px",
                }}
              >
              {selectedTab === 0 ? (
                <BlockStack gap="500">
                  <InlineGrid columns={{ xs: 1, md: 2, lg: 4 }} gap="300">
                    <Card>
                      <Text as="p" variant="bodySm" tone="subdued">
                        Conversions
                      </Text>
                      <Text as="p" variant="headingLg">
                        {metrics.conversions}
                      </Text>
                    </Card>
                    <Card>
                      <Text as="p" variant="bodySm" tone="subdued">
                        Total referred sales
                      </Text>
                      <Text as="p" variant="headingLg">
                        {currencyFormatter.format(metrics.totalAmount)}
                      </Text>
                    </Card>
                    <Card>
                      <Text as="p" variant="bodySm" tone="subdued">
                        App commission
                      </Text>
                      <Text as="p" variant="headingLg">
                        {currencyFormatter.format(metrics.appCommission)}
                      </Text>
                    </Card>
                    <Card>
                      <Text as="p" variant="bodySm" tone="subdued">
                        Affiliate commission
                      </Text>
                      <Text as="p" variant="headingLg">
                        {currencyFormatter.format(metrics.affiliateCommission)}
                      </Text>
                    </Card>
                  </InlineGrid>

                  <Card>
                    <BlockStack gap="300">
                      <InlineStack align="space-between" blockAlign="center" wrap>
                        <Text as="h2" variant="headingMd">
                          Recent conversions
                        </Text>
                        <Badge tone="info">{`${metrics.conversions} total`}</Badge>
                      </InlineStack>
                      <InlineStack gap="300" wrap blockAlign="end">
                        <Box minWidth="200px" maxWidth="100%">
                          <TextField
                            label="Order ID"
                            autoComplete="off"
                            value={orderSearchInput}
                            onChange={setOrderSearchInput}
                            placeholder="Filtrar por ID de pedido"
                          />
                        </Box>
                        <Box minWidth="200px" maxWidth="100%">
                          <TextField
                            label="Afiliado"
                            autoComplete="off"
                            value={affiliateSearchInput}
                            onChange={setAffiliateSearchInput}
                            placeholder="Nombre o código"
                          />
                        </Box>
                        <Button
                          variant="tertiary"
                          onClick={clearConversionFilters}
                          disabled={
                            !orderSearchInput.trim() &&
                            !affiliateSearchInput.trim() &&
                            !(searchParams.get("order") ?? "").trim() &&
                            !(searchParams.get("affiliate") ?? "").trim()
                          }
                        >
                          Limpiar
                        </Button>
                      </InlineStack>
                      {metrics.conversions === 0 ? (
                        <EmptyState
                          heading="No conversions yet"
                          image="https://cdn.shopify.com/s/files/1/0757/9955/files/empty-state.svg"
                        >
                          <p>
                            Complete a checkout with ?ref=CODE where CODE is an affiliate you
                            created in the Affiliates tab (same spelling and characters).
                          </p>
                        </EmptyState>
                      ) : conversions.length === 0 ? (
                        <EmptyState
                          heading="No hay resultados"
                          image="https://cdn.shopify.com/s/files/1/0757/9955/files/empty-state.svg"
                        >
                          <p>Ajusta el Order ID o el filtro de afiliado.</p>
                        </EmptyState>
                      ) : (
                        <BlockStack gap="200">
                          <IndexTable
                            resourceName={{ singular: "conversion", plural: "conversions" }}
                            itemCount={conversions.length}
                            selectable={false}
                            headings={[
                              { title: "Order" },
                              { title: "Affiliate" },
                              { title: "Sale" },
                              { title: "App commission" },
                              { title: "Affiliate commission" },
                              { title: "Status" },
                            ]}
                          >
                            {conversions.map((event, index) => (
                              <IndexTable.Row
                                id={event.id}
                                key={event.id}
                                position={index}
                              >
                                <IndexTable.Cell>{event.orderId}</IndexTable.Cell>
                                <IndexTable.Cell>
                                  {event.affiliateName} ({event.affiliateCode})
                                </IndexTable.Cell>
                                <IndexTable.Cell>
                                  {currencyFormatter.format(event.totalAmount)}
                                </IndexTable.Cell>
                                <IndexTable.Cell>
                                  {currencyFormatter.format(event.appCommission)}
                                </IndexTable.Cell>
                                <IndexTable.Cell>
                                  {currencyFormatter.format(event.affiliateCommission)}
                                </IndexTable.Cell>
                                <IndexTable.Cell>
                                  <Badge tone={statusTone(event.status)}>{event.status}</Badge>
                                </IndexTable.Cell>
                              </IndexTable.Row>
                            ))}
                          </IndexTable>
                          {conversionsQuery.totalPages > 1 ? (
                            <InlineStack align="center" blockAlign="center">
                              <Pagination
                                hasPrevious={conversionsQuery.page > 1}
                                onPrevious={() =>
                                  conversionsTableHelpers.goToPage(
                                    conversionsQuery.page - 1,
                                  )
                                }
                                hasNext={
                                  conversionsQuery.page < conversionsQuery.totalPages
                                }
                                onNext={() =>
                                  conversionsTableHelpers.goToPage(
                                    conversionsQuery.page + 1,
                                  )
                                }
                                label={`${conversionsTableHelpers.rangeStart}–${conversionsTableHelpers.rangeEnd} de ${conversionsQuery.total}`}
                                type="table"
                              />
                            </InlineStack>
                          ) : null}
                        </BlockStack>
                      )}
                    </BlockStack>
                  </Card>
                </BlockStack>
              ) : null}

              {selectedTab === 1 ? (
                <Card>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center" wrap>
                      <Text as="h2" variant="headingMd">
                        Affiliates
                      </Text>
                      <Badge tone="magic">{`${affiliatesShopCount} active`}</Badge>
                    </InlineStack>
                    <InlineStack gap="300" wrap blockAlign="end">
                      <Box minWidth="220px" maxWidth="100%">
                        <TextField
                          label="Buscar"
                          autoComplete="off"
                          value={affiliateListSearchInput}
                          onChange={setAffiliateListSearchInput}
                          placeholder="Nombre o código"
                        />
                      </Box>
                      <Button
                        variant="tertiary"
                        onClick={clearAffiliateListFilters}
                        disabled={
                          !affiliateListSearchInput.trim() &&
                          !(searchParams.get("affq") ?? "").trim()
                        }
                      >
                        Limpiar
                      </Button>
                    </InlineStack>

                    <fetcher.Form method="post">
                      <input type="hidden" name="intent" value="affiliate-create" />
                      <InlineStack gap="300" align="start" blockAlign="end" wrap>
                        <Box minWidth="220px">
                          <TextField
                            label="Name"
                            name="name"
                            autoComplete="off"
                            value={nameValue}
                            onChange={setNameValue}
                            error={createFieldErrors.name}
                          />
                        </Box>
                        <Box minWidth="220px">
                          <TextField
                            label="Code"
                            name="uniqueIdentifier"
                            autoComplete="off"
                            value={codeValue}
                            onChange={setCodeValue}
                            placeholder="TIENDASMART"
                            error={createFieldErrors.uniqueIdentifier}
                          />
                        </Box>
                        <Box minWidth="180px">
                          <TextField
                            label="Commission %"
                            name="commissionPercentage"
                            type="number"
                            autoComplete="off"
                            value={commissionValue}
                            onChange={setCommissionValue}
                            suffix="%"
                            requiredIndicator
                            error={createFieldErrors.commissionPercentage}
                          />
                        </Box>
                        <Button submit loading={isSubmitting} variant="primary" disabled={isSubmitting}>
                          Create affiliate
                        </Button>
                      </InlineStack>
                    </fetcher.Form>

                    {affiliatesShopCount === 0 ? (
                      <EmptyState
                        heading="No affiliates yet"
                        image="https://cdn.shopify.com/s/files/1/0757/9955/files/empty-state.svg"
                      >
                        <p>
                          Create your first affiliate code to start tracking referrals.
                        </p>
                      </EmptyState>
                    ) : affiliates.length === 0 ? (
                      <EmptyState
                        heading="No hay resultados"
                        image="https://cdn.shopify.com/s/files/1/0757/9955/files/empty-state.svg"
                      >
                        <p>No hay afiliados que coincidan con la búsqueda.</p>
                      </EmptyState>
                    ) : (
                      <BlockStack gap="200">
                        <IndexTable
                          resourceName={{ singular: "affiliate", plural: "affiliates" }}
                          itemCount={affiliates.length}
                          selectable={false}
                          headings={[
                            { title: "Name" },
                            { title: "Code" },
                            { title: "Commission %" },
                            { title: "Actions" },
                          ]}
                        >
                          {affiliates.map((affiliate, index) => (
                            <IndexTable.Row id={affiliate.id} key={affiliate.id} position={index}>
                              <IndexTable.Cell>
                                {editingAffiliateId === affiliate.id ? (
                                  <TextField
                                    label="Affiliate name"
                                    labelHidden
                                    autoComplete="off"
                                    value={editNameValue}
                                    onChange={setEditNameValue}
                                  />
                                ) : (
                                  affiliate.name
                                )}
                              </IndexTable.Cell>
                              <IndexTable.Cell>
                                <Badge tone="info">{affiliate.uniqueIdentifier}</Badge>
                              </IndexTable.Cell>
                              <IndexTable.Cell>
                                {editingAffiliateId === affiliate.id ? (
                                  <TextField
                                    label="Commission %"
                                    labelHidden
                                    type="number"
                                    autoComplete="off"
                                    value={editCommissionValue}
                                    onChange={setEditCommissionValue}
                                    suffix="%"
                                    requiredIndicator
                                    error={editFieldErrors.commissionPercentage}
                                  />
                                ) : (
                                  `${affiliate.commissionPercentage.toFixed(2)}%`
                                )}
                              </IndexTable.Cell>
                              <IndexTable.Cell>
                                <InlineStack gap="200">
                                  {editingAffiliateId === affiliate.id ? (
                                    <fetcher.Form method="post">
                                      <input
                                        type="hidden"
                                        name="intent"
                                        value="affiliate-update"
                                      />
                                      <input
                                        type="hidden"
                                        name="affiliateId"
                                        value={affiliate.id}
                                      />
                                      <input type="hidden" name="name" value={editNameValue} />
                                      <input
                                        type="hidden"
                                        name="commissionPercentage"
                                        value={editCommissionValue}
                                      />
                                      <InlineStack gap="200">
                                        <Button
                                          submit
                                          loading={isSubmitting}
                                          variant="primary"
                                          disabled={isSubmitting}
                                        >
                                          Save
                                        </Button>
                                        <Button
                                          onClick={() => {
                                            if (hasUnsavedEditChanges) {
                                              setConfirmDiscardEditOpen(true);
                                              return;
                                            }
                                            setEditingAffiliateId(null);
                                          }}
                                          variant="plain"
                                          disabled={isSubmitting}
                                        >
                                          Cancel
                                        </Button>
                                      </InlineStack>
                                    </fetcher.Form>
                                  ) : (
                                    <>
                                      <Button
                                        onClick={() => {
                                          if (
                                            editingAffiliateId &&
                                            editingAffiliateId !== affiliate.id &&
                                            hasUnsavedEditChanges
                                          ) {
                                            setConfirmDiscardEditOpen(true);
                                            return;
                                          }
                                          setEditingAffiliateId(affiliate.id);
                                          setEditingInitialName(affiliate.name);
                                          setEditingInitialCommission(
                                            affiliate.commissionPercentage.toString(),
                                          );
                                          setEditNameValue(affiliate.name);
                                          setEditCommissionValue(
                                            affiliate.commissionPercentage.toString(),
                                          );
                                          setEditFieldErrors({});
                                        }}
                                        variant="plain"
                                        disabled={isSubmitting}
                                      >
                                        Edit
                                      </Button>
                                      <Button
                                        tone="critical"
                                        variant="plain"
                                        disabled={isSubmitting}
                                        onClick={() =>
                                          setPendingDeleteAffiliate({
                                            id: affiliate.id,
                                            name: affiliate.name,
                                          })
                                        }
                                      >
                                        Delete
                                      </Button>
                                    </>
                                  )}
                                </InlineStack>
                              </IndexTable.Cell>
                            </IndexTable.Row>
                          ))}
                        </IndexTable>
                        {affiliatesQuery.totalPages > 1 ? (
                          <InlineStack align="center" blockAlign="center">
                            <Pagination
                              hasPrevious={affiliatesQuery.page > 1}
                              onPrevious={() =>
                                affiliatesTableHelpers.goToPage(affiliatesQuery.page - 1)
                              }
                              hasNext={
                                affiliatesQuery.page < affiliatesQuery.totalPages
                              }
                              onNext={() =>
                                affiliatesTableHelpers.goToPage(affiliatesQuery.page + 1)
                              }
                              label={`${affiliatesTableHelpers.rangeStart}–${affiliatesTableHelpers.rangeEnd} de ${affiliatesQuery.total}`}
                              type="table"
                            />
                          </InlineStack>
                        ) : null}
                      </BlockStack>
                    )}
                  </BlockStack>
                </Card>
              ) : null}

              {selectedTab === 2 && !isProduction ? (
                <Card>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text as="h2" variant="headingMd">
                        Pixel connection
                      </Text>
                      <Badge tone={pixelId ? "success" : "attention"}>
                        {pixelId ? "Connected" : "Not connected"}
                      </Badge>
                    </InlineStack>
                    <Text as="p" variant="bodyMd" tone="subdued">
                      In dev, tunnel URLs change frequently. Update pixel settings whenever
                      your app URL changes.
                    </Text>
                    <fetcher.Form method="post">
                      <input type="hidden" name="pixelId" value={pixelId ?? ""} />
                      <input type="hidden" name="intent" value="connect" />
                      <input type="hidden" name="shopDomain" value={shopDomain} />
                      <BlockStack gap="300">
                        <TextField
                          label="Backend URL (HTTPS)"
                          name="backendUrl"
                          autoComplete="off"
                          value={backendUrlValue}
                          onChange={setBackendUrlValue}
                        />
                        <InlineStack gap="300">
                          <Button submit loading={isSubmitting} variant="primary">
                            {pixelId ? "Update pixel settings" : "Connect pixel"}
                          </Button>
                        </InlineStack>
                      </BlockStack>
                    </fetcher.Form>
                    {pixelId ? (
                      <fetcher.Form method="post">
                        <input type="hidden" name="pixelId" value={pixelId} />
                        <input type="hidden" name="intent" value="disconnect" />
                        <Button submit loading={isSubmitting} tone="critical" variant="plain">
                          Disconnect pixel
                        </Button>
                      </fetcher.Form>
                    ) : null}
                  </BlockStack>
                </Card>
              ) : null}
              </div>
            </Box>
          </Tabs>
        </BlockStack>

        <Modal
          open={Boolean(pendingDeleteAffiliate)}
          onClose={() => setPendingDeleteAffiliate(null)}
          title="Delete affiliate"
          primaryAction={{
            content: "Delete",
            destructive: true,
            loading: isSubmitting,
            onAction: () => {
              if (!pendingDeleteAffiliate) return;
              const formData = new FormData();
              formData.set("intent", "affiliate-delete");
              formData.set("affiliateId", pendingDeleteAffiliate.id);
              fetcher.submit(formData, { method: "post" });
            },
          }}
          secondaryActions={[
            {
              content: "Cancel",
              onAction: () => setPendingDeleteAffiliate(null),
            },
          ]}
        >
          <Modal.Section>
            <Text as="p" variant="bodyMd">
              This will remove{" "}
              <strong>{pendingDeleteAffiliate?.name ?? "this affiliate"}</strong>.
              This action cannot be undone.
            </Text>
          </Modal.Section>
        </Modal>

        <Modal
          open={confirmDiscardEditOpen}
          onClose={() => setConfirmDiscardEditOpen(false)}
          title="Discard unsaved changes?"
          primaryAction={{
            content: "Discard changes",
            destructive: true,
            onAction: () => {
              setConfirmDiscardEditOpen(false);
              setEditingAffiliateId(null);
              setEditFieldErrors({});
            },
          }}
          secondaryActions={[
            {
              content: "Keep editing",
              onAction: () => setConfirmDiscardEditOpen(false),
            },
          ]}
        >
          <Modal.Section>
            <Text as="p" variant="bodyMd">
              You have unsaved changes in this affiliate. If you continue, those changes will be lost.
            </Text>
          </Modal.Section>
        </Modal>
      </Page>
    </PolarisAppProvider>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
