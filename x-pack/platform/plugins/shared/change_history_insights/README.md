# Change history insights

Correlates Kibana object change history versions with Elasticsearch activity metrics.

Change history records what changed in an object and when it changed, but not how the change affected behavior. This plugin joins version windows from `.kibana_change_history` with activity data from Elasticsearch so teams can show version-by-version impact directly inside their own pages.

The plugin registers no standalone app or navigation entry. It exposes a server provider registry, one internal HTTP endpoint (`GET /internal/change_history_insights/providers/{providerId}/objects/{objectId}`), and a lazy-loaded React component plus data fetcher on its public `start()` contract.

## Enabling the plugin

The plugin is disabled by default. Enable it in `kibana.yml` (or `config/kibana.dev.yml` locally):

```yaml
xpack.change_history_insights.enabled: true
```

When disabled, Kibana does not load the plugin and integrating plugins receive `undefined` for `plugins.changeHistoryInsights`.

## How it works

Each request to `GET /internal/change_history_insights/providers/{providerId}/objects/{objectId}?limit=10` (maximum `limit` is 25) runs five steps and uses two Elasticsearch queries for Elasticsearch-backed providers:

1. **Authorize the caller.** The route derives `spaceId` from the request, checks the provider's `requiredPrivileges` via `security.authz` when RBAC is active, and calls the provider's mandatory `authorize(ctx, objectId)` hook.
2. **Read version history.** Only after authorization succeeds, the plugin queries `.kibana_change_history` as `asInternalUser` via `@kbn/change-history`, over-fetching `limit + 1` documents so the oldest displayed version still has a predecessor for diffing and `hasMore` is exact.
3. **Build version windows.** Consecutive history documents become contiguous `[from, to)` `VersionWindow` intervals with inverted clock-skew timestamps clamped to zero duration. Each window receives a `state`:
   - `active` marks a live version. It receives `perDay` rates, comparison bars, and verdicts, and is the comparison baseline for the next active version.
   - `inactive` marks a version that was live but switched off (for example a disabled rule, identified via `isInactiveVersion`). It keeps its real duration and raw metric counts so a `0` confirms it stopped firing, gets no `perDay` rate, bar, or verdict, and is skipped as a baseline.
   - `deleted` marks a zero-length deletion entry. It is never current and is excluded from `getMetrics`.
4. **Fetch metrics in one batch.** The plugin calls `provider.getMetrics(ctx, { objectId, windows })` once with all `active` and `inactive` windows. Elasticsearch-backed providers execute a single `date_range` aggregation over those windows instead of one query per version. Metric values use `number | null` to separate missing or expired data from `0`.
5. **Compute rates and verdicts.** The server computes `perDay` rates on `active` windows that ran for at least one hour, then compares each `active` version against the nearest older `active` version (`baselineVersionId`). Rate metrics compare `perDay`, and non-rate metrics compare raw `value`. Verdicts are `improved`, `regressed`, `changed`, `no_change`, or `insufficient_data` (with reason `window_too_short` or `low_sample_count` when `current.value + baseline.value < minSampleCount`).

## Integrating your plugin

Type definitions live in [`server/types.ts`](./server/types.ts), [`public/types.ts`](./public/types.ts), and [`common/types.ts`](./common/types.ts). For a live production example, see [`create_alerting_insights_provider.ts`](../alerting_v2/server/lib/change_history_insights/create_alerting_insights_provider.ts).

### 1. Declare the optional plugin dependency

Add `changeHistoryInsights` under `optionalPlugins` in your plugin's `kibana.jsonc`, and add `@kbn/change-history-insights-plugin` to `kbn_references` in `tsconfig.json` (then regenerate `moon.yml` with `node scripts/regenerate_moon_projects.js --update`).

```json
{
  "plugin": {
    "optionalPlugins": ["changeHistoryInsights"]
  }
}
```

### 2. Register a server provider

Register your object type during server `setup()`. The framework passes `ctx.esClient.asCurrentUser` and `ctx.savedObjectsClient` into `authorize` and `getMetrics` so queries respect the caller's privileges and space by default.

