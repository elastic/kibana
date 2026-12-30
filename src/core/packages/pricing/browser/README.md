# @kbn/core-pricing-browser

Browser plugins use `coreStart.pricing` to check whether a feature is available in the current tier.

## Entry points

- `@kbn/core-pricing-browser`: The `PricingServiceStart` type.
- `@kbn/core-pricing-browser/internal`: `PricingService` for Core initialization.
- `@kbn/core-pricing-browser/mocks`: `pricingServiceMock` for tests.

## How Core initializes pricing

On non-anonymous paths, [PricingService](src/pricing_service.ts) fetches the tier configuration and registered features from `GET /internal/core/pricing`. On anonymous paths it uses defaults without making the request. Core builds a `PricingTiersClient` and exposes its feature check through `coreStart.pricing`.

## Using pricing in a plugin

Pass the start contract to the code that decides whether to show a feature. Use the same ID that the server plugin registered.

```ts
import type { PricingServiceStart } from '@kbn/core-pricing-browser';

export function showFeature(pricing: PricingServiceStart): boolean {
  return pricing.isFeatureAvailable('myPlugin:feature');
}
```

## Testing

```ts
import { pricingServiceMock } from '@kbn/core-pricing-browser/mocks';
import { showFeature } from './show_feature';

it('hides the feature when unavailable', () => {
  const pricing = pricingServiceMock.createStartContract();
  pricing.isFeatureAvailable.mockReturnValue(false);
  expect(showFeature(pricing)).toBe(false);
});
```

## Related packages

- `@kbn/core-pricing-common`: shared tier definitions, registry and client.
- [@kbn/core-pricing-server](../server/README.md): register features for each product tier.
