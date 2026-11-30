# Change history insights

Correlates Kibana object change history versions with Elasticsearch activity metrics.

## Goal

Change history records what changed in a Kibana object and when it changed, but it does not show how that change affected behavior. This plugin joins version windows from `.kibana_change_history` with activity metrics from Elasticsearch so users can compare how an object behaved during each version.

The plugin delivers three things in one place:

- A server registry where Kibana plugins register an object type and its metrics query.
- A shared explorer page where a user picks a registered object type and an object to inspect its version metrics.
- An embeddable React component and a raw data fetcher on the public plugin contract so teams can show insights inside their own pages.

## Enabling the plugin

The plugin is off by default. Set `xpack.change_history_insights.enabled: true` in `kibana.yml` to enable it. When it is disabled, core never loads the plugin, so other plugins see `plugins.changeHistoryInsights` as `undefined` and skip their integration.

The explorer app registers with `visibleIn: []`. It does not appear in the Management navigation or global search, so users who cannot use any provider never see an empty page. It stays reachable by URL at `/app/changeHistoryInsights`.

## Architecture

Everything starts in one plugin at `x-pack/platform/plugins/shared/change_history_insights`. A plugin owns a runtime registry, central HTTP routes, and the shared explorer page. Stateless packages such as `@kbn/change-history` and `@kbn/change-history-ui` cannot own routes or cross-plugin discovery without every adopting team writing its own HTTP endpoints and browser adapters.

Other plugins integrate without adding routes:

1. Add `"changeHistoryInsights"` to `optionalPlugins` in `kibana.jsonc`.
2. Call `plugins.changeHistoryInsights?.registerProvider(...)` in server `setup()`.
3. Render `plugins.changeHistoryInsights?.ChangeHistoryInsights` or call `plugins.changeHistoryInsights?.getInsights(...)` from public `start()`.

The public component is lazy-loaded with `React.lazy` and `Suspense` and pre-bound to `core.http`, matching the pattern in `triggersActionsUi`. If direct package imports are needed later, the React component and hook can move into a standalone UI package without changing their props.

## How a request runs

A request to `GET /internal/change_history_insights/providers/{providerId}/objects/{objectId}` runs in four steps and uses two Elasticsearch queries for Elasticsearch-backed providers:

1. **Authorize the caller.** The framework checks the provider's `requiredPrivileges` in the request space and calls the mandatory `provider.authorize(ctx, objectId)`.
2. **Fetch version history.** The framework queries `.kibana_change_history` with `core.elasticsearch.client.asInternalUser` via `@kbn/change-history`, over-fetching `limit + 1` items (default `limit` is 10).
3. **Build version windows.** Pure functions turn consecutive history items into contiguous `[from, to)` `VersionWindow` intervals, assign each window a `state`, clamp inverted timestamps, and compute `changeSummary` from adjacent snapshots.
4. **Fetch metrics in one batch.** The framework calls `provider.getMetrics(ctx, { objectId, windows })` once with every `active` and `inactive` window. An Elasticsearch provider runs a single `date_range` aggregation over those windows instead of one query per version. The framework then computes `perDay` rates for count metrics on `active` windows and suppresses extrapolated rates on windows shorter than one hour.

### Version window states

`VersionWindow.state` is a `VersionWindowState`:

- `active` means the version was live and running. It gets raw values, `perDay` rates, comparison bars, and deltas against the previous `active` version.
- `inactive` means the version was live but switched off, such as a disabled rule. A provider opts in by implementing `isInactiveVersion(document)`. The window keeps its real duration and is still passed to `getMetrics`, so a raw count of `0` shows that a disabled rule stopped firing. It gets no `perDay` rate, no comparison bar, and no delta, and it is never used as a comparison baseline. After a disable and re-enable cycle, the re-enabled version is compared with the last `active` version before the disable.
- `deleted` marks a deletion entry. It is a zero-length window that is never current and is not passed to `getMetrics`.

## Contracts

### Server provider registration

