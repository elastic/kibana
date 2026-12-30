# @kbn/core-pricing-browser

Use `coreStart.pricing.isFeatureAvailable('myPlugin:feature')` with the exact ID [registered on the server](/src/core/packages/pricing/server/README.md).

On anonymous paths, [PricingService](src/pricing_service.ts) skips `GET /internal/core/pricing` and defaults to disabled tiers, so all feature checks return `true`.
