# Reindex Service Scout API tests

- `tests/reindexing.spec.ts` — single-index reindex flows (create, settings parity, resume a
  paused operation, alias propagation, lookup-mode index, keep-old-index).
- `tests/batch_reindexing.spec.ts` — the batch reindex endpoint (`/batch`, `/batch/queue`),
  including a source index that starts closed.
- `tests/reindex_batch_size.spec.ts` — reindex batch sizing: indices with large documents are
  copied in smaller batches derived from the average document size, while indices with small
  documents keep the default batch size (asserted via the completed Elasticsearch task's `batches`).
- `tests/reindex_task_failure.spec.ts` — an operation whose `_reindex` task failed (top-level
  error, unexpected cancellation, missing response, timeout) is marked failed and leaves the source
  index intact. The task results are seeded in the `.tasks` system index under a task ID whose node
  is not in the cluster, which makes `GET _tasks/<id>` return the seeded document.

The specs run on the default Scout servers and are tagged `stateful.classic`: they manipulate the
`.kibana` system index directly (seeding a paused reindex operation and cleaning operations up),
which is not available on serverless. The reindex-operation saved object is a hidden type with no
HTTP API for the paused-op setup, so those reads/writes use a `system_indices_superuser` client
(see `fixtures/helpers.ts`).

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