```ts
import type { InsightsProvider } from '@kbn/change-history-insights-plugin/server';

const myProvider: InsightsProvider = {
  id: 'my-object',
  label: 'My objects',
  changeHistoryScope: {
    module: 'my-module',
    dataset: 'my-dataset',
    objectType: 'my-object',
  },
  requiredPrivileges: ['read_my_objects'],
  metrics: [
    {
      id: 'errors',
      label: 'Errors',
      format: 'number',
      computePerDayRate: true,
      lowerIsBetter: true,
      minSampleCount: 5,
    },
  ],

  async authorize({ savedObjectsClient }, objectId) {
    const savedObject = await savedObjectsClient.get<{ name: string }>('my-object', objectId);
    return { title: savedObject.attributes.name };
  },

  isInactiveVersion: (doc) => doc.object.snapshot.enabled === false,

  summarizeChange: (current, previous) =>
    previous ? 'Updated configuration' : 'Created',

  async getMetrics({ esClient, spaceId }, { objectId, windows }) {
    if (windows.length === 0) {
      return {};
    }

    const response = await esClient.asCurrentUser.search({
      index: 'my-events-*',
      ignore_unavailable: true,
      size: 0,
      track_total_hits: false,
      query: {
        bool: {
          filter: [
            { term: { 'kibana.space_id': spaceId } },
            { term: { 'object.id': objectId } },
          ],
        },
      },
      aggs: {
        windows: {
          date_range: {
            field: '@timestamp',
            keyed: true,
            ranges: windows.map(({ versionId, from, to }) => ({ key: versionId, from, to })),
          },
        },
      },
    });

    const buckets = response.aggregations?.windows?.buckets ?? {};
    return Object.fromEntries(
      windows.map(({ versionId }) => [
        versionId,
        { errors: buckets[versionId]?.doc_count ?? null },
      ])
    );
  },
};

// Inside your plugin's server setup():
plugins.changeHistoryInsights?.registerProvider(myProvider);
```

If your object type stores history under a dynamic `module` (such as classic alerting rules split by solution), omit `changeHistoryScope` from the provider object and return `{ title, changeHistoryScope }` from `authorize`. If your metrics live in an internal system data stream that end users cannot query directly (such as `.rule-events`), query through your plugin's own authorized internal client inside `getMetrics` and filter by `spaceId`.

### 3. Embed the UI or fetch raw data

In browser code, read `plugins.changeHistoryInsights` from your plugin's `start()` dependencies. `ChangeHistoryInsights` is lazy-loaded with `React.lazy` and `Suspense` and pre-bound to `core.http`.

Render the drop-in component by passing `providerId` and `objectId`:

```tsx
const ChangeHistoryInsights = plugins.changeHistoryInsights?.ChangeHistoryInsights;

{ChangeHistoryInsights && (
  <ChangeHistoryInsights providerId="my-object" objectId={objectId} />
)}
```

Or fetch the typed response directly for custom badges, banners, or preloaded rendering:

```tsx
const data = await plugins.changeHistoryInsights?.getInsights({
  providerId: 'my-object',
  objectId,
  limit: 10,
});

// You can also pass preloaded data directly to the same component:
{ChangeHistoryInsights && data && <ChangeHistoryInsights data={data} />}
```

## Authorization model

- Every request requires an authenticated Kibana user (`authRequired` defaults to `true`) and internal origin access (`access` defaults to `'internal'`).
- The route opts out of static route-level `security.authz` because each registered provider owns its own privileges.
- `requiredPrivileges` and `provider.authorize(ctx, objectId)` always execute in the request's `spaceId` before `.kibana_change_history` is read with `asInternalUser`.
- `ProviderRequestContext` exposes only `esClient.asCurrentUser`, preventing accidental privilege escalation when providers query event indices.

## Testing

Run unit tests:

```bash
node scripts/jest x-pack/platform/plugins/shared/change_history_insights
```

Run integration tests against a real Elasticsearch cluster:

```bash
node scripts/jest_integration --config=x-pack/platform/plugins/shared/change_history_insights/integration_tests/jest.integration.config.js
```
