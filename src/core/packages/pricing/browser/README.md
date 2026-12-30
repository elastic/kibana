# @kbn/core-pricing-browser

Use `coreStart.pricing.isFeatureAvailable('myPlugin:feature')` to check whether the project's tier includes a feature, not whether the user has permission to use it. Use the exact ID [registered on the server](/src/core/packages/pricing/server/README.md#how-a-feature-reaches-the-browser).

On anonymous paths, [PricingService](src/pricing_service.ts) skips `GET /internal/core/pricing` and defaults to disabled tiers, so all feature checks return `true`.
