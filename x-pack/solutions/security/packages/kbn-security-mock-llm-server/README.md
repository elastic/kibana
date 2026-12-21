# @kbn/security-mock-llm-server

An OpenAI-compatible mock LLM server for performance and load tests of AI features, such as
AlertZero Alert Triage, Attack Discovery and `ai.agent` workflow steps. It answers in a way that
lets those features finish a run, without calling a real model or spending tokens.

It is not meant to judge the quality of answers. Use evals for that.

## Run it

```sh
node x-pack/solutions/security/packages/kbn-security-mock-llm-server/scripts/start.cjs \
  --latency-p50 2000 --latency-p95 8000
```

| Flag               | Default                         | Description                                                        |
| ------------------ | ------------------------------- | ------------------------------------------------------------------ |
| `--port`           | `8090`                          | Port to listen on. `0` picks a free port.                          |
| `--host`           | `127.0.0.1`                     | Use `0.0.0.0` to accept traffic from other hosts.                  |
| `--latency-p50`    | `0`                             | Median response time in milliseconds.                              |
| `--latency-p95`    | same as p50                     | 95th percentile response time in milliseconds.                     |
| `--error-rate`     | `0`                             | Share of requests, from 0 to 1, answered with a 429 or 500.        |
| `--max-concurrent` | unlimited                       | Requests above this many in flight get a 429.                      |
| `--max-body-mb`    | `50`                            | Request bodies larger than this get a 413.                         |
| `--api-key`        | `MOCK_LLM_API_KEY`, else no key | Require `Authorization: Bearer <key>` or `api-key: <key>`.         |
| `--seed`           | current time                    | Seed for repeatable answers and delays; see How it answers.        |

Delays follow a log-normal distribution fitted to the p50 and p95, which is the long-tailed shape
real LLM response times have. A request whose client disconnects stops waiting and frees its slot,
and the stats count tokens only for answers that were delivered. Stop the server with Ctrl+C; it
logs its final stats.

### Routes

- `POST /v1/chat/completions`, or any path ending in `/chat/completions`, streaming or not
- `GET /_mock/stats`: request, error, tool and token counts, and the peak number of requests in flight
- `GET /_mock/requests`: the last 10 completion requests, up to 5 MB of request bodies, and the
  answers planned for them, to see what Kibana sent when a feature does not behave as expected
- `POST /_mock/reset`: resets the stats and the recent requests
- `GET /health`

## Run it as a service

A Kibana on Elastic Cloud cannot reach a laptop, so for runs against cloud projects the server is
built into a container image and hosted on Cloud Run. The image needs nothing from the Kibana
repo at runtime:

```sh
node x-pack/solutions/security/packages/kbn-security-mock-llm-server/scripts/build_container.cjs
```

This writes `target/container`, holding the bundled server and its `Dockerfile`, which is a
complete build context. The container is configured through the environment:

| Variable                  | Default   | Description                                                  |
| ------------------------- | --------- | ------------------------------------------------------------ |
| `MOCK_LLM_API_KEY`        | required  | The container refuses to start without one.                  |
| `PORT`                    | `8080`    | Set by Cloud Run.                                            |
| `MOCK_LLM_LATENCY_P50`    | `0`       | Median response time in milliseconds.                        |
| `MOCK_LLM_LATENCY_P95`    | same      | 95th percentile response time in milliseconds.               |
| `MOCK_LLM_ERROR_RATE`     | `0`       | Share of requests, from 0 to 1, answered with a 429 or 500.  |
| `MOCK_LLM_MAX_CONCURRENT` | unlimited | Requests above this many in flight get a 429.                |
| `MOCK_LLM_MAX_BODY_MB`    | `10`      | Request bodies larger than this get a 413.                   |
| `MOCK_LLM_SEED`           | time      | Seed for repeatable answers and delays.                      |

Perf runs deploy and delete one of these per run (see `@kbn/alertzero-perf`). To deploy one by
hand, with the API key in a Secret Manager secret of the same project and a service account of its
own that has no roles except reading that secret:

```sh
gcloud run deploy alertzero-mock-llm --project <project> --region us-central1 \
  --source x-pack/solutions/security/packages/kbn-security-mock-llm-server/target/container \
  --service-account <service account> \
  --allow-unauthenticated --min-instances 0 --max-instances 1 --concurrency 1000 \
  --cpu 1 --memory 512Mi --timeout 900 \
  --set-secrets MOCK_LLM_API_KEY=<secret>:<version> \
  --labels division=engineering,org=security,team=alertzero-common-layer,project=alertzero-perf
```

- `--allow-unauthenticated` lets Elasticsearch and Kibana call it with only the API key. Serverless
  projects have no static egress IPs, so the key is the access control. Every route except
  `/health` requires it, because `/_mock/requests` returns recent prompts.
- Without `--service-account`, Cloud Run runs as the Compute Engine default service account,
  which usually has broad project roles.
- A single instance caps the cost, and keeps `/_mock/stats` and `MOCK_LLM_MAX_CONCURRENT`
  meaningful for the whole service. Node answers thousands of concurrent requests from one
  instance because the mock only waits. With no minimum instances it costs nothing while idle.