```ts
export interface ChangeHistoryScope {
  readonly module: string;
  readonly dataset: string;
  readonly objectType: string;
}

export interface MetricDefinition {
  readonly id: string;
  readonly label: string;
  readonly format?: 'number' | 'percent' | 'duration_ms';
  readonly computePerDayRate?: boolean;
  readonly lowerIsBetter?: boolean;
}

export interface ProviderRequestContext {
  readonly request: KibanaRequest;
  readonly spaceId: string;
  readonly esClient: {
    readonly asCurrentUser: ElasticsearchClient;
  };
  readonly savedObjectsClient: SavedObjectsClientContract;
}

interface InsightsProviderBase {
  readonly id: string;
  readonly label: string;
  readonly metrics: readonly MetricDefinition[];
  readonly requiredPrivileges?: readonly string[];
  getMetrics(
    ctx: ProviderRequestContext,
    params: { readonly objectId: string; readonly windows: readonly VersionWindow[] }
  ): Promise<Readonly<Record<string, Readonly<Record<string, number | null>>>>>;
  summarizeChange?(
    current: ChangeHistoryDocument,
    previous?: ChangeHistoryDocument
  ): string | undefined;
  isInactiveVersion?(document: ChangeHistoryDocument): boolean;
  searchObjects?(
    ctx: ProviderRequestContext,
    params: { readonly search?: string; readonly size?: number }
  ): Promise<readonly { readonly id: string; readonly title: string }[]>;
}

export type InsightsProvider =
  | (InsightsProviderBase & {
      readonly changeHistoryScope: ChangeHistoryScope;
      authorize(ctx: ProviderRequestContext, objectId: string): Promise<{ readonly title?: string }>;
    })
  | (InsightsProviderBase & {
      readonly changeHistoryScope?: undefined;
      authorize(
        ctx: ProviderRequestContext,
        objectId: string
      ): Promise<{ readonly title?: string; readonly changeHistoryScope: ChangeHistoryScope }>;
    });
```

`changeHistoryScope` is a discriminated union because some domains use a static `(module, dataset, objectType)` tuple (such as `alerting_v2` and dashboards) while others resolve `module` per object (such as alerting v1 rules). Metric values are `number | null` to separate missing or expired data from zero.

### HTTP routes

- `GET /internal/change_history_insights/providers` returns metadata for the providers the caller has privileges to read.
- `GET /internal/change_history_insights/providers/{providerId}/objects?search=&size=` calls `provider.searchObjects` for the explorer object picker.
- `GET /internal/change_history_insights/providers/{providerId}/objects/{objectId}?limit=10` returns `ObjectInsightsResponse` with `metricDefinitions`, `versions` (newest first), and `hasMore`.

### Public browser contract

```ts
export interface ChangeHistoryInsightsPublicStart {
  readonly ChangeHistoryInsights: React.ComponentType<
    | { readonly providerId: string; readonly objectId: string; readonly limit?: number }
    | { readonly data: ObjectInsightsResponse }
  >;
  readonly getInsights: (params: {
    readonly providerId: string;
    readonly objectId: string;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }) => Promise<ObjectInsightsResponse>;
}
```

## Authorization

All routes derive `spaceId` from the request and pass it to privilege checks, `savedObjectsClient`, `@kbn/change-history`, and `provider.getMetrics`.

- Routes opt out of static route-level authz with a specific delegation reason because each provider defines its own privileges.
- When `security.authz.mode.useRbacForRequest(req)` is true, the framework verifies `provider.requiredPrivileges` via `security.authz.checkPrivilegesWithRequest(req).atSpace(spaceId, ...)` before running any handler.
- `provider.authorize(ctx, objectId)` always runs before `.kibana_change_history` is read with `asInternalUser`.
- `ProviderRequestContext` exposes only `asCurrentUser` so providers cannot read restricted indices with internal privileges by accident. Providers backed by internal system data streams (such as `.rule-events`) query through their own authorized plugin service.
- `GET /providers` filters out providers whose `requiredPrivileges` the caller does not hold.

## Initial scope

- **First provider.** `alerting_v2` registers `'alerting-v2-rule'` using static scope `('alerting-v2', 'rules', 'alerting-rule')`, privileges `ALERTING_V2_API_PRIVILEGES.rules.read` and `ALERTING_V2_API_PRIVILEGES.alerts.read`, a single `date_range` aggregation over `.rule-events`, and `isInactiveVersion` that marks versions whose rule snapshot has `enabled: false`.
- **Deferred.** Dashboard insights are out of initial scope because `core.userActivity` writes to logging appenders rather than a built-in Elasticsearch data stream.
