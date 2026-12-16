# @kbn/es-snapshot-loader

Load Elasticsearch snapshots for testing environments. Provides three operations:

- **create** - Create a snapshot in a writable Elasticsearch repository (`gcs` or `fs`)
- **restore** - Basic snapshot restore directly to Elasticsearch
- **replay** - Restore with timestamp transformation for data streams, making historical data appear fresh

## Repository Types

`@kbn/es-snapshot-loader` supports three repository strategies:

- `url` (default): read-only URL repositories backed by `file://` paths
- `gcs`: Google Cloud Storage repositories
- `fs`: File system repositories backed by a shared/local filesystem path

Repository support matrix:

| Repository Type | Restore/Replay | Create               |
| --------------- | -------------- | -------------------- |
| `url`           | Yes            | No (read-only in ES) |
| `gcs`           | Yes            | Yes                  |
| `fs`            | Yes            | Yes                  |

### URL Repository (`file://`)

For URL repositories, Elasticsearch must be started with `path.repo` configured to allow URL-based repository registration.

When starting Elasticsearch for development, configure snapshot repository path:

```bash
pnpm es snapshot --E path.repo="/tmp/es-snapshots"
```

### GCS Repository

For GCS repositories, Elasticsearch must be configured with GCS credentials in the keystore using a credentials file setting such as `gcs.client.default.credentials_file`.

With the Scout `evals_tracing` server config, this is handled automatically when `GCS_CREDENTIALS` is set. The config writes the env var value to a temp file and passes `gcs.client.default.credentials_file=<temp-file>` so `kbn-es` routes it through keystore `add-file`.

### FS Repository

For FS repositories, Elasticsearch must have `path.repo` configured in `elasticsearch.yml`, and the configured repository `location` must be under one of the allowed `path.repo` directories.

## Creating Snapshots

Before using restore or replay, you need a snapshot. This section covers how to create snapshots compatible with `@kbn/es-snapshot-loader`.

### 1. Register a Snapshot Repository

First, register a file system repository. The `location` must be within the `path.repo` directory configured when starting Elasticsearch:

```bash
curl -X PUT "http://elastic:changeme@localhost:9200/_snapshot/my-repository" \
  -H "Content-Type: application/json" \
  -d '{
    "type": "fs",
    "settings": {
      "location": "/tmp/es-backups"
    }
  }'
```

### 2. Create the Snapshot

Create a snapshot with only the indices you need. Avoid snapshotting global state or all indices unless your dataset requires it:

```bash
curl -X PUT "http://elastic:changeme@localhost:9200/_snapshot/my-repository/snapshot_1?wait_for_completion=true" \
  -H "Content-Type: application/json" \
  -d '{
    "indices": "logs-*,metrics-*,traces-*",
    "include_global_state": false
  }'
```

### How This Fits with Restore/Replay

Once you have a snapshot:

- **For restore**: Use `--snapshot-url file:///tmp/es-snapshots/my-repository` pointing to your repository directory. The loader will register this as a read-only URL repository and restore indices directly.

- **For replay**: Same as restore, but replay is designed for data streams (`logs-*`, `metrics-*`, `traces-*`). It transforms timestamps so your historical data appears fresh/useful for testing timestamp-aware features.

The snapshot repository path you used when creating the snapshot becomes the `--snapshot-url` (as a `file://` URL) when restoring or replaying.

## CLI Usage

### Create

Create a snapshot in a writable repository:

```bash
# Create to GCS using API key auth
node scripts/es_snapshot_loader create \
  --repo-type gcs \
  --gcs-bucket my-snapshots \
  --gcs-base-path evals/2026-03 \
  --snapshot-name my-snapshot-2026-03-02 \
  --es-url https://my-cluster.elastic.cloud:443 \
  --es-api-key <base64-encoded-api-key> \
  --indices "logs-*,metrics-*"

# Create to a local/shared filesystem repository
node scripts/es_snapshot_loader create \
  --repo-type fs \
  --fs-location /mount/backups/my-snapshot \
  --snapshot-name local-snapshot-001 \
  --es-url http://elastic:changeme@localhost:9200
```

