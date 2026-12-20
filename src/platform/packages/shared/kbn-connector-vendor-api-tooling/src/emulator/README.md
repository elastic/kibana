# Connector emulator

This folder contains a standalone Node server which can stand in for any compatible third-party API.

Give it that description, and it answers requests the way the real service would, so code that calls the API runs without an account, credentials or network access.

When a request doesn't match what the API documents, the emulator rejects it and says what is wrong. Responses are checked against the description too, so whatever the emulator sends back is something the real service could send.

It runs in process as a `fetch`, or as a standalone server behind an HTTP proxy. The vendor API tooling in `@kbn/connector-vendor-api-tooling` uses it to run connectors in CI and in a running Kibana. Only `serve/` knows about connectors: it holds what `node scripts/connector_emulate` adds to serve them, which is their fixtures and recordings.

It currently supports OpenAPI 3 and 3.1, GraphQL, MCP and JSON-RPC. The vendor API tooling converts Swagger, Google Discovery, AWS Smithy, and Markdown and HTML references to OpenAPI 3 before serving them.

## Running it from the command line

`node scripts/connector_emulate` starts the emulator as a proxy that a running Kibana sends its connector requests through. From the repository root:

```bash
# One connector, from the committed specs in its vendor_api folder
node scripts/connector_emulate --connector firecrawl

# Several connectors, or every connector that has a vendor_api/manifest.json
node scripts/connector_emulate --connector outlook,one_drive
node scripts/connector_emulate --all

# Any spec, without a connector, such as the API of a connector that isn't written yet
node scripts/connector_emulate --source api=https://example.com/openapi.json
```

On startup it prints the Kibana settings to use. Then:

1. Add them to `config/kibana.dev.yml`. They point Kibana's connectors at the emulator and trust its certificate authority for the vendor hosts:

   ```yaml
   xpack.actions.proxyUrl: http://127.0.0.1:5690
   xpack.actions.customHostSettings:
     - url: https://api.firecrawl.dev
       ssl.certificateAuthoritiesFiles: data/connector_emulate/ca.crt
   ```

   For vendor hosts that come from connector config, such as a tenant's subdomain, start Kibana with `NODE_EXTRA_CA_CERTS=data/connector_emulate/ca.crt` instead, which trusts the CA for every host.
2. Start Kibana, create the connector with any credentials, and run its actions. With several connectors, give each one the credential `emulate-<id>`, such as `emulate-outlook`, so its requests reach its own emulator.
3. Watch the emulator's log: every request is listed with its status, where its answer came from, and what was wrong with it when it failed.

To see what Kibana sent, or to start over between tests, use the control endpoints:

```bash
curl http://127.0.0.1:5690/_emulator/calls
curl -X POST http://127.0.0.1:5690/_emulator/reset
```

The flags:

| Flag | What it does |
| --- | --- |
| `--connector <id>` | The connector to serve; repeat it, or separate ids with commas, for several |
| `--all` | Serves every connector with a `vendor_api/manifest.json` or `vendor_api/events.json` |
| `--spec latest` | Fetches each source's current vendor spec, instead of the committed snapshots |
| `--source <name>=<url or file>` | Serves a spec without a connector, in any format the vendor API tooling reads; describe it with `--format`, `--pages`, `--endpoint` and `--tool` |
| `--fixtures <file>` | Responses to serve for this run, such as an empty list or a rate limit. With several connectors: `<id>=<file>` |
| `--recordings <file or folder>` | Recorded vendor responses to serve for this run, ahead of the committed ones. With several connectors: `<id>=<path>` |
| `--port`, `--host` | Where to listen (default `127.0.0.1:5690`) |
| `--ca-dir` | Where the CA is kept (default `data/connector_emulate`). It is created on first use and kept, so Kibana keeps trusting it across restarts |

