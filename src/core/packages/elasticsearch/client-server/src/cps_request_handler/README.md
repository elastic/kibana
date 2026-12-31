# Cross-Project Search request handler

Cross-Project Search (CPS) lets a Serverless search span Elastic projects. Kibana sends a `project_routing` expression. Elasticsearch enforces access, executes the search and combines the results. [ElasticsearchService](/src/core/packages/elasticsearch/server-internal/src/elasticsearch_service.ts) enables the handler's routing behavior only on Serverless with `cps.cpsEnabled`.

## Which projects does the client select?

The [factory](cps_request_handler_factory.ts) chooses a default expression for the [transport](../create_transport.ts). For `asScoped(request, options).asCurrentUser`, the [options](/src/core/packages/elasticsearch/server/src/client/cluster_client.ts) mean:

| Options | Default `project_routing` |
| --- | --- |
| Omitted | `_alias:_origin` (`PROJECT_ROUTING_ORIGIN`), the origin project. The internal and secondary authorization clients also use this default. |
| `{ projectRouting: 'space' }` | The space's [named project routing expression](/src/platform/packages/shared/kbn-cps-server-utils/src/get_space_npre.ts), `@kibana_space_<id>_default`. The ID comes from `request.spaceId`, falling back to the default space, not from the URL. |
| `{ projectRouting: 'expression', value }` | `value` verbatim. The caller supplies a valid expression, for example [`PROJECT_ROUTING_ALL` (`_alias:*`)](/src/platform/packages/shared/kbn-cps-server-utils/src/constants.ts) for all projects. |

## Where does routing go?

With CPS enabled, the [request handler](cps_request_handler.ts) uses `params.meta.acceptedParams`, not the API name. It preserves a nonempty explicit value in the selected location, except for point-in-time searches with body routing.

1. **Query parameter:** if `query` accepts `project_routing`, this takes precedence. The handler sets `params.querystring.project_routing` unless the query string is already serialized. This keeps the alternating header and body lines of `msearch` and `msearch_template` intact. Injecting a JSON body would corrupt the NDJSON payload and Elasticsearch could return `illegal_argument_exception`.
2. **Body parameter:** if `body` accepts it, inject into `params.body`. A legacy flat list of accepted parameters that includes `project_routing` also takes this path. For a search with `body.pit`, remove body routing instead: the point in time already carries the scope chosen by `openPointInTime`.
3. **Unsupported or missing metadata:** don't inject. This matters for raw `transport.request()` calls.

## What happens when CPS is off?

Elasticsearch can reject `project_routing` on a non-CPS deployment. The handler strips it without consulting API metadata, even for raw requests. It checks the plain-object body, object query string and `params.bulkBody`:

- For an array, remove the field in place from each plain object, including both headers and search bodies. This is how the high-level client supplies `msearch` and `msearch_template` payloads before the transport serializes them.
- For serialized NDJSON, parse each line and rewrite only affected objects. Preserve empty and invalid lines.
- Leave buffers, streams and pre-serialized query strings untouched.

For a routing discrepancy, compare the [factory tests](cps_request_handler_factory.test.ts) with the [payload tests](cps_request_handler.test.ts). The [response listener](../configure_client.ts) combines the routing decision with the HTTP status in the `CPS request completed` debug log.