### Restore

Restore a snapshot directly to Elasticsearch:

```bash
node scripts/es_snapshot_loader restore \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200

# Restore from GCS repository
node scripts/es_snapshot_loader restore \
  --repo-type gcs \
  --gcs-bucket obs-ai-datasets \
  --gcs-base-path otel-demo/payment-service-failures \
  --es-url http://elastic:changeme@localhost:9200

# Restore a specific snapshot by name
node scripts/es_snapshot_loader restore \
  --snapshot-url file:///path/to/snapshot \
  --snapshot-name my-snapshot-2025-12-01 \
  --es-url http://elastic:changeme@localhost:9200

# With index filtering
node scripts/es_snapshot_loader restore \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --indices "my-index-*,other-index-*"

# Restore into temporary indices
node scripts/es_snapshot_loader restore \
  --repo-type gcs \
  --gcs-bucket obs-ai-datasets \
  --gcs-base-path otel-demo/snapshots \
  --es-url http://elastic:changeme@localhost:9200 \
  --indices "my-features-*" \
  --rename-pattern "(.+)" \
  --rename-replacement "tmp-$1"

# Restore with allow-no-matches (succeed even if no indices match)
node scripts/es_snapshot_loader restore \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --indices "optional-index-*" \
  --allow-no-matches

# Restore to local serverless Elasticsearch
node scripts/es_snapshot_loader restore \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --index-settings "index.auto_expand_replicas=0-1"
```

Local serverless Elasticsearch users should pass `index.auto_expand_replicas=0-1`. This setting creates the searchable replica. `--index-settings` is opt-in. Omitting it preserves the existing restore request and timing behavior.

Restore recreates data streams when every `.ds-` backing index of the stream is included. Elasticsearch only does that when the restore request names the data stream; naming the backing indices restores them as standalone indices. A matching index template must already exist on the cluster for the restored data stream to roll over. `--rename-pattern` keeps the backing-index names, so those restores stay standalone indices. Selecting only some generations of a stream does the same, and the command logs a warning.

### Replay

Restore data streams with timestamp transformation. The most recent record in the snapshot will appear as "now", with all other timestamps adjusted relative to it:

```bash
node scripts/es_snapshot_loader replay \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*"

# Replay from GCS repository
node scripts/es_snapshot_loader replay \
  --repo-type gcs \
  --gcs-bucket obs-ai-datasets \
  --gcs-base-path otel-demo/payment-service-failures \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*"

# Replay a specific snapshot by name
node scripts/es_snapshot_loader replay \
  --snapshot-url file:///path/to/snapshot \
  --snapshot-name my-snapshot-2025-12-01 \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*"

# With custom data stream patterns
node scripts/es_snapshot_loader replay \
  --snapshot-url file:///path/to/snapshot \
  --kibana-url http://localhost:5601 \
  --patterns "logs-*,metrics-*,traces-*"

# Replay to local serverless Elasticsearch
node scripts/es_snapshot_loader replay \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*" \
  --index-settings "index.auto_expand_replicas=0-1"
```

Local serverless Elasticsearch users should pass `index.auto_expand_replicas=0-1` so each temporary restored index has a searchable replica before replay queries it. Omitting `--index-settings` preserves the existing replay request and timing behavior.

Replay sets `index.look_back_time` to `7d` on a temporary index template, creates each time series data stream, then removes the template. The first backing index keeps that window. `index.look_ahead_time` stays at the cluster default. The newest document becomes now, so the rest of the stream is in the past. A data stream that already exists keeps the window it was created with; delete it and replay again to pick up the longer look-back.

### Live

Index the same snapshot in real time. The oldest `@timestamp` becomes now, and later documents keep their original offset from it. Each bucket is written only after that time has passed, so an alerting rule that queries up to now sees the incident unfold. The default bucket is 1 second, matching synthtrace's `liveBucketSize`.

