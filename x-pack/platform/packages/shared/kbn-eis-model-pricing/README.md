# @kbn/eis-model-pricing

EIS chat completion list prices, from the public Elastic Cloud price catalog
(`https://cloud.elastic.co/api/v1/prices/base_prices`), for anything in Kibana that estimates the
cost of model usage.

Two ways to get prices:

- **Live catalog** (`getEisModelPrices`): fetches and parses the catalog, falling back to the
  snapshot when the catalog cannot be read. The result says which one it is, and carries a
  `version` (`getPriceTableVersion`) that is the same for equal prices from either source. The
  evals cost evaluator prices with this, fetched once per process (each Playwright worker fetches
  its own). It records the version, the source and each model's rates and `effectiveFrom` date
  with every cost, so a cost that changed between runs can be traced to a price change.
- **Static snapshot** (`EIS_MODEL_PRICES`, `PRICE_SNAPSHOT_DATE`): the fallback when the catalog
  cannot be read, and fixed prices for tests.

The catalog keeps only current prices, not their history, so a cost is fixed when it is computed
rather than re-priced later.

`estimateCostUsd` prices token usage with a model's rates, charging cache reads and cache writes at
their own rates when the catalog lists them. Cache writes use the 5 minute TTL rate, the one Agent
Builder requests; models that price the 1 hour TTL separately also carry `cacheWrite1h`.

## Refreshing the snapshot

```sh
node x-pack/platform/packages/shared/kbn-eis-model-pricing/scripts/generate_snapshot
```

This rebuilds the prices from the live catalog. When any price changed, it rewrites
`src/snapshot.ts` and sets `PRICE_SNAPSHOT_DATE` to today; otherwise it leaves the file alone, so
the version is the date of the last price change. `--date <YYYY-MM-DD>` prices the catalog as of
another date, and `--input <file>` reads a saved catalog instead of fetching it.