- Memory, not CPU, limits the instance: each request in flight holds its body until it is
  answered. If a run sends large prompts at high concurrency, lower `MOCK_LLM_MAX_CONCURRENT` or
  raise `--memory` so that the bodies in flight fit.

## Point Kibana at it

Create an Elasticsearch inference endpoint with the `openai` service and the mock's URL. Kibana
takes a `chat_completion` endpoint id anywhere it takes a connector id, and calls through it go
via Elasticsearch, as EIS calls do:

```http
PUT _inference/chat_completion/mock-llm
{
  "service": "openai",
  "service_settings": {
    "url": "http://127.0.0.1:8090/v1/chat/completions",
    "api_key": "mock",
    "model_id": "mock-llm"
  }
}
```

Elasticsearch makes the calls, so the URL has to be reachable from Elasticsearch. A local
serverless Elasticsearch runs in Docker: start the mock with `--host 0.0.0.0` and use
`http://host.docker.internal:8090/v1/chat/completions`.

A `.gen-ai` connector with the `Other` provider also works, and keeps Elasticsearch out of the
path, but that connector type is deprecated:

```http
POST kbn:/api/actions/connector
{
  "name": "Mock LLM",
  "connector_type_id": ".gen-ai",
  "config": {
    "apiProvider": "Other",
    "apiUrl": "http://127.0.0.1:8090/v1/chat/completions",
    "defaultModel": "mock-llm",
    "enableNativeFunctionCalling": true
  },
  "secrets": { "apiKey": "mock" }
}
```

Then select the endpoint or connector where the feature picks its model. For AlertZero, assign it in GenAI
Settings > Model Settings to the efficient, balanced, frontier and template models tiers, and to
Agent Builder's **Fast models** (`agent_builder_fast`). Agent Builder sends conversation titles
and skill selection to Fast models, not to the model a workflow step binds, and when nothing is
assigned there it uses a recommended EIS model, so a run would still call a real model.

Settings are per space. Through the API:

```sh
curl -X PUT "$KIBANA_URL/s/<space>/internal/search_inference_endpoints/settings" \
  -H 'elastic-api-version: 1' -H 'kbn-xsrf: true' -H 'x-elastic-internal-origin: kibana' \
  -H 'content-type: application/json' -d '{
    "features": [
      { "feature_id": "alertzero_efficient",       "endpoints": [{ "id": "<endpoint id>" }] },
      { "feature_id": "alertzero_balanced",        "endpoints": [{ "id": "<endpoint id>" }] },
      { "feature_id": "alertzero_frontier",        "endpoints": [{ "id": "<endpoint id>" }] },
      { "feature_id": "alertzero_template_models", "endpoints": [{ "id": "<endpoint id>" }] },
      { "feature_id": "agent_builder_fast",        "endpoints": [{ "id": "<endpoint id>" }] }
    ]
  }'
```

The request replaces every feature's assignment, so keep the features you did not change.

## How it answers

The answer depends on the shape of the request, not on the prompt's meaning:

- **Forced tool call** (`tool_choice` names a function, or is `required`): a tool call whose
  arguments are built from the tool's JSON schema. This covers `ai.prompt` structured output,
  the final `structured_answer` step of `ai.agent`, and investigation summaries. Enum values are
  picked at random, length and range bounds are kept, and `id` fields and id lists are filled
  with the alert ids found in the prompt. A Triage batch therefore gets one verdict per alert.
  Optional properties that hold ids are left out, because prompt alert ids are wrong there: FP/TP
  analysis checks cited `claims` against raw evidence the mock never saw, and the Attack Discovery
  gate drops every candidate listed in `remove_alert_ids`. Every property of an object without a
  `required` list counts as optional, except the `response` wrapper `ai.prompt` adds, which is
  always filled. Optional properties without ids are filled too.
- **Optional tools** (`tool_choice` is `auto`): plain text, which ends an `ai.agent` research loop
  after one round.
- **No tools, and the prompt mentions insights** (Attack Discovery): a fenced JSON block of
  insights that group the alert ids from the prompt. The refine step sends only the earlier
  insights, so their `alertIds` are reused.
- **Anything else**: plain text.

With `--seed`, each request draws its answer and delay from the seed and the request (the forced
tool and the alert ids it cites, or the prompt when it cites none), so answers don't depend on
the order requests arrive in. They repeat across runs only when the requests do: Geneve alerts
get new ids each run, and a Triage batch is keyed as a whole. Injected errors are still random,
so a retry can succeed.

Every response includes `usage`, at about four characters per token. Streamed responses end with
a usage chunk with empty `choices`, then `data: [DONE]`.

## Use it from code

```ts
import { createMockLlmServer } from '@kbn/security-mock-llm-server';

const server = await createMockLlmServer({ latency: { p50Ms: 500, p95Ms: 2000 } });
// ... point a connector at `${server.url}/v1/chat/completions` and run the test ...
const { requests, promptTokens } = server.stats();
await server.close();
```
