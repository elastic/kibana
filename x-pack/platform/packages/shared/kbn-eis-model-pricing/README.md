# @kbn/eis-model-pricing

EIS chat completion list prices, from the public Elastic Cloud price catalog
(`https://cloud.elastic.co/api/v1/prices/base_prices`), for anything in Kibana that estimates the
cost of model usage.

Two ways to get prices:

- **Static snapshot** (`EIS_MODEL_PRICES`, `PRICE_TABLE_VERSION`): reproducible prices, for example
  for evals, where a run must be priced the same way every time it is read.
- **Live catalog** (`getEisModelPrices`): fetches and parses the catalog, falling back to the
  snapshot when the catalog cannot be read. The result says which one it is.

`estimateCostUsd` prices token usage with a model's rates, charging cache reads and cache writes at
their own rates when the catalog lists them. Cache writes use the 5 minute TTL rate, the one Agent
Builder requests; models that price the 1 hour TTL separately also carry `cacheWrite1h`.

## Refreshing the snapshot

```sh
node x-pack/platform/packages/shared/kbn-eis-model-pricing/scripts/generate_snapshot
```

This rebuilds the prices from the live catalog. When any price changed, it rewrites
`src/snapshot.ts` and sets `PRICE_TABLE_VERSION` to today; otherwise it leaves the file alone, so
the version is the date of the last price change. `--date <YYYY-MM-DD>` prices the catalog as of
another date, and `--input <file>` reads a saved catalog instead of fetching it.
