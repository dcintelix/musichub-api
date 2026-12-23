CREATE UNIQUE INDEX "MarketplacePayment_one_inflight_per_user_purpose_key"
ON "MarketplacePayment" ("userId", "purpose")
WHERE "status" IN ('Initiating', 'Pending');
