-- CreateTable
CREATE TABLE "Shop" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shopifyDomain" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "cappedAmount" REAL NOT NULL,
    "currentUsage" REAL NOT NULL DEFAULT 0.0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "Affiliate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "uniqueIdentifier" TEXT NOT NULL,
    "commissionPercentage" REAL NOT NULL DEFAULT 0.0,
    "shopId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Affiliate_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReferralEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "affiliateId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "totalAmount" REAL NOT NULL,
    "appCommission" REAL NOT NULL,
    "affiliateCommission" REAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "shopId" TEXT NOT NULL,
    CONSTRAINT "ReferralEvent_affiliateId_fkey" FOREIGN KEY ("affiliateId") REFERENCES "Affiliate" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ReferralEvent_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Shop_shopifyDomain_key" ON "Shop"("shopifyDomain");

-- CreateIndex
CREATE UNIQUE INDEX "Affiliate_uniqueIdentifier_key" ON "Affiliate"("uniqueIdentifier");

-- CreateIndex
CREATE INDEX "Affiliate_shopId_idx" ON "Affiliate"("shopId");

-- CreateIndex
CREATE UNIQUE INDEX "ReferralEvent_orderId_key" ON "ReferralEvent"("orderId");

-- CreateIndex
CREATE INDEX "ReferralEvent_affiliateId_idx" ON "ReferralEvent"("affiliateId");

-- CreateIndex
CREATE INDEX "ReferralEvent_shopId_idx" ON "ReferralEvent"("shopId");

-- CreateIndex
CREATE INDEX "ReferralEvent_orderId_idx" ON "ReferralEvent"("orderId");
