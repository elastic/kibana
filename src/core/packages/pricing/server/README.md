# @kbn/core-pricing-server

Pricing answers “Does this Serverless project include this feature?” A product's tier determines which features it includes. For example, an Observability project can have the `logs_essentials` or `complete` tier. [Feature privileges](/docs/extend/key-concepts/security/feature-privileges.md) answer a different question: what is this user allowed to do?

## How a feature reaches the browser

During setup, the [server](src/pricing_service.ts) reads the active products from `pricing.tiers` (see the [Observability configuration](/config/serverless.oblt.yml)). Plugins [register features](src/contracts.ts) with `core.pricing.registerProductFeatures`. Duplicate IDs throw.

**Don't await `isFeatureAvailable` during plugin setup.** Core evaluates features only after all plugins finish setup. In `start`, `core.pricing.isFeatureAvailable(id)` returns a boolean synchronously.

Except on [anonymous paths](/src/core/packages/pricing/browser/README.md), the browser fetches the registered features and active products from `GET /internal/core/pricing`. Both runtimes use the same [client](/src/core/packages/pricing/common/src/pricing_tiers_client.ts) to check a feature ID:

- With [tiers](/src/core/packages/pricing/common/src/pricing_tiers_config.ts) enabled, at least one registered `{ name, tier }` pair must exactly match an active pair. Tiers aren't hierarchical: registering only `logs_essentials` doesn't include `complete`. List every supported tier. Unknown feature IDs return `false`.
- With tiers disabled, every check returns `true`, even for unknown IDs. Only Serverless can enable tiers.
