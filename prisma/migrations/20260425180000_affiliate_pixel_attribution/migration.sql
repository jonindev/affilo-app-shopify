-- CreateTable
CREATE TABLE "AffiliatePixelAttribution" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shopId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "affiliateIdentifier" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AffiliatePixelAttribution_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "AffiliatePixelAttribution_shopId_clientId_key" ON "AffiliatePixelAttribution"("shopId", "clientId");

-- CreateIndex
CREATE INDEX "AffiliatePixelAttribution_clientId_idx" ON "AffiliatePixelAttribution"("clientId");
