-- AlterTable
ALTER TABLE "Shop" ADD COLUMN "usageLineItemId" TEXT;

-- AlterTable
ALTER TABLE "ReferralEvent" ADD COLUMN "appUsageRecordId" TEXT;
ALTER TABLE "ReferralEvent" ADD COLUMN "billingError" TEXT;