`node scripts/connector_emulate --help` describes every flag. [Running a connector in Kibana against its contract emulator](../../README.md#running-a-connector-in-kibana-against-its-contract-emulator) has more detail: the fixture format, connectors that sign in through the browser, and OAuth URLs.

## Using it in a test

```ts
import { createEmulatorFetch } from '@kbn/connector-vendor-api-tooling';

const { fetch, calls } = createEmulatorFetch({ specs: [openApiDocument] });

const response = await fetch('https://api.example.com/v1/items?limit=10', {
  headers: { authorization: 'Bearer any-token' },
});

expect(calls[0].requestViolations).toEqual([]);
```

The emulator is a standard `fetch`. Clients built on axios use it through axios's fetch adapter, `{ adapter: 'fetch', env: { fetch } }`, so axios still builds the URL and serializes the parameters as it would against the vendor.

A client that calls several specs, such as two API versions, can name them: `specs: { v1, v2 }`. Each call then says which spec answered it, and fixtures, recordings and pagination can name the spec they apply to.

## What happens to a request

1. **Routing.** The request is matched to an operation by server URL and path template. No match gets **404**; a path that exists but not with this method gets **405** naming the allowed methods. When several templates match, the most specific wins, so `/items/new` takes precedence over `/items/{id}`.
2. **Credentials.** The request must carry the credentials of one of the operation's security requirements, in the place the spec declares: an API key header, query parameter or cookie, or an `Authorization` header. Any value is accepted, but a missing or misplaced credential gets **401** listing what the operation expects.
3. **Validation.** Parameters and body are checked against the operation's schemas. A request that breaks them gets **422** with the operation and every violation, including undeclared query parameters.
4. **Answer.** The emulator builds a response (see below), and checks its status, headers and body against the spec too.

Every request is recorded in `calls`: the operation it matched, the status, and the request and response violations. That is what tests assert on to show a connector stays within the vendor's contract. With `capture: true`, each call also keeps the headers, query and bodies it sent and received, with credentials redacted, which helps when working out why a request failed.

## Where responses come from

The emulator answers with the first of these that applies:

1. **Runtime fixtures**, set while it runs, through `emulator.runtimeFixtures` or the control endpoints, for a test or an agent to pick a scenario such as a rate limit.
2. **Fixtures**, hand-written responses passed as `fixtures`.
3. **Recordings**, responses captured from the real vendor, passed as `recordings`. A recording is only served while it still conforms to the spec.
4. **Examples** in the spec, when they match their schema.
5. **Samples** generated from the response schema. With `sampling: 'boundary'`, values sit at the schema's upper bounds instead, to test how a client copes with long strings and large numbers.

A sampled body follows the request: a top-level property takes the value of the path parameter or body property of the same name, where it still conforms to the response schema, so `GET /issues/42` answers `id: 42`. An example of the whole body is served as it is; an example of a single property is replaced.

Fixtures and recordings name their operation by method and path template, not by URL. A fixture's `when` narrows it to some requests, such as one path parameter value, and `responses` in place of `response` answers repeated requests in turn, for clients that poll until a job is done:

```ts
const fixtures: ResponseFixture[] = [
  {
    operation: { method: 'GET', path: '/users/{id}' },
    when: { path: { id: '404' } },
    response: { status: 404, body: { message: 'Not found' } },
  },
  {
    operation: { method: 'GET', path: '/crawl/{id}' },
    responses: [
      { status: 200, body: { status: 'scraping' } },
      { status: 200, body: { status: 'completed', data: [] } },
    ],
  },
];
```

Fixtures and recordings that the spec contradicts aren't served; `emulator.rejectedResponses` lists them, which usually means the vendor's API or spec changed.

A `respond` function can answer in front of all of this, for behavior a static response can't express, such as reading back what an earlier request created. It can defer to the default chain with `context.next()`.

**Pagination.** Operations listed in `pagination` serve a collection of `collectionSize` items, paged the way the vendor pages: by cursor, offset, page number, `Link` header or next-page URL. The collection is built from the recorded pages when there are any, else from copies of the first item of the response the operation would otherwise get, each with a distinct `id`: a number counted up, or a string counted up in its digits so a uuid stays a uuid, or else numbered. Fixtures aren't paged: give one fixture per page, with a `when` on the page parameter.

## GraphQL, MCP and JSON-RPC

A GraphQL spec is the schema in SDL and the URLs that serve it; an MCP spec is the tools from a server's `tools/list` and its endpoint URLs; a JSON-RPC spec is an OpenRPC document and the URLs requests are posted to:

```ts
createEmulatorFetch({
  specs: {
    rest: openApiDocument,
    graphql: { format: 'graphql', sdl, endpoints: ['https://api.example.com/graphql'] },
    mcp: { format: 'mcp', tools, endpoints: ['https://api.example.com/mcp/'] },
    jsonrpc: { format: 'openrpc', document, endpoints: ['https://zabbix.example.com/api_jsonrpc.php'] },
  },
});
```

GraphQL documents are validated against the schema and executed with sampled values, so a response has exactly the fields the document selects. MCP tool calls are validated against the tool's `inputSchema` and answered with a sample of its `outputSchema`. JSON-RPC requests, single or batched, are matched to a method by `method`, their `params` are checked against the method's params, and they are answered with a sample of its result; unknown methods and invalid params get JSON-RPC errors, and notifications no reply. A JSON-RPC fixture or recording is the reply's `result`. In `calls`, fixtures and recordings, a GraphQL root field goes by names such as `query boards`, an MCP tool call by names such as `tools/call get_me`, and a JSON-RPC method by its name, such as `host.get`.

AWS's JSON RPC services, which send every operation to `POST /` and name it in a header, are served from OpenAPI documents marked with `x-amz-json`. XML bodies are read and written using the schema's `xml` objects.

## OAuth

The token and authorization URLs that a spec's OAuth 2 flows declare are answered as an authorization server would answer them, with stub tokens and no consent page. Any client ID is accepted, and authorization codes and PKCE work end to end. Clients often call OAuth URLs their vendor's spec doesn't declare. `oauth` lists those, and can answer URLs the user enters, such as a tenant's own token URL.

Issued tokens carry the scopes they were requested with. With `checkScopes: true`, a request whose token lacks the scopes an operation needs gets **403**; with `'report'`, it is answered as usual and the missing scopes are listed on the call.

## Running it as a server

A running Kibana can't use an in-process `fetch`, so the emulator can also sit behind an HTTP forward proxy, which Kibana reaches through `xpack.actions.proxyUrl`:

```ts
import {
  createCertificateAuthority,
  createEmulatorControlHandler,
  createEmulatorProxy,
} from '@kbn/connector-vendor-api-tooling';

const certificateAuthority = createCertificateAuthority();
const proxy = createEmulatorProxy({
  fetch: emulator.fetch,
  certificateAuthority,
  control: createEmulatorControlHandler(emulator),
});
const proxyUrl = await proxy.listen(8080);
```

Requests aren't forwarded to the vendor: the proxy answers each one with the emulator. HTTPS requests arrive through `CONNECT` tunnels, which the proxy terminates with a certificate for the requested host, issued by its own CA. Kibana has to trust that CA, through `xpack.actions.customHostSettings` or `NODE_EXTRA_CA_CERTS`.

`node scripts/connector_emulate` does all of this for one or more connectors and prints the Kibana settings to use. See [Running a connector in Kibana against its contract emulator](../../README.md#running-a-connector-in-kibana-against-its-contract-emulator).

### Control endpoints

A test that drives Kibana can't read `emulator.calls` from another process, so the proxy serves control endpoints on its own origin. `createEmulatorControl(proxyUrl)` is a client for them.

| Endpoint | What it does |
| --- | --- |
| `GET /_emulator/calls?since=<n>` | The calls from index `n` on, and the `total` to pass as the next `since` |
| `POST /_emulator/reset` | Empties the calls and the event deliveries, and drops the runtime fixtures and the responder's state |
| `GET /_emulator/operations` | Every operation the specs declare |
| `GET /_emulator/operations/<id>` | What one operation accepts and answers, with a conforming sample to start a fixture from |
| `GET`, `PUT`, `DELETE /_emulator/fixtures` | Lists, sets or clears the runtime fixtures. Setting them is all or nothing: if the spec rejects one, none is set |
| `/_emulator/mcp` | The same as an MCP server, for agents: `list_operations`, `describe_operation`, `set_fixtures`, `list_fixtures`, `clear_fixtures`, `list_calls` and `reset`, and with inbound events `list_events`, `subscribe_events`, `send_event` and `list_deliveries` |
| `GET`, `POST`, `DELETE /_emulator/subscriptions` | Lists, registers or drops the Kibana connector that receives a connector's events. Registering runs the vendor's handshake first, and fails with 409 if Kibana answers it wrongly |
| `GET /_emulator/events`, `POST /_emulator/events` | Lists the event fixtures, or sends one (`{ "event": "<key>" }`, or a `request` given as is) to Kibana as the vendor would |
| `GET /_emulator/deliveries?since=<n>` | What Kibana answered to each event sent, from index `n` on |

### Inbound events

A connector that declares `events` receives them from the vendor through Kibana's ingest route, `POST /api/actions/events/<connector type>/<connector id>`. The emulator plays the vendor's side: `scripts/connector_emulate` reads each served connector's `vendor_api/events.json` and sends its events to the Kibana connector registered with `POST /_emulator/subscriptions` (`connectorId`, the ingest `token` from `_rotate_event_token`, `kibanaUrl` and an optional `spaceId`, none of them empty, and `kibanaUrl` an http or https URL; the MCP tool `subscribe_events` takes the same, and its token is left out of the logged arguments). A connector that only receives events, such as `.inboundWebhook`, needs no manifest to be served; its emulator name is its id in lowercase, `inboundwebhook`. Kibana needs `xpack.actions.inboundEvents.enabled: true`.

Each event is sent with the vendor's headers, query and content type, so form-encoded GitHub and Slack payloads and Microsoft Graph's `validationToken` handshake reach the connector as they would in production. An event's follow-up `responses` are set as runtime fixtures before it is sent, so a workflow the event triggers reads the matching vendor data back.

### Several connectors

`combineEmulators` puts several connectors' emulators behind one `fetch`, so one Kibana can run all of them. Requests go to the connector whose specs name their host. When several do, as with connectors that share Microsoft Graph, the request goes to the connector whose credential it carries: `emulatorCredential(id)`, which is `emulate-<id>`, used as the connector's API key, token, user name or OAuth client ID.

The control endpoints then take `?connector=<id>`, so tests on different connectors can run in parallel without reading or clearing each other's calls. Tests on the same connector that set fixtures, read calls or reset share its state, so they must run one after another.

## Correcting vendor specs

Vendor specs are sometimes wrong about their own API. Rather than editing the vendor's file, record the correction in an [OpenAPI Overlay](https://spec.openapis.org/overlay/v1.1.0.html) and apply it before loading:

```ts
const { document, findings } = applyOverlay(vendorSpec, overlay);
const { fetch } = createEmulatorFetch({ specs: [document] });
```

`findings` lists actions that matched or changed nothing, which means the vendor changed or fixed that part of the spec and the correction needs another look.

## Loading specs

`loadContractOperations` turns an OpenAPI 3 document into the operations the emulator serves. It resolves parameter, body and response refs but keeps schemas in place, which keeps large specs such as Microsoft Graph fast to load. It also repairs defects common in vendor specs, such as OpenAPI 3.0's `nullable` and duplicate `enum` values. A schema that still can't be validated against fails at load, with an `InvalidSchemaError` listing each place, rather than on the first request that uses it. With `invalidSchemas: 'skip'`, those operations are left out instead and listed in `emulator.invalidOperations`.

Schemas are validated with [`@cfworker/json-schema`](https://github.com/cfworker/cfworker/tree/main/packages/json-schema): as draft-07 for OpenAPI 3.0, and as draft 2020-12 for 3.1 and later.

## Folder layout

The folders are layers: each imports only from its own folder and the ones above it in this table, which `src/conventions.test.ts` checks. `engine/` and `auth/` are one layer, so neither imports from the other.

| Folder | What it holds |
| --- | --- |
| `schema/` | JSON Schema tools: JSON pointers, walking, validating and coercing values, and the spec and violation types |
| `contract/` | The operation model every spec format loads into, with request routing, validation of requests, responses and credentials, the access tokens the emulator issues, and XML bodies |
| `engine/` | Answering requests: fixtures, recordings, sampled responses and pagination |
| `auth/` | The token and authorization URLs clients sign in at |
| `protocols/` | One folder per spec format (`openapi/` with its overlays, `aws_json/`, `graphql/`, `mcp/`); one protocol doesn't import from another |
| `fetch/` | `createEmulatorFetch`, which combines the protocols into one `fetch`, and `combineEmulators` |
| `server/` | Server mode: the proxy, its certificate authority, the control endpoints and the MCP server |
| `serve/` | What `node scripts/connector_emulate` adds to serve connectors: reading the fixtures and recordings it serves. The only folder that knows about connectors |
