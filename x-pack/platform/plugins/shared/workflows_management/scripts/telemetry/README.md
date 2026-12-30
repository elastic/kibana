## Workflows telemetry data view script

`build_ebt_data_view.ts` adds a runtime field for each property of the Workflows event-based telemetry (EBT) events to the team's `workflows-telemetry` data view on a telemetry cluster. Run it after adding or changing a Workflows event, so that its properties can be filtered and charted.

The script only adds fields. A field that the data view already has is left as it is, and the script reports it if its type differs.

### Events

The script reads the events from the code, and keeps the `workflows_*` ones:

- Browser events: `workflowsTelemetryEvents` from `public/common/lib/telemetry/events/workflows`, and `runWorkflowExecutedEventType` and `libraryTelemetryEventTypes` from `@kbn/workflows-ui`.
- Server events: `registerLibraryEventTypes` from `server/library/telemetry/events`, `registerFormEventTypes` from `server/forms/form_events`, and `workflowExecutionEventSchemas` from `@kbn/workflows-execution-engine`.

If you register Workflows events somewhere else, add them to `getWorkflowsEvents` in the script.

### Data view conventions

- Each property `foo` becomes the runtime field `runtime_foo`.
- The scripts read the event from `params['_source']`, because `properties` is mapped as `flattened` in some EBT indices and as `object` in others.
- Booleans are emitted as the keywords `"true"` and `"false"`. Arrays emit one value per item.
- Nested properties, and types that a runtime field can't hold, are reported and left out.
- Two fields are computed from several properties:
  - `runtime_workflowKey` is the cluster UUID plus the workflow ID (`workflowId`, or each of `workflowIds` on delete events), because workflow IDs repeat across clusters.
  - `runtime_templateOrigin` reports the old origin `install` as `catalog`.

### Usage

Run from the repository root:

```bash
node -r @kbn/setup-node-env x-pack/platform/plugins/shared/workflows_management/scripts/telemetry/build_ebt_data_view.ts [options]
```

| Option | Default | Description |
|---|---|---|
| `--space=<id>` | `securitysolution` | The space of the data view. |
| `--data-view-id=<id>` | `workflows-telemetry-index-pattern` | The data view to update. |
| `--fields=<a,b>` | All the properties | Only these properties, with or without the `runtime_` prefix. |
| `--dry-run` | | Report what the script would add, without changing the data view. |
| `--print` | | Print the runtime field definitions as JSON, without contacting Kibana. |
| `--console` | | Print Dev Tools Console requests that add the fields, without contacting Kibana. |

To update a data view, set `KIBANA_URL` and `KIBANA_AUTH` (the whole `Authorization` header). Run with `--dry-run` first.

#### With an API key

1. For the staging cluster, log in with Vault (`vault login -method oidc`) with siem-team access, and read the URL and the API key from the secret that Security's `build_ebt_data_view.sh` uses (`x-pack/solutions/security/plugins/security_solution/scripts/telemetry`).
2. Run the script:

```bash
KIBANA_URL=<kibana url> KIBANA_AUTH="ApiKey <encoded key>" \
  node -r @kbn/setup-node-env x-pack/platform/plugins/shared/workflows_management/scripts/telemetry/build_ebt_data_view.ts --dry-run
```

To try it on your local Kibana, set `telemetry.localShipper: true` in `config/kibana.dev.yml`, so that Kibana indexes its events into the local `ebt-kibana-browser` and `ebt-kibana-server` indices, create a data view on them, and use `KIBANA_URL=http://localhost:5601 KIBANA_AUTH="Basic $(printf elastic:changeme | base64)" ... --space=default`.

#### With Dev Tools Console

Where you can't create an API key, `--console` prints one request per field:

1. Run the script with `--console`, and the same `--fields` and `--data-view-id` you would use otherwise.
2. Open Dev Tools Console in the space of the data view. Don't add `/s/<space>` to the paths: Console sends `kbn:` requests to the space it's open in.
3. Paste the requests and run them. A field that the data view already has answers 400, `already exists`, and stays as it is.

The data views on the staging and production clusters aren't copies of each other: update each one with this script, never by importing one cluster's data view into the other.

### Dashboards on this data view

- Every panel query must filter on the indexed `event_type` field. The data view's fields are scripts, so a query that filters on them alone runs the scripts on every event in the indices, and the dashboard hangs.
- Date charts should use an indexed date field, such as `@timestamp`, where every event has one. Lens filters a date chart's time range on that chart's own date field, not on the data view's time field, so a script field there is evaluated on every shard.