```bash
node scripts/es_snapshot_loader live \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*"

# Wider buckets
node scripts/es_snapshot_loader live \
  --snapshot-url file:///path/to/snapshot \
  --es-url http://elastic:changeme@localhost:9200 \
  --patterns "logs-*,metrics-*,traces-*" \
  --bucket-size 5000
```

Each bucket reads every restored temporary index whose original `@timestamp` falls in that window, then bulk-writes those documents to their destination data streams. The command runs for as long as the snapshot spans. Ctrl+C stops the ingest and deletes the temporary indices, the timestamp pipeline, and the snapshot repository. Documents already written to the destination streams stay.

Live leaves `index.look_back_time` at the default (2 hours) and sets `index.look_ahead_time` to `30m` the same way replay sets look-back: on a temporary index template, before the data stream's first backing index is created. A loader clock a little ahead of the cluster then does not drop the bucket. A run that falls more than 2 hours behind can still drop metrics. A data stream that already exists keeps the look-ahead it was created with.

### Common Options

| Flag              | Description                                                                          |
| ----------------- | ------------------------------------------------------------------------------------ |
| `--repo-type`     | Repository type (`url`, `gcs`, or `fs`; default: `url`)                             |
| `--snapshot-url`  | URL snapshot directory for `url` repositories (`file://...`)                        |
| `--gcs-bucket`    | GCS bucket name (required when using `gcs`)                                          |
| `--gcs-base-path` | Optional base path in the GCS bucket                                                 |
| `--gcs-client`    | Optional Elasticsearch GCS client name                                               |
| `--fs-location`   | FS repository location (required when using `fs`)                                   |
| `--fs-compress`   | Enable compression for FS repository snapshots                                       |
| `--snapshot-name` | Snapshot name to restore/replay (default: latest SUCCESS snapshot in the repository) |
| `--es-url`        | Elasticsearch URL with credentials (e.g., `http://elastic:changeme@localhost:9200`) |
| `--es-api-key`    | Base64-encoded Elasticsearch API key. Overrides credentials embedded in `--es-url`  |
| `--kibana-url`    | Kibana URL for ES requests proxied through Kibana (e.g., `http://localhost:5601`)   |

Notes:
- `--es-api-key` can be used with `create`, `restore`, `replay`, and `live`.
- Auth precedence is `--es-api-key` > credentials in `--es-url` > no auth.
- `--snapshot-url`, `--gcs-*`, and `--fs-*` repository flags are mutually exclusive.
- `--repo-type url` requires `--snapshot-url`.
- `--repo-type gcs` requires `--gcs-bucket`.
- `--repo-type fs` requires `--fs-location`.

### Restore-specific Options

| Flag                    | Description                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `--indices`             | Comma-separated index patterns to restore                                                        |
| `--rename-pattern`      | Regex applied to index names during restore (ES `rename_pattern`). Must pair with `--rename-replacement` |
| `--rename-replacement`  | Replacement string for renamed indices (ES `rename_replacement`). Must pair with `--rename-pattern`      |
| `--allow-no-matches`    | When set, a restore that matches no indices succeeds silently instead of throwing an error        |
| `--index-settings`      | Comma-separated `key=value` index settings applied during restore                                 |

### Replay-specific Options

| Flag            | Description                                                                           |
| --------------- | ------------------------------------------------------------------------------------- |
| `--patterns`    | Comma-separated data stream patterns to replay (required)                              |
| `--concurrency` | Number of indices to reindex in parallel (default: all at once)                       |
| `--index-settings` | Comma-separated `key=value` settings applied to temporary restored indices          |

### Live-specific Options

| Flag               | Description                                                              |
| ------------------ | ------------------------------------------------------------------------ |
| `--patterns`       | Comma-separated data stream patterns to ingest (required)               |
| `--bucket-size`    | Milliseconds of original time indexed together (default: 1000)          |
| `--index-settings` | Comma-separated `key=value` settings applied to temporary restored indices |

