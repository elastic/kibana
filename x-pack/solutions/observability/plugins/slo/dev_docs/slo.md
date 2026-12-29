# SLO

Starting in 8.8, SLO is enabled by default. SLO is GA since 8.12


## Development & testing

1. Data generation

> [!TIP]
> The following commands uses [kbn-data-forge](../../../../../platform/packages/shared/kbn-data-forge/README.md) to generate some data for developping or testing SLOs

Basic command to generate 7 days of data with a couple of services:
```sh
node x-pack/scripts/data_forge.js \
	--events-per-cycle 100 \
	--lookback now-7d  \
	--dataset fake_stack \
	--install-kibana-assets \
	--kibana-url http://localhost:5601/kibana
```

Command to generate data for 7 days, including some ephemeral project ids. This is useful for working on the groupBy feature:
```sh
node x-pack/scripts/data_forge.js \
	--events-per-cycle 50 \
	--lookback now-7d \
	--ephemeral-project-ids 10 \
	--dataset fake_stack \
	--install-kibana-assets \
	--kibana-url http://localhost:5601/kibana
```

Get help with the data forge tool: `node x-pack/scripts/data_forge.js --help`

2. Create SLOs

> [!TIP]
> Using the API is possible, but to prevent this document of becoming out of date, we refer to the [openAPI](../docs/openapi/slo/bundled.yaml) specification instead.
> Using the UI for developping/testing is the simpler approach.


