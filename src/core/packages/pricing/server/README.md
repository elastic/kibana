# @kbn/core-pricing-server

Register features with `core.pricing.registerProductFeatures` during [setup](src/contracts.ts). Duplicate IDs throw.

**Don't await `isFeatureAvailable` during plugin setup.** Core evaluates features only after all plugins finish setup. In `start`, `core.pricing.isFeatureAvailable(id)` returns a boolean synchronously.

[Pricing tiers](/src/core/packages/pricing/common/src/pricing_tiers_config.ts) can only be enabled on Serverless. With tiers disabled, every feature check returns `true`. With tiers enabled, the [client](/src/core/packages/pricing/common/src/pricing_tiers_client.ts) requires a registered ID and at least one matching active product. A misspelled ID returns `false`.
