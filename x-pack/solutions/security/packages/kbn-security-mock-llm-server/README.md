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
| `--api-key`        | `MOCK_LLM_API_KEY`, else no key | Require `Authorization: Bearer <key>` or `api-key: <key>`.         |
| `--seed`           | current time                    | Seed for repeatable answers and delays.                            |

Delays follow a log-normal distribution fitted to the p50 and p95, which is the long-tailed shape
real LLM response times have. Stop the server with Ctrl+C; it logs its final stats.

### Routes

- `POST /v1/chat/completions`, or any path ending in `/chat/completions`, streaming or not
- `GET /_mock/stats`: request, error, tool and token counts, and the peak number of requests in flight
- `GET /_mock/requests`: the last 10 completion requests and the answers planned for them, to see
  what Kibana sent when a feature does not behave as expected
- `POST /_mock/reset`: resets the stats and the recent requests
- `GET /health`

## Point Kibana at it

Create an OpenAI connector that uses the `Other` provider:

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

Then select the connector where the feature picks its model. For AlertZero, assign it to the
efficient, balanced and frontier tiers in GenAI Settings > Model Settings.

## How it answers

The answer depends on the shape of the request, not on the prompt's meaning:

- **Forced tool call** (`tool_choice` names a function, or is `required`): a tool call whose
  arguments are built from the tool's JSON schema. This covers `ai.prompt` structured output,
  the final `structured_answer` step of `ai.agent`, and investigation summaries. Enum values are
  picked at random, length and range bounds are kept, and `id` fields and id lists are filled
  with the alert ids found in the prompt. A Triage batch therefore gets one verdict per alert.
- **Optional tools** (`tool_choice` is `auto`): plain text, which ends an `ai.agent` research loop
  after one round.
- **No tools, and the prompt mentions insights** (Attack Discovery): a fenced JSON block of
  insights that group the alert ids from the prompt. The refine step sends only the earlier
  insights, so their `alertIds` are reused.
- **Anything else**: plain text.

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