## Programmatic API

### Basic Restore

```typescript
import { createUrlRepository, restoreSnapshot } from '@kbn/es-snapshot-loader';

const result = await restoreSnapshot({
  esClient,
  log,
  repository: createUrlRepository('file:///path/to/snapshot'),
  snapshotName: 'my-snapshot-2025-12-01',
  indices: ['my-index-*'],
  indexSettings: { 'index.auto_expand_replicas': '0-1' }, // local serverless Elasticsearch
});

if (result.success) {
  console.log(`Restored ${result.restoredIndices.length} indices`);
}
```

### Restore with Rename and Allow No Matches

```typescript
import { createGcsRepository, restoreSnapshot } from '@kbn/es-snapshot-loader';

const result = await restoreSnapshot({
  esClient,
  log,
  repository: createGcsRepository({ bucket: 'my-bucket', basePath: 'snapshots' }),
  snapshotName: 'my-snapshot',
  indices: ['features-*'],
  renamePattern: '(.+)',
  renameReplacement: 'tmp-$1',
  allowNoMatches: true,
});

if (result.success) {
  console.log(`Restored ${result.restoredIndices.length} indices to temp location`);
}
```

### Replay with Timestamp Transformation

```typescript
import { createUrlRepository, replaySnapshot } from '@kbn/es-snapshot-loader';

const result = await replaySnapshot({
  esClient,
  log,
  repository: createUrlRepository('file:///path/to/snapshot'),
  snapshotName: 'my-snapshot-2025-12-01',
  patterns: ['logs-*', 'metrics-*', 'traces-*'],
  concurrency: 5, // optional: limit parallel reindex operations
  indexSettings: { 'index.auto_expand_replicas': '0-1' }, // local serverless Elasticsearch
});

if (result.success) {
  console.log(`Reindexed ${result.reindexedIndices?.length} indices`);
  console.log(`Max timestamp: ${result.maxTimestamp}`);
}
```

### Replay from GCS Programmatically

```typescript
import { createGcsRepository, replaySnapshot } from '@kbn/es-snapshot-loader';

const result = await replaySnapshot({
  esClient,
  log,
  repository: createGcsRepository({
    bucket: 'obs-ai-datasets',
    basePath: 'otel-demo/payment-service-failures',
  }),
  snapshotName: 'my-snapshot-2025-12-01',
  patterns: ['logs-*', 'metrics-*', 'traces-*'],
});
```

### Using in Test Hooks

```typescript
import { Client } from '@elastic/elasticsearch';
import { createUrlRepository, replaySnapshot } from '@kbn/es-snapshot-loader';

describe('my test suite', () => {
  beforeAll(async () => {
    const esClient = new Client({
      node: 'http://localhost:9200',
      auth: { username: 'elastic', password: 'changeme' },
    });

    await replaySnapshot({
      esClient,
      log: console, // or your test logger
      repository: createUrlRepository('file:///fixtures/otel-demo-snapshot'),
      snapshotName: 'otel-demo-snapshot-2025-12-01',
      patterns: ['logs-*', 'metrics-*', 'traces-*'],
    });
  });

  // ... tests that use the replayed data
});
```

## Prerequisites

### For Restore

- Data streams are restored by name. The cluster needs a matching index template with data streams enabled before a restored stream can roll over or create new backing indices. The stream and its current backing indices are still recreated from the snapshot without that template.
- URL repositories:
  - Elasticsearch must have `path.repo` configured to allow URL-based repository registration
  - The snapshot must be accessible at the specified `file://` URL
- GCS repositories:
  - Elasticsearch must be configured with GCS credentials in keystore (for example `gcs.client.default.credentials_file`)
  - The configured GCS client must be able to access the snapshot bucket/base path
- FS repositories:
  - Elasticsearch must have `path.repo` configured in `elasticsearch.yml`
  - The configured `--fs-location` must be included under the allowed `path.repo` paths