Start your kibana instance as usual, and open [kibana](http://localhost:5601/kibana/app/observability/slos). You might need to use the correct base path for your setup.
On this page, you'll be able to create SLOs.


> [!WARNING]
> Wait for the data to be fully generated (it can take a few minutes to a couple of hours depending of the settings you use).
> Inspect the created Kibana dashboards to know when the lookback period is generated.


With the data generated from the above section, the easiest SLO you can setup would be:

> **Type**: Custom Query
>
> **Index**: Admin Console
>
> **Good** (query): `http.response.status_code < 500`
>
> **Total** (query): `http.response.status_code : *`
>
> **Group By** (optional): `url.domain` or `host.name` or `none`


3. Smoke testing

Testing the following screens should be enough:

- Create SLO form
- Edit SLO form
- Clone SLO form
- SLO List page
  - Sort SLO action
  - Group SLO action
  - Pagination List
  - Delete SLO modal
  - Reset SLO modal
  - Check other actions as well
- SLO Details page
  - View SLO details charts
  - View SLO history charts
  - View SLO related alerts tab
  - Create SLO burn rate rule
  - Update SLO burn rate rule


## Supported SLI

We currently support the following SLI:

- APM Transaction Error Rate, known as APM Availability
- APM Transaction Duration, known as APM Latency
- Custom Query
- Custom Metric
- Histogram Metric
- Timeslice Metric
- Synthetics

For the **APM** SLIs, customer can provide the service, environment, transaction name and type to configure them. For the **APM Latency** SLI, a threshold in milliseconds needs to be provided to discriminate the good and bad responses (events). For the **APM Availability** SLI, we use the `event.outcome` as a way to discriminate the good and the bad responses(events). The API supports an optional kql filter to further filter the apm data.

The **Custom Query** SLI requires an index pattern, an optional filter query, a numerator query, and denominator query. A custom `timestampField` can be provided to override the default @timestamp field.

The **Custom Metric** SLI requires an index pattern, an optional filter query, a set of metrics for the numerator, and a set of metrics for the denominator. A custom `timestampField` can be provided to override the default @timestamp field.

The **Histogram Metric** SLI requires an index pattern, an optional filter query, and an optional `timestampField`. `good` represents the numerator and `total` represents the denominator, and both require the following fields:

* field - the histogram field used to aggregate good/total events.
* aggregation - type of aggregation to use, limited to `value_count` or `range`.
* from - if the `range` aggregation is used, this defines the starting value of the range.
* to - if the `range` aggregation is used, this defines the ending value of the range.


## SLO configuration

### Time window

We support **calendar aligned** and **rolling** time windows.

**Rolling time window:** Limited to 7d, 30d or 90d and `type: rolling`. SLOs defined with such time window, will only considere the SLI data from the last duration period as a moving window.

**Calendar aligned time window:** Requires a duration, limited to `1M` for monthly or `1w` for weekly, and `type: calendarAligned`.

### Budgeting method

An SLO can be configured with an **occurrences** or **timeslices** budgeting method.

An **occurrences** budgeting method uses the number of **good** and **total** events during the time window.

A **timeslices** budgeting method uses the number of **good slices** and **total slices** during the time window. A slice is an arbitrary time window (smaller than the overall SLO time window) that is either considered good or bad, calculated from the timeslice threshold and the ratio of good over total events that happened during the slice window.

For example, defining a **timeslices** budgeting method with a `95%` slice threshold and `5m` slice window means that a 1 week SLO is split in 2,016 slices (`7*24*60 / 5`); for a 99% SLO target there will be approximately 20 minutes of available error budget. Each bucket is either good or bad depending on the ratio of good over total events during that bucket, compared to the slice threshold of 95%.

### Objective

The target objective is the value the SLO needs to meet during the time window.
If a **timeslices** budgeting method is used, we also need to define the **timesliceTarget** which can be different than the overall SLO target.

### Optional settings

The default settings should be sufficient for most users, but if needed, the following properties can be overwritten:

- **syncDelay**: The ingest delay in the source data, defaults to `1m`
- **frequency**: How often do we query the source data, defaults to `1m`
- **preventInitialBackfill**: A boolean preventing the backfill of the entire lookback window defined on the SLO. Useful for performance reason.
- **syncField**: The field to use for syncing the source data with the transform. Default to the sli timestampField. It is highly recommended to use an `event.ingested` or similar field.

## SLI index rounding

The SLI rollup data of every SLO is written to dated SLI indices (`.slo-observability.sli-v3.x.YYYY-MM-DD`). The rounding, the period covered by one index (monthly, weekly or daily), is a global SLO setting shared by every space and every resources version. It requires a platinum license.

### Setting the rounding

The **Global** tab of the SLO settings page, or `PUT /api/observability/slo_settings/global` with `{ "sliIndexRounding": { "rounding": "weekly" } }`, one of `monthly`, `weekly` or `daily`. The Global tab also shows the rounding schedule. With no saved value, the default rounding applies; a saved value can be changed but not removed. Requires SLO `All` on all spaces (the `delete_index` privilege is only needed to change the SLI retention). There is no `kibana.yml` override.

The default rounding is measured once, when the rounding schedule is created, stored in the global settings saved object as `internal.defaultRounding`, and not measured again: the documents written per day over the latest 7 complete UTC days, summed across the dated SLI indices of every `v3.x` version. Below 6M documents per day it is monthly, below 27M weekly, and daily above. When the volume cannot be measured, it is monthly.

A rounding change applies from the first UTC midnight at least 5 minutes away, or from the start of the pending segment when it is at least 5 minutes away (see [Rounding schedule](#rounding-schedule)). The PUT waits for the resource installer lock (up to 30 seconds, like the startup install), saves the settings and converges the rounding schedule and the routing pipeline under it, and answers with the converged schedule. It answers 503 and saves nothing when the lock stays held, and 409 and saves nothing when the schedule is full (100 segments) and the rounding needs a new segment. When the convergence fails after the save, the PUT answers 503, asks `slo:resources-reconcile-task` to run soon, and the hourly run stays the fallback. `GET /api/observability/slo_settings/global` returns the rounding schedule in `sliIndexRounding.schedule`.

### Sizing guidance

An SLI document is about 130 bytes. A shard of ~50 GB holds ~390M documents, so a monthly index fits about 12M documents per day and a weekly one about 55M. Every SLO instance writes one document per minute (1,440 per day). Keep the default unless the SLI data grows a lot after the schedule was created: then pick `weekly` above ~6M documents per day (about 4,000 SLO instances) and `daily` above ~27M (about 19,000 SLO instances).

### Rounding schedule

The rounding schedule is an ordered list of segments: `{ from, rounding }`. A document goes to the dated index of the last segment whose `from` is at or before its `@timestamp`. A segment in effect never changes, so a rollup bucket rewritten by a transform lands in the index of the original document, and reads across `.slo-observability.sli-v3*` never count it twice:

- a rounding change adds a segment starting at the first UTC midnight at least 5 minutes away, which leaves the routing pipeline time to follow;
- a pending segment starting at least 5 minutes away is changed in place, keeping its start;
- such a pending segment is dropped when the rounding returns to the rounding in effect;
- a pending segment starting within 5 minutes counts as in effect.

When the routing pipeline update fails after a schedule write, the installer restores the previous schedule with a version-checked write and renders the pipeline from it again, so both keep the previous rounding until the next run.

The resource installer is the only writer of the schedule, kept in the global SLO settings saved object. It is created once:

- with `[{ from: null, rounding }]` when no dated SLI index exists;
- otherwise with `[{ from: null, rounding: legacy }, { from: cutover, rounding }]`, where `cutover` is the first UTC month start at least 7 days away.

`legacy` keeps the rounding each resources version used before the schedule: monthly before 3.6, daily for 3.6, monthly after 3.6.

### Routing pipeline and migration

The `.slo-observability.sli.routing-v3` ingest pipeline is rendered from the schedule and installed by the resource installer: recreating it routes every document as before. Each per-SLO SLI pipeline passes its index prefix and legacy rounding to it, then runs `slo-rollup-global@custom` and `slo-<id>@custom` as before.

The `slo:resources-reconcile-task` task migrates the existing per-SLO SLI pipelines of every `v3.x` version in place: it replaces their `date_index_name` processor with a call to the routing pipeline, without a revision bump, a reset or data deletion. A pipeline whose index prefix does not match its resources version is skipped and logged. The migrated pipelines are written by the `kibana_system` user.

> [!NOTE]
> While the routing pipeline is missing, SLI documents fail to index and the transforms retry from their last checkpoint, with no missing or duplicated bucket once it is back. An SLO with `preventInitialBackfill` only rewrites its recent buckets: an outage longer than its range loses the buckets in between.

### Release note

SLI rollup data is now written to monthly indices by default instead of daily ones (since 9.3.0), which cuts the number of SLO shards. Existing daily indices keep being used until the first UTC month start at least 7 days after the upgrade. SLO global admins can choose a monthly, weekly or daily rounding on the Global tab of the SLO settings page or with the global SLO settings API; a change applies from the first UTC midnight at least 5 minutes away to every SLO, without a reset.

## SLI retention

SLI retention deletes the SLI data older than a retention period. It is a global SLO setting, shared by every space, and is **disabled by default**. It requires a platinum license.

### Setting the retention period

- **Global SLO settings**: the **Global** tab of the SLO settings page, or `PUT /api/observability/slo_settings/global` with `{ "sliRetention": { "enabled": true, "periodDays": 365 } }`. Requires SLO `All` on all spaces and the `delete_index` privilege on `.slo-observability.sli-*`.
- **`kibana.yml` override**: `xpack.slo.sliRetention: { enabled: true, periodDays: 365 }`. When set, it takes precedence over the stored setting. The API and the UI still save a value, but it only takes effect once the override is removed: removing the override can then enable deletion or shorten the retention period. Set the same value on every Kibana node: the task applies the value of the node it runs on.

The retention period is a number of days between 180 and 3650, 365 by default.

### What gets deleted

The `slo:sli-retention-task` task runs once a day as the `kibana_system` user. On each run, it checks the license and reads the effective setting (the `kibana.yml` override, else the stored setting, else the default), and does nothing when the license is below platinum or SLI retention is disabled.

When enabled, it deletes the dated SLI indices (`.slo-observability.sli-v3.x.YYYY-MM-DD`) of every `v3.x` resources version whose whole period ends before `now - retention period`. The index name does not tell its rounding, so the period end is conservative:

- an index dated on the 1st of a month may hold the whole month: its period ends at the start of the next month;
- any other index may hold a week: its period ends 7 days after its date.

Whole indices are deleted, never single documents. The base SLI indices, the summary, temporary summary and composite summary indices, and the health data stream are never deleted.

> [!WARNING]
> The next daily run after SLI retention is enabled, or after the retention period is decreased, deletes the data older than the retention period. This includes removing a `kibana.yml` override that hid a stored setting. Deleted SLI data cannot be recovered.

## Empty SLI index cleanup

The `slo:sli-empty-index-cleanup-task` task deletes the SLI indices that hold no document and can no longer receive any. It runs once a day as the `kibana_system` user, is **enabled by default**, and requires a platinum license, checked on each run. It is independent of SLI retention.

Set `xpack.slo.sliEmptyIndexCleanupTaskEnabled: false` in `kibana.yml` to disable it: the task is then unscheduled.

On each run, it reads the documents count of every open SLI index and deletes the empty dated SLI indices (`.slo-observability.sli-v3.x.YYYY-MM-DD`) of every `v3.x` resources version whose period ends more than 91 days ago (the longest SLO time window and transform backfill, 90 days, plus one day). The period end is the same conservative one as for SLI retention.

It never deletes an index that holds documents, a closed index, an index whose health is not green or yellow, a base SLI index (`.slo-observability.sli-v3.x`, of any resources version), nor the summary, temporary summary and composite summary indices or the health data stream.

> [!NOTE]
> The documents count leaves out the documents not refreshed yet, and a search-idle shard can go a long time without a refresh. A transform backfill that writes into an empty index before its next refresh, or between the stats read and the deletion, loses those documents. This is unlikely for indices more than 91 days old, and a reset of the SLO recomputes them.

## Example

### Availability

<details>
<summary>99% availability for GET /api over the last 30 days</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionErrorRate",
		"params": {
			"environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "30d",
		"type": "rolling"
	},
	"budgetingMethod": "occurrences",
	"objective": {
		"target": 0.99
	}
}'
```

</details>

<details>
<summary>95% availability for GET /api monthly aligned</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionErrorRate",
		"params": {
			"environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "1M",
		"type": "calendarAligned"
	},
	"budgetingMethod": "occurrences",
	"objective": {
		"target": 0.95
	}
}'
```

</details>

<details>
<summary>90% availability for GET /api over the last week (5m timeslices)</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionErrorRate",
		"params": {
            "environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "7d",
		"type": "rolling"
	},
	"budgetingMethod": "timeslices",
	"objective": {
		"target": 0.90,
		"timesliceTarget": 0.86,
		"timesliceWindow": "5m"
	}
}'
```

</details>

### Latency

<details>
<summary>99% of GET /api under 500ms over the last week</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionDuration",
		"params": {
			"environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"threshold": 500,
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "7d",
		"type": "rolling"
	},
	"budgetingMethod": "occurrences",
	"objective": {
		"target": 0.99
	}
}'
```

</details>

<details>
<summary>95% of GET /api under 500ms over the last week (1m timeslices)</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionDuration",
		"params": {
			"environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"threshold": 500,
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "7d",
		"type": "rolling"
	},
	"budgetingMethod": "timeslices",
	"objective": {
		"target": 0.95,
		"timesliceTarget": 0.90,
		"timesliceWindow": "1m"
	}
}'
```

</details>

<details>
<summary>99.9% of GET /api under 500ms weekly aligned (5m timeslices)</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.apm.transactionDuration",
		"params": {
			"environment": "production",
			"service": "o11y-app",
			"transactionType": "request",
			"transactionName": "GET /api",
			"threshold": 500,
			"index": "metrics-apm*"
		}
	},
	"timeWindow": {
		"duration": "1w",
		"type": "calendarAligned"
	},
	"budgetingMethod": "timeslices",
	"objective": {
		"target": 0.999,
		"timesliceTarget": 0.95,
		"timesliceWindow": "5m"
	}
}'
```

