# Reindex Service Scout API tests

- `tests/reindex_batch_size.spec.ts` — reindex batch sizing: indices with large documents are
  copied in smaller batches derived from the average document size, while indices with small
  documents keep the default batch size (asserted via the completed Elasticsearch task's `batches`).

The specs run on the default Scout servers and are tagged `stateful.classic`: they clean up
reindex operations directly in the `.kibana` system index, which is not available on serverless.
The reindex-operation saved object is a hidden type with no HTTP API for that cleanup, so those
reads/writes use a `system_indices_superuser` client (see `fixtures/helpers.ts`).

## Run

Local stateful:

```bash
node scripts/scout.js run-tests --arch stateful --domain classic \
  --config x-pack/platform/plugins/private/reindex_service/test/scout/api/playwright.config.ts
```

Or via the flaky test runner by commenting on a PR:

```
/flaky scoutConfig:x-pack/platform/plugins/private/reindex_service/test/scout/api/playwright.config.ts:25
```
