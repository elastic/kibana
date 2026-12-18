# APM Telemetry

In order to learn about our customers' usage and experience of APM, we collect
two types of telemetry, which we'll refer to here as "Data Telemetry" and
"Behavioral Telemetry."

This document will explain how they are collected and how to make changes to
them.

[The telemetry repository has information about accessing the clusters](https://github.com/elastic/telemetry#i-just-want-to-see-the-data).
Telemetry data is uploaded to the "xpack-phone-home" indices.

## Data Telemetry

Information that can be derived from a cluster's APM indices is queried and sent
to the telemetry cluster using the
[Usage Collection plugin](../../../../../../src/platform/plugins/shared/usage_collection/README.mdx).

During the APM server-side plugin's setup phase a
[Saved Object](https://www.elastic.co/guide/en/kibana/master/managing-saved-objects.html)
for APM telemetry is registered and a
[task manager](../../../../../platform/plugins/shared/task_manager/README.md) task is registered and started.
The task periodically queries the APM indices and saves the results in the Saved
Object, and the usage collector periodically gets the data from the saved object
and uploads it to the telemetry cluster.

Once uploaded to the telemetry cluster, the data telemetry is stored in
`stack_stats.kibana.plugins.apm` in the xpack-phone-home index.

### Collect a new telemetry field

In order to collect a new telemetry field you need to add a task which performs the query that collects the data from the cluster.

All the available tasks are [here](https://github.com/elastic/kibana/blob/main/x-pack/solutions/observability/plugins/apm/server/lib/apm_telemetry/collect_data_telemetry/tasks.ts)

### Debug telemetry

The following endpoint will run the `apm-telemetry-task` which is responsible for collecting the telemetry data and once it's completed it will return the telemetry attributes.

```
GET /internal/apm/debug-telemetry
```

### Updating Data Telemetry Mappings

In order for fields to be searchable on the telemetry cluster, they need to be
added to the cluster's mapping. The mapping is defined in
[the telemetry repository's xpack-phone-home template](https://github.com/elastic/telemetry/blob/main/legacy/config/templates/xpack-phone-home.json).

The mapping for the telemetry data is here under `stack_stats.kibana.plugins.apm`.

The mapping used there corresponds with the the [`apmSchema`](../server/lib/apm_telemetry/schema.ts) object. The telemetry tooling parses this file to generate its schemas, so some operations in this file (like doing a `reduce` or `map` over an array of properties) will not work.

The `schema` property of the `makeUsageCollector` call in the [`createApmTelemetry` function](../server/lib/apm_telemetry/index.ts) contains the `apmSchema`.

When adding a task, the key of the task and the `took` properties need to be added under the `tasks` properties in the mapping, as when tasks run they report the time they took.

The queries for the stats are in the [collect data telemetry tasks](../server/lib/apm_telemetry/collect_data_telemetry/tasks.ts).

The collection tasks also use the [`APMDataTelemetry` type](../server/lib/apm_telemetry/types.ts) which also needs to be updated with any changes to the fields.

Running `node scripts/telemetry_check --fix` from the root Kibana directory will update the schemas which should automatically notify the Infra team when a pull request is opened so they can update the mapping in the telemetry clusters.

Running `node scripts/test/jest --updateSnapshot` from the `x-pack/solutions/observability/plugins/apm` directory will update the
mappings snapshot used in the jest tests.

## Behavioral Telemetry

Behavioral telemetry is recorded with the ui_metrics and application_usage methods from the Usage Collection plugin.

Please fill this in with more details.

## Event based telemetry

Event-based telemetry (EBT) allows sending raw or minimally prepared data to the telemetry endpoints.

EBT is part of the core analytics service in Kibana (see the [`@kbn/core-analytics-browser` README](../../../../../../src/core/packages/analytics/browser/README.md)). APM uses it in two ways: custom events reported through the APM `TelemetryService`, and click tracking.

#### Collect a new event type

The existing events are listed in the `TelemetryEventTypes` enum in [types.ts](../public/services/telemetry/types.ts). To add one:

1. In [types.ts](../public/services/telemetry/types.ts), add a value to `TelemetryEventTypes`, a params interface, an entry in the `TelemetryEvent` union, and a `report...` method to `ITelemetryClient`.
2. In [telemetry_events.ts](../public/services/telemetry/telemetry_events.ts), define the event with its `schema` (each property needs a `type` and a `_meta.description`) and add it to `apmTelemetryEventBasedTypes`. `TelemetryService.setup` registers every event in that list with the analytics service.
3. In [telemetry_client.ts](../public/services/telemetry/telemetry_client.ts), implement the method with `this.analytics.reportEvent(...)`.
4. Add the method to the two mocks that implement `ITelemetryClient`, otherwise type checking fails: [`telemetry_client_mock.ts`](../public/services/telemetry/__mocks__/telemetry_client_mock.ts) and `storybookTelemetry` in [`mock_apm_plugin_storybook.tsx`](../public/context/apm_plugin/mock_apm_plugin_storybook.tsx).
5. Call it from a component. The client is available as `telemetry` in the Kibana services, for example `const { services } = useKibana<ApmPluginStartDeps & ApmServices>();` and then `services.telemetry.reportSearchQuerySubmitted({ ... })` (see [`unified_search_bar`](../public/components/shared/unified_search_bar/index.tsx)).

Newer events use snake_case names (for example `service_flyout_viewed`).

In addition to the custom properties, analytics module automatically sends context properties. The list of the properties can be found [here](https://docs.elastic.dev/telemetry/collection/event-based-telemetry-context#browser-context)

#### Click tracking

Clicks are tracked by Core for the whole window. To make a click carry structured information, add `data-ebt-*` attributes with `getEbtProps` from [`@kbn/ebt-click`](../../../../../../src/platform/packages/shared/kbn-ebt-click/README.md), as in [`apm_services_table.tsx`](../public/components/app/service_inventory/service_list/apm_services_table.tsx). The README explains how it works and links the instrumentation guidelines. Note that `stopPropagation()` on the way up to `window` silently drops the click event.

#### How to check the events

To see the events in the browser while developing, set `logging.browser.root.level: DEBUG` in `config/kibana.dev.yml`, because most event messages are logged at the `debug` level.

In development, the events are sent to staging telemetry every hour and these events are stored in the `ebt-kibana-browser` dataview.

For instance, you can use a query like the following as an example to filter the apm event Search Query Submitted.

```
context.applicationId : "apm" and event_type : "Search Query Submitted"
```