</details>

### Custom Query

<details>
<summary>98.5% of 'logs lantency < 300ms' for 'groupId: group-0' over the last 7 days</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.kql.custom",
		"params": {
			"index": "high-cardinality-data-fake_logs*",
			"good": "latency < 300",
			"total": "",
			"filter": "labels.groupId: group-0",
			"timestampField": "custom_timestamp"
		}
	},
	"timeWindow": {
		"duration": "7d",
		"type": "rolling"
	},
	"budgetingMethod": "occurrences",
	"objective": {
		"target": 0.985
	}
}'
```

</details>

### Custom Metric

<details>
<summary>95.0% of events are processed over the last 7 days</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
	"name": "My SLO Name",
	"description": "My SLO Description",
	"indicator": {
		"type": "sli.metric.custom",
		"params": {
			"index": "high-cardinality-data-fake_stack.message_processor-*",
      "good": {
        "metrics": [
          {
            "name": "A",
            "aggregation": "sum",
            "field": "processor.processed"
          }
        ],
        "equation": "A"
      },
			"total": {
        "metrics": [
          {
            "name": "A",
            "aggregation": "sum",
            "field": "processor.accepted"
          }
        ],
        "equation": "A"
      },
			"filter": "",
			"timestampField": "@timestamp"
		}
	},
	"timeWindow": {
		"duration": "7d",
		"type": "rolling"
	},
	"budgetingMethod": "occurrences",
	"objective": {
		"target": 0.95
	}
}'
```

</details>

### Custom Histogram

<details>
<summary>95.0% of transactions with latency between 0 and 300ms over the last 7 days</summary>

```
curl --request POST \
  --url http://localhost:5601/cyp/api/observability/slos \
  --header 'Authorization: Basic ZWxhc3RpYzpjaGFuZ2VtZQ==' \
  --header 'Content-Type: application/json' \
  --header 'kbn-xsrf: oui' \
  --data '{
    "name": "My SLO Name",
    "description": "My SLO Description",
    "indicator": {
        "type": "sli.histogram.custom",
        "params": {
            "filter": "",
            "index": "transactions-*",
            "timestampField": "custom_timestamp",
            "good": {
                "aggregation": "range",
                "field": "latency",
                "from": 0,
                "to": 300
            },
            "total": {
                "aggregation": "value_count",
                "field": "latency"
            }
        }
    },
    "timeWindow": {
        "duration": "7d",
        "type": "rolling"
    },
    "budgetingMethod": "occurrences",
    "objective": {
        "target": 0.95
    }
}'
```
</details>