# @kbn/core-pricing-server

Server plugins register features and check their availability through `core.pricing`.

## Entry points

- `@kbn/core-pricing-server`: The [PricingServiceSetup](src/contracts.ts) and `PricingServiceStart` types.
- `@kbn/core-pricing-server/internal`: `PricingService` and its configuration for Core initialization.
- `@kbn/core-pricing-server/mocks`: `pricingServiceMock` for tests.

## How Core initializes pricing

[PricingService](src/pricing_service.ts) reads the [pricing configuration](src/pricing_config.ts) and registers product features in `ProductFeaturesRegistry`. See the [shared tier schema](../common/src/pricing_tiers_config.ts) for supported `pricing.tiers` settings and valid product and tier combinations.

The browser service reads `tiers` and `product_features` from `GET /internal/core/pricing`. The [response type](../common/src/types.ts) describes both fields. Plugins should use `core.pricing` instead of calling the internal route.

## Using pricing in a plugin

Register features in `setup`. During setup, `isFeatureAvailable` returns a promise that resolves after feature registration. Do not block setup waiting for it. In `start`, the check is synchronous.

```ts
import type { CoreSetup, CoreStart, Plugin } from '@kbn/core/server';

export class MyPlugin implements Plugin {
  public setup(core: CoreSetup) {
    core.pricing.registerProductFeatures([
      {
        id: 'myPlugin:feature',
        description: 'A feature for Observability Complete',
        products: [{ name: 'observability', tier: 'complete' }],
      },
    ]);
  }

  public start(core: CoreStart) {
    if (core.pricing.isFeatureAvailable('myPlugin:feature')) {
      // Enable the feature.
    }
  }
}
```

## Testing

Use the mock for the lifecycle phase under test:

```ts
import { pricingServiceMock } from '@kbn/core-pricing-server/mocks';

const setup = pricingServiceMock.createSetupContract();
setup.isFeatureAvailable.mockResolvedValue(true);

const start = pricingServiceMock.createStartContract();
start.isFeatureAvailable.mockReturnValue(true);
```

## Related packages

- `@kbn/core-pricing-common`: shared tier definitions, registry and client.
- [@kbn/core-pricing-browser](../browser/README.md): check availability in the UI.