- Local serverless Elasticsearch:
  - Pass `--index-settings "index.auto_expand_replicas=0-1"` to create the searchable replica
  - The loader waits up to 120 seconds for opted-in restored indices to become active
  - Omit `--index-settings` to preserve the existing restore request and timing behavior

### For Create

- GCS repositories:
  - Elasticsearch must be configured with GCS credentials in keystore (for example `gcs.client.default.credentials_file`)
  - The configured GCS client must have write access to the target bucket/base path
- FS repositories:
  - Elasticsearch must have `path.repo` configured in `elasticsearch.yml`
  - The configured `--fs-location` must be included under the allowed `path.repo` paths
- URL repositories are not supported for create because URL repositories are read-only in Elasticsearch

### For Replay

- All prerequisites for restore, plus:
- Index templates for the target data streams must exist (pre-create, install Fleet or required integrations in Kibana)
- Without these templates, replay may create regular indices instead of data streams
- To check templates:
  - `GET _index_template/*?filter_path=index_templates.name,index_templates.index_template.index_patterns,index_templates.index_template.data_stream`

## Repository Verification

By default, `register()` skips Elasticsearch's repository verification step (`verify: false`). This allows read-only credentials (e.g. a GCS service account with only `Storage Object Viewer`) to work without needing write access.

When creating snapshots, pass `verify: true` to `register()` to catch misconfigurations early — the `createSnapshot` utility does this automatically. If you're building a custom write flow using the repository strategies directly, opt in explicitly:

```typescript
await repository.register({ esClient, log, repoName, verify: true });
```

## How Replay Works

1. Register the configured snapshot repository (URL or GCS)
2. Retrieve snapshot metadata (uses `--snapshot-name` if provided; otherwise picks the latest SUCCESS snapshot)
3. Restore indices to temporary locations (prefixed with `snapshot-loader-temp-`)
4. Query restored indices to find the latest `@timestamp` in the data
5. Create an ingest pipeline that transforms `@timestamp` fields:
   - The latest timestamp from the data becomes "now" (read once per replay, so all documents shift equally)
   - All other timestamps are adjusted by the same offset, preserving relative timing
   - `index.look_ahead_time` is left at the cluster default
6. For each time series destination, install a temporary index template that sets `index.look_back_time`
   to `7d` (the maximum) at a higher priority than the matching template, create the data stream so its
   first backing index is born with that window, then remove the temporary template. Copy the TSDB metric
   field mappings (counters, gauges, histograms) of the restored indices onto the stream. A stream that
   cannot be created or updated is reported and left to the reindex
7. Reindex through the pipeline to the target data streams
8. Clean up temporary indices, pipeline, and repository

Time series indices reject documents outside the window fixed when their backing index is created. Updating `index.look_back_time` afterwards does not move that window. Replay therefore sets it on the template before creating the data stream. Documents more than 7d older than the newest replayed `@timestamp` are still rejected, and replay logs a warning when a stream's restored range is longer than that. A data stream that already exists is left as it is.

## How Live Works

Live uses the same restore, destination setup, and fixed timestamp shift as replay. The anchor is the oldest `@timestamp`, so that document lands at the moment pacing starts and every later document is shifted forward by the same offset.

1. Register the repository, restore matching indices to `snapshot-loader-temp-*`, and read the oldest and newest `@timestamp`
2. On each time series destination, set `index.look_ahead_time` to `30m` on a temporary index template before creating the data stream, and leave `index.look_back_time` at the default
3. Install the timestamp pipeline with the oldest timestamp as the anchor
4. For each bucket (default 1 second), wait until that bucket's shifted end time, then read every temporary index whose original `@timestamp` falls in the bucket and bulk-write those documents
5. If a bulk overruns the bucket, the next write covers every fully elapsed bucket in one request
6. On Ctrl+C or SIGTERM, stop after the current request and delete the temporary indices, pipeline, and repository. A second signal exits immediately. Destination data is kept

Pressing Ctrl+C during the initial restore still deletes whatever temporary indices were created.
