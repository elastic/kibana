# @kbn/connector-vendor-api-tooling

Every connector in `@kbn/connector-specs` calls a third-party API: Slack, Jira, Datadog, and so on. Unit tests with hand-written emulators only show that a handler works against what its author thought the vendor returns. They can't show that the requests are valid, that the handler copes with real responses, or that it still works after the vendor changes its API. This dev-only package holds the tooling that checks those things against the vendor's own published spec, without credentials or network access in CI, and the emulator it runs connectors against.

It does four things:

1. **Record** what each connector calls. Every action runs against an emulator built from the vendor's spec (OpenAPI, Swagger, Google Discovery, AWS Smithy, GraphQL, MCP, or a Markdown or HTML reference), with inputs generated from its schema. The operations it calls, and the parts of the spec they use, are committed next to the connector. See [Vendor API artifacts](#vendor-api-artifacts).
2. **Test** each connector offline against those artifacts, in this package's Jest run. Requests have to match the spec. Read actions mustn't change anything, and OAuth scopes and input bounds have to fit what the vendor requires. Handlers have to cope with boundary, paginated and error responses. See [Contract test](#contract-test) and [Response handling checks](#response-handling-checks).
3. **Watch** for vendor changes. A weekly Buildkite run compares the committed artifacts with the vendor's latest specs. When something broke or needs review, it opens an issue. Changes that are safe go into one refresh PR. See [Drift detection](#drift-detection).
4. **Serve** connectors from their emulators, so a running Kibana can execute them without vendor accounts. See [Running a connector in Kibana against its contract emulator](#running-a-connector-in-kibana-against-its-contract-emulator).

## Where things live

Paths are relative to this package's root unless they say otherwise, and commands run from the repository root.

- **Per connector:** `src/specs/<connector>/vendor_api/` in `@kbn/connector-specs` holds the connector's artifacts:
  - `manifest.json`: its sources and the operations each action calls;
  - `snapshots/`: the cut-down vendor specs;
  - optionally `fixtures.json`, with inputs, responses and opt-outs;
  - optionally `overlay.yaml`, with corrections to the vendor's spec.

  They are written by the script and reviewed like code.
- **Exemptions:** `src/vendor_api_exemptions.json` lists the connectors that can't have a vendor spec, such as database drivers, and why.
- **Commands:** `node scripts/connector_vendor_api` inspects, records, refreshes and checks a connector's artifacts. It also runs the drift check (`--drift`, `--surface`), the coverage report (`--coverage`) and the portability report (`--portability`). `node scripts/connector_emulate` serves connectors' emulators to Kibana. Both run this package's `scripts/` entry points.
- **The emulator itself:** [`src/emulator`](./src/emulator/README.md) loads OpenAPI 3, GraphQL, MCP and JSON-RPC specs, validates requests, generates responses and serves them. It knows nothing about connectors, apart from its `serve/` folder; the rest of `src` decides what to run against it and what to make of the results.

`src` is grouped by the tasks the package performs. Each group builds only on the groups listed above it.

| Folder | What it holds |
|---|---|
| `emulator/` | The emulator, which serves OpenAPI 3, GraphQL, MCP and JSON-RPC specs. Its `serve/` folder holds what `connector_emulate` adds to serve connectors: reading the fixtures and recordings it serves. |
| `shared/common/` | The manifest and fixtures schemas, the artifact file names, the OAuth URLs each connector's auth types call, and helpers the others share. |
| `shared/spec/` | Loading vendor specs in each supported format, bundling `$ref`s and cutting them down to snapshots. |
| `shared/convert/` | The converters of the formats that aren't OpenAPI 3 to OpenAPI 3, one folder per format. See [Converting vendor references](#converting-vendor-references). |
| `record_connectors/record/` | `updateVendorApi`, behind recording and refreshing. `recordActions` generates inputs and runs every action. This folder also has the scope, input strictness and pagination checks. |
| `record_connectors/contract/` | `createContractContext`, which runs a connector's actions against the emulator, and the tracking of which response fields an action reads. |
| `record_connectors/inspect/` | `--inspect`, which lists and describes a spec's operations before a connector is written. |
| `record_connectors/response_checks/` | The boundary, pagination and error response checks. |
| `record_connectors/connector_coverage/` | `--coverage`: which connectors are recorded, exempt or neither, and what they talk to. |
| `drift_checking/` | `detectDrift`, which compares the artifacts with the latest specs, and the report it writes (`drift_types.ts`, `drift_coverage.ts`). It builds on `spec_diff/` (what changed between two snapshots), `graphql/` (the same for GraphQL schemas), `sources/` (checking each source against its latest version) and `actions/` (what a change means for the actions that call it). `handle_detected_drift/` holds `surfaceDrift`, which turns the report into issues and the refresh PR (`drift_issue/`, `refresh_pr/`). |
| `portability/` | `--portability`, `--write-specs`: whether Kibana's declarative connector format can express each action. It runs every handler against a recording client, turns the request into a declarative action that Kibana's own parser has to accept, and joins the result with what the package knows of the vendor's spec. See [Portability to the declarative format](#portability-to-the-declarative-format). |

`src/record_connectors/connector_spec_vendor_api_contract.test.ts` is the contract test that runs all of this for every recorded connector.

## Common tasks

- **Writing a new connector:** inspect the vendor's spec to find the operations, then record the connector once it's written. See the commands under [Vendor API artifacts](#vendor-api-artifacts).
- **Changing a connector:** re-record it offline (`node scripts/connector_vendor_api --connector <id>`) and commit the changed artifacts. Until you do, the contract test fails.
- **The contract test fails:** the message names the action and what it did. [Vendor API artifacts](#vendor-api-artifacts) lists what fails recording, and [Response handling checks](#response-handling-checks) the responses a handler has to handle.
- **A drift issue was opened:** it explains what changed in the vendor's API and which actions are affected. The `/update-connector` skill fixes the connector. [States](#states) defines the verdicts and outcomes.
- **The vendor's spec is wrong:** correct it in the connector's `overlay.yaml` rather than in the snapshot.
- **A connector can't have a vendor spec:** add it to `vendor_api_exemptions.json` with a category, API type and reason.

## Contract context

`createContractContext` (in `src/record_connectors/contract`) runs actions offline against the vendor's OpenAPI spec, using [the emulator](./src/emulator/README.md). The handler gets a real axios client, authenticated by the connector's own auth type, whose requests are validated and answered by the emulator:

```typescript
import { createContractContext } from '../../test/vendor_api/contract/create_contract_context';

const { runAction, emulator } = await createContractContext({
  connector: FirecrawlConnector,
  specs: [firecrawlOpenApiSpec],
});

await runAction('scrape', { url: 'https://example.com' });
expect(emulator.calls.flatMap(({ requestViolations }) => requestViolations)).toEqual([]);
```

Inputs are parsed with the action's schema first. Auth secrets the test leaves out get the auth type's defaults, or placeholders its schema accepts; `serviceAccountJson` gets a service account key with a throwaway RSA key, so GCP auth types can sign their JWTs. Auth types that get a token through `getToken` receive one the emulator issued for the scopes they request (see the OAuth scope check below).

Auth types and handlers that exchange tokens themselves, such as GCP's, send the exchange with the connector's axios client (the `AxiosInstance` an auth type configures, or the action's `client`), as they do vendor calls, so it applies Kibana's proxy and SSL settings and reaches the emulator in a contract context. The emulator answers the token URLs the connector's auth types declare in `tokenRequests`, including one the user enters: a handler that exchanges a token itself, as Azure Monitor's `runLogQuery` does for Log Analytics, gets one there. While a contract context configures its auth type or runs an action, the global `fetch` throws, so a request that bypasses the emulator fails instead of reaching the network.

## Vendor API artifacts

Each connector can have a `vendor_api/` folder next to its spec, recording the vendor API it depends on ([#295685](https://github.com/elastic/kibana/issues/295685)). `recordActions` (in `src/record_connectors/record`) produces most of it: it runs every action against the contract emulator, with inputs generated from the action's schema, and records the vendor operations each one calls. The connector's `test` (the check behind **Test** in the connector flyout), when enabled, runs too, as the `_test` action the actions plugin routes it to: a `read` action without input, recorded, checked and listed in the manifest and fixtures like any other, so the emulator serves what it calls and an operation only the test calls is checked against the vendor spec. The inputs are:

- one without optional properties, and one with them;
- one at the schema's upper bounds: longest strings (`max` up to 65,536 characters, or 1024 characters when unbounded), largest numbers, fullest arrays and the last enum value;
- one per enum value, so every value the schema allows is sent once.

The vendor spec rejecting any of them fails recording, so the action's schema has to be at least as strict as the vendor's: a limit the vendor doesn't have is fine, a looser one isn't.

```sh
# Before writing the connector: list what a vendor spec offers, which adds it to manifest.json
node scripts/connector_vendor_api --inspect --connector datadog --source v1=https://… --grep monitor
# Then describe the operations to call
node scripts/connector_vendor_api --inspect --connector datadog --operation 'GET /api/v1/monitor'
# First recording: against the inspected sources, or name each vendor spec; YAML or JSON, external $refs are bundled
node scripts/connector_vendor_api --connector datadog [--source v1=https://… --source v2=https://…]
# After changing the connector: record offline against the committed snapshots
node scripts/connector_vendor_api --connector datadog
# Pick up vendor changes: fetch every source in manifest.json again
node scripts/connector_vendor_api --connector datadog --refresh
# CI: write nothing, fail if anything would change
node scripts/connector_vendor_api --connector datadog --check
# Specs of tens of megabytes, such as Microsoft Graph's, need a larger heap to fetch
NODE_OPTIONS=--max-old-space-size=8192 node scripts/connector_vendor_api --connector microsoft-teams --refresh
```

Fetched documents are kept by URL in `data/connector_vendor_api` (not committed), and the manifest's `fetchedAt` says when. A spec inspected before writing a connector is then the one it is recorded against, even when the vendor publishes it from a moving branch. `--refresh` fetches every source again.

`--inspect` needs no connector code, so it can run before any exists. It loads specs the way recording does (converted to OpenAPI 3, `$ref`s bundled, and with `--connector`, the connector's manifest sources and overlay). With `--connector`, `--source` specs the manifest doesn't have yet are added to it, so the source is declared once; a source it has can only be moved by recording with `--source`. A connector that isn't written yet keeps them in `specs/<id>/vendor_api`, with underscores for the id's hyphens, so write its spec in that folder. It then either lists operations (`METHOD path operationId summary`, up to 200 per source; narrow with `--grep`) or, for each `--operation` (`METHOD /path` or an `operationId`), prints as YAML what an action needs to call it: servers, security schemes and required scopes, every parameter with its location and effective `style`/`explode`, the request body and success response schemas with `$ref`s inlined `--depth` levels deep (default 4), and the `pagination` descriptor recording would propose. Examples and `x-` extensions are left out and descriptions shortened, so even a large spec gives a short answer.

Vendors that publish their API reference as Markdown pages with an [`llms.txt`](https://llmstxt.org) index, instead of a spec, are recorded from those pages. `--format` names the template the pages follow (`databricks-markdown` or `brave-markdown`, see [Converting vendor references](#converting-vendor-references)), and the source's URL is the index. `--pages` limits the pages fetched to URL prefixes, absolute or relative to the index, such as the folders of the API groups the connector calls; without it, every page the index links to on its own origin is fetched. Both are kept in `manifest.json`, so `--refresh` needs neither:

```sh
node scripts/connector_vendor_api --connector brave-search --source search=https://api-dashboard.search.brave.com/llms.txt --format search=brave-markdown --pages search=api-reference/web/search/
node scripts/connector_vendor_api --connector databricks --source docs=https://docs.databricks.com/api/llms.txt --format docs=databricks-markdown --pages docs=jobs/v2/ --pages docs=clusters/v2/ --pages docs=warehouses/v1/ --pages docs=alerts/v1/
```

The pages are converted to OpenAPI with `convertMarkdownReference`, and recorded, projected and snapshotted like any other source. A prefix that selects no page fails the run, as the vendor may have moved the group. `--inspect` takes `--format` and `--pages` too, and adds them to the manifest with the source.

Vendors that publish their reference as one static HTML page are recorded from that page. `--format` names the generator that rendered it and the vendor's layout (`threatq-html` for Aglio, `otx-html` for raml2html, `abuseipdb-html` for Slate, see [Converting vendor references](#converting-vendor-references)), or the vendor that writes its pages by hand (`duo-html`, `servicenow-markdown`), and the source's URL is the page:

```sh
node scripts/connector_vendor_api --connector abuseipdb --source docs=https://docs.abuseipdb.com/ --format docs=abuseipdb-html
```

Tenable Security Center publishes a page per resource (`tenable-sc-html`, see [Converting vendor references](#converting-vendor-references)). The source's URL is the folder of the reference (`https://docs.tenable.com/security-center/api/`), and each `--pages` is the page of a resource the connector calls, such as `Scan.htm`. A page the converter doesn't list operations for fails the run, so add its operations to `TENABLE_SC_OPERATIONS` first.

```sh
node scripts/connector_vendor_api --connector tenable_sc --source docs=https://docs.tenable.com/security-center/api/ --format docs=tenable-sc-html --pages docs=Scan.htm --pages docs=Current-User.htm
```

Qualys publishes a page per operation (`qualys-reference-html`, see [Converting vendor references](#converting-vendor-references)). The source's URL is the folder of the reference, and each `--pages` is the page of an operation the connector calls, relative to it. The pages of parameters they link to are fetched with them. A page the converter doesn't list operations for fails the run, so add its operations to `QUALYS_OPERATIONS` first:

```sh
node scripts/connector_vendor_api --connector qualys --source docs=https://docs.qualys.com/en/vm/qweb-all-api/mergedProjects/ --format docs=qualys-reference-html --pages docs=qapi-scan/vm_scans/list_vm_scans.htm --pages docs=qapi-rep/reports/list_reports.htm
```

Microsoft Learn publishes API references such as Defender for Endpoint's as a page per operation (`learn-markdown`, see [Converting vendor references](#converting-vendor-references)). The source's URL is the folder of the reference, and each `--pages` is the page of an operation the connector calls, relative to it. The entity pages the operations answer with are fetched with them. A page the converter doesn't list operations for fails the run, so add its operations to `LEARN_REFERENCES` first:

```sh
node scripts/connector_vendor_api --connector .microsoft_defender_endpoint2 --source docs=https://learn.microsoft.com/en-us/defender-endpoint/api/ --format docs=learn-markdown --pages docs=get-machines --pages docs=isolate-machine
```

GraphQL APIs are recorded against their schema: `--format name=graphql` marks the source, whose URL is the schema as SDL or as the result of an introspection query, and `--endpoint name=url` names the URLs the API answers queries at, which the schema doesn't. Both are kept in `manifest.json`:

```sh
node scripts/connector_vendor_api --connector monday_com --source "v2=https://api.monday.com/v2/get_schema?format=sdl" --format v2=graphql --endpoint v2=https://api.monday.com/v2
```

The folder holds:

- `manifest.json`: the sources and the operations each action calls, and the test under `_test`.
- `snapshots/<source>.openapi.json`: each vendor spec, converted to OpenAPI 3 if needed (from Swagger 2.0, from a Google API Discovery document such as `https://gmail.googleapis.com/$discovery/rest?version=v1`, or from an AWS Smithy model, such as the files in [`aws/api-models-aws`](https://github.com/aws/api-models-aws), read from `main` so that drift sees a change; `awsJson1_0` and `awsJson1_1` services, such as CloudWatch, become an operation per `POST /<Operation>`, marked `x-amz-json` so the emulator serves them by `X-Amz-Target`) and cut down to the recorded operations (under `paths`, or AutoRest's `x-ms-paths` for specs such as Azure Blob Storage's) and what they reference. Microsoft Graph's navigation properties (`x-ms-navigationProperty`), which link to other entities and only come back when a request names them in `$expand`, are left out unless a recorded request expanded them: through them, a single `GET /me` reaches most of Graph. Descriptions, examples and `x-` extensions other than `x-speakeasy-pagination`, `x-ms-pageable` and `x-ms-skip-url-encoding` (which marks a path parameter that spans segments, such as Azure's `{scope}`), and the routing that converted Smithy models carry (`x-path-parameter` for S3's virtual-hosted buckets, `x-optional-fixed-query` for its `x-id`) are dropped so that wording changes don't produce diffs. Snapshots are the vendor's spec as published: the overlay is not applied to them, but they keep the components its updates reference.
- `snapshots/<source>.graphql`, `snapshots/<source>.mcp.json` and `snapshots/<source>.openrpc.json`: for GraphQL, MCP and JSON-RPC sources, the root fields, tools or methods the actions call and what they reach, without documentation. See [GraphQL, MCP and JSON-RPC sources](#graphql-mcp-and-json-rpc-sources).
- `overlay.yaml` (optional): an [OpenAPI Overlay](https://spec.openapis.org/overlay/latest.html) correcting the vendor specs, applied whenever they are loaded, including while recording. An action that matches nothing in specs fetched from the vendor (`--refresh`, `--drift`) is reported, as the vendor may have fixed the spec. Offline runs (`--check`) don't report it: a snapshot only has the operations the connector calls, so the action may still be needed.
- `fixtures.json` (optional): see below.

Actions run with a connector config sampled from the connector's `schema`, required properties only, so optional settings such as custom base URLs keep their defaults. They run under each auth type in `auth.types`, with placeholder secrets, and the manifest lists the operations reached under any of them, so an action that only some auth types allow (such as Gmail's write actions, which Elastic-managed OAuth refuses) is still recorded.

Connectors that can't have a vendor spec, such as ones that talk to a database driver instead of an HTTP API, are listed in `src/vendor_api_exemptions.json`, by `metadata.id`:

```json
".mysql": {
  "category": "permanent",
  "apiType": "database",
  "reason": "Talks to MySQL through its driver's wire protocol, not an HTTP API"
},
".dynatrace": {
  "category": "temporary",
  "blockedBy": 303330,
  "apiType": "no_public_spec",
  "reason": "Dynatrace publishes the Environment API v2 spec only per tenant, behind authentication …"
}
```

- `category`: `permanent` when the current tooling can never record the connector (a driver protocol, no outbound requests, a generic connector), or `temporary` when it is expected to be recorded once the elastic/kibana issue in `blockedBy` is done (a spec that needs credentials to fetch, a connector that has to migrate to a published API first).
- `apiType`: what the connector talks to, or why its vendor publishes nothing to record, which the coverage report (`--coverage`) shows: `mcp`, `database`, `graphql`, `jsonrpc`, `generic`, `not_an_api_client`, `self_hosted`, `spec_mismatch` or `no_public_spec`.
- `reason`: free text saying what is missing, for reviewers. Nothing is derived from it; the coverage report passes it on as `exemption_reason`.

The contract test fails on an entry without a category or API type. Existing connectors without a `vendor_api` folder or an exemption are simply not recorded yet.

Recording checks each action's `scope`. A `read` action may only send `GET`, `HEAD` or `OPTIONS`, or call the operations its fixture lists in `queries`, so other tools (such as live verification) can rely on `scope: 'read'` meaning the action changes no vendor state.

Recording also checks OAuth scopes. Auth types that get a token through `getToken` (such as `oauth_authorization_code` and `oauth_client_credentials`) receive one carrying the `scope` they request, usually the auth type's `defaults`, and the emulator runs with `checkScopes: 'report'`: a request whose operation needs a scope the token lacks is still answered, so the recording doesn't change, but it is reported with the granted scopes and those that would do. The scopes a spec lists for an operation are read as alternatives, as vendors mean them. Scopes the contract context samples aren't checked: an auth type without a default `scope` requests its own fallback, as it would in Kibana. Where the vendor's spec is wrong about scopes, correct it in `overlay.yaml`.

Recording also checks that each input is at least as strict as the vendor field it feeds (`checkInputStrictness` in `record_connectors/record/check_input_strictness.ts`). A request only shows that one generated value passes, so it can't show that an input accepts values the vendor refuses. The input's JSON Schema is compared with the vendor's over `format`, `pattern`, `enum`, and the length, size and numeric bounds. The connector may be stricter than the vendor, never looser. The check works as follows:

- A path parameter is paired with the input whose value the request carries, so Trello's `cardId` is compared with `/cards/{id}`. Any other field is paired with the input of the same name once the two spellings are normalized (`pageSize` with `page_size`). Of several body fields with that name, the one sharing most of the input's path is used, so `remoteHosts.type` is compared with `data.remoteHosts.type` and not `data.application.type`.
- A vendor floor of zero, or a field of a different type from the input, which the handler converts, says nothing. A pattern only has to be present, as whether one regex accepts everything another does can't be decided.
- Where the vendor's spec is wrong, correct it in `overlay.yaml`. Where an input is loose on purpose, list it under `looseInputs` in `fixtures.json` with the reason.

The script fails when:

- a request breaks the spec;
- a `read` action sends any other request;
- an operation an action calls needs OAuth scopes its auth type doesn't request;
- a `queries` entry is never needed;
- a response override breaks the spec;
- an input accepts values the vendor field it feeds rejects, and isn't listed in `looseInputs`;
- a `looseInputs` entry names an input that is no looser than the vendor field it feeds;
- a request matches no operation and isn't listed in `unmatched`;
- an operation looks like it returns a collection, but has no `pagination` and none could be proposed;
- an action throws before sending a request under every auth type, so nothing it calls would be recorded;
- the connector's test throws though every request it sent matched an operation: it takes no input, so the emulator's answers would fail **Test** in the flyout too, unless `fixtures.json` gives it the response it expects.

Other handler errors, auth types that can't be used against the contract emulator, and proposed `pagination` descriptors are reported as warnings. An action's errors under an auth type it refuses are left out when another auth type works.

### Contract test

`src/record_connectors/connector_spec_vendor_api_contract.test.ts` runs in this package's Jest config, offline. It fails when:

- a connector has both a `vendor_api/manifest.json` and an exemption, or an exemption names no connector;
- coverage shrinks since the merge base (`GITHUB_PR_MERGE_BASE` in CI, otherwise the merge base with `upstream/main` or `origin/main`): a connector that had a `vendor_api/manifest.json` there no longer has one, or a new connector has neither a `vendor_api/manifest.json` nor an exemption. Without a merge base, this check is skipped;
- re-recording a connector against its committed snapshots finds a problem from the list above, or would change `manifest.json` or a snapshot. This catches actions added or changed without rerunning the script;
- an action mishandles a response its vendor can send (see [Response handling checks](#response-handling-checks)).

### Response handling checks

The recorder answers every request with one sampled success, so it can't see how handlers cope with other responses. The contract test also runs each action of every connector with a `vendor_api/` folder, offline against its committed artifacts, with three kinds of response (`checkResponseHandling` in `record_connectors/response_checks/check_response_handling.ts`):

- **Boundary responses**: values at the schema's bounds (longest strings, fullest arrays, last enum values, largest numbers). A handler that works with typical responses but throws on these fails. Requests the emulator refuses are the recorder's concern, so they aren't reported here.
- **Pagination**: for each operation with a `pagination` descriptor, against collections of no items, one, exactly one page and several pages. A handler that pages must stop within a bounded number of requests and return every item. One that sends a single request is taken to leave paging to the caller.
- **Failures**: each operation an action calls is answered with 400, 401, 429 and 500 whether its spec declares them or not, and with every other error status it declares. The handler has to throw an explanatory error, so that Workflows fails the step (and can retry it) and Agent Builder gives the agent guidance for the status. It must not crash, as on a missing field in an error body, or return a result. A 404 is left out for `read` actions, where "no such resource" can be an answer, such as `{ found: false }`.

Each action runs under the first of its auth types that it sends a request under, as an auth type may refuse the action before any request, and its operations are found with every generated input. The action's `responses` from `fixtures.json` keep answering the operations they name, and the boundary and pagination checks vary the responses of the others. When the fixture answers every call, or the paginated operation itself, there is nothing to vary: the check reports the action as skipped, without failing. Retry delays are shortened while the checks run, so a handler that backs off on 429 doesn't slow them down. A collection is at most 2,500 items, so the multi-page check is skipped for a vendor whose pages hold more than 2,499 items.

A failure names the action, the status or collection size, and what the handler did. If an action behaves this way on purpose, opt it out of the check with a reason in its `fixtures.json` entry. Reviewers should read the reason:

```json
{
  "putParameter": {
    "responseChecks": { "boundary": "The action refuses to overwrite a SecureString, which the boundary sample is." }
  }
}
```

`responseChecks` takes `boundary`, `pagination` and `errors`. `pagination` takes `{ "reason": "…", "operations": [{ "source": "v1", "method": "get", "path": "/items" }] }`, which opts out only those operations, so the action's others are still checked. `errors` takes `operations`, `statuses` or both, so that a status an action answers on purpose doesn't opt out the failures it should still throw on:

```json
{
  "addAllowedItem": {
    "responseChecks": {
      "errors": {
        "reason": "Sophos answers 409 when the item is already allowed, which the action returns as { alreadyAllowed: true }.",
        "operations": [{ "source": "endpoint", "method": "POST", "path": "/settings/allowed-items" }],
        "statuses": [409]
      }
    }
  }
}
```

The failure suggests the narrowest opt-out that covers what it found: the operations and statuses it names, or the whole check for `boundary`, which can't be scoped. An operation or status listed there that the check no longer reaches, as the action stopped calling the operation or the status isn't served, fails the contract test until it is removed. So does a reason that opts out of a whole check: the check still runs, and once it finds nothing to opt out of, the reason has to go.

### `manifest.json`

```json
{
  "sources": {
    "v1": {
      "format": "openapi",
      "url": "https://example.com/openapi.json",
      "apiVersion": "1.0",
      "fetchedAt": "2026-10-07T00:00:00Z"
    }
  },
  "operations": {
    "search": [
      {
        "source": "v1",
        "method": "get",
        "path": "/search",
        "pagination": {
          "style": "cursor",
          "request": { "cursorParam": "cursor", "sizeParam": "limit" },
          "response": { "itemsPath": "results", "nextPath": "next_cursor" }
        }
      }
    ]
  },
  "unmatched": {
    "mute": [{ "method": "post", "path": "/v1/monitor/{id}/mute", "reason": "Missing from the spec; see #123" }]
  }
}
```

- `sources`: one entry per vendor spec. `format` is what the vendor publishes (`openapi`, `swagger`, `discovery`, `smithy` or `graphql`, whose `endpoints` are the URLs it answers queries at, or the template of a Markdown reference, whose `url` is its `llms.txt` index and `pages` the URL prefixes fetched, or the generator of an HTML reference, whose `url` is the page, or for Qualys the folder its `pages` are relative to). `apiVersion` is the spec's `info.version`; Markdown references have none. `fetchedAt` only changes when the snapshot changes. An optional `note`, written by hand and kept on updates, explains an unusual source, such as a vendor test fixture.
- `operations`: per action, the operations its runs matched, by source, lowercase method and path template, sorted.
- `pagination`: how an operation pages, as the contract emulator takes it (see the emulator's README), or `"none"` for one that returns everything at once. Operations look like they return a collection when they take a cursor, offset or page parameter, a page size next to an array in the response, or return a bare array. For those without one, the script proposes a descriptor from `x-speakeasy-pagination`, `x-ms-pageable` or parameter and field names, and warns so it gets reviewed; when it can't, it fails until one is declared. Declared descriptors are kept on every run.
- `unmatched`: per action, requests that match no operation in any source, with the reason that's expected. A `{name}` path segment matches any value, as the generated inputs vary. A request that matches nothing and isn't listed fails the script. `--drift` doesn't check a listed request and opens no issue for it, as it works but no spec describes it, like a call to the vendor's MCP server. Add `"status": "removed"` when the vendor removed the endpoint instead, so the action is broken: a removal before recording is in no snapshot, so no spec change reports it, and with the status `--drift` fails the action and keeps the connector's issue open until the connector stops calling it. Its snapshots keep refreshing meanwhile. Link the issue tracking the fix in the `reason`.

Keys are sorted at every depth (`serializeManifest`), so regenerating without vendor changes produces no diff. `vendorApiManifestSchema` is the schema.

### `fixtures.json` (optional)

```json
{
  "getCard": {
    "input": { "cardId": "5f0c1e2d3b4a596877665544" },
    "responses": [{ "method": "GET", "path": "/cards/{id}", "status": 200, "body": { "id": "5f0c1e2d3b4a596877665544" } }]
  },
  "searchCards": {
    "queries": [{ "source": "v1", "method": "POST", "path": "/cards/search" }]
  }
}
```

Per action:

- `input`: merged into each generated input, for values the schema can't describe, such as cross-field rules or IDs with a vendor format. A list of inputs generates the inputs once per entry, for rules no single value satisfies in every input, such as two mutually exclusive options.
- `config`: merged into the connector config for the action's runs. Recording samples only the required config fields, so use this to set an optional field the action needs, such as a second server URL.
- `queries`: for a `read` action, operations that use another method but only query, such as a search sent as `POST`. Each entry states that the operation changes no vendor state, so reviewers should check it. A `source` restricts an entry to one spec. Requests that match no operation (those in `"unmatched"`, such as calls to a vendor's MCP server) are matched by their path, where a `{name}` segment matches any segment.
- `responses`: served by the emulator for the action's runs instead of sampled responses, so handlers that branch on a response take the intended path. A `source` restricts an override to one spec, and a `when` (`path`, `query` and `headers` by value, and the `body` fields it lists) to the requests with those values. Overrides that break the spec, or name an operation it lacks, are reported.
- `looseInputs`: `{ "reason": "…", "inputs": ["section"] }`, the inputs, by dotted path such as `scrapeOptions.waitFor`, that are looser than the vendor field they feed on purpose, so the strictness check leaves them alone. Reviewers should read the reason.
- `responseChecks`: opts the action out of a [response handling check](#response-handling-checks) (`boundary`, `pagination` or `errors`), with the reason it behaves differently on purpose. For `pagination` and `errors`, it can name the operations to opt out, and for `errors` the statuses.

`vendorApiFixturesSchema` is the schema.

### GraphQL, MCP and JSON-RPC sources

Connectors that call a GraphQL API, an MCP server or a JSON-RPC 2.0 API have no paths to record, so their operations go by name: `{ "source": "main", "name": "query boards" }` for a GraphQL root field, `tools/call search` for an MCP tool, and `host.get` for a JSON-RPC method. A connector can mix them with OpenAPI sources. Name the format, and the URLs the connector calls, as the spec's URL doesn't tell:

```bash
node scripts/connector_vendor_api --connector monday_com \
  --source main=https://example.com/schema.graphql --format main=graphql \
  --endpoint main=https://api.monday.com/v2
```

- A `graphql` source's URL serves SDL or an introspection result, and an `mcp` source's serves a `tools/list` result, wrapped in JSON-RPC or not. The URL is only read with `GET`, so a server that needs an introspection request or an MCP session, or credentials, is captured once and served from a file.
- GraphQL sources take no overlay corrections or pagination declarations yet.
- A JSON-RPC source's snapshot is an [OpenRPC](https://spec.open-rpc.org/) document with the methods the connector calls, their schemas' refs inlined. An `openrpc` source's URL serves one. Vendors that only publish an HTML reference, a page per method, are converted from it: name the format, and the pages of the methods the connector calls, relative to the source's URL. Two are supported:
  - Zabbix (`zabbix-html`). The converter also reads each method's API object page (`host/object` for `host/get`) to type the params of `create` and `update` methods and the objects `get` methods return:

    ```bash
    node scripts/connector_vendor_api --connector zabbix \
      --source zabbix=https://www.zabbix.com/documentation/8.0/en/manual/api/reference/ \
      --format zabbix=zabbix-html --endpoint zabbix=https://zabbix.example.com/api_jsonrpc.php \
      --pages zabbix=host/get --pages zabbix=host/update
    ```

  - Bitdefender GravityZone (`bitdefender-html`). Its API is versioned per service, at endpoints such as `/api/v1.0/jsonrpc/network`, so a source is one service at one version, and the converter reads that version from the endpoint. A method's page documents its latest version and earlier ones in sections of their own. The reference shows no result schemas, so results are inferred from the examples' responses.

  OpenRPC can only describe a fixed list of params, so two extensions say what else a method takes: `x-params-value`, a single param that is the whole `params` value (Zabbix's `maintenance.delete` takes an array of IDs), and `x-params-list`, params that may also be a list of objects of the named params (Zabbix's `host.update`). `x-read-only` marks a method that only reads, such as Zabbix's `get` methods.
- Where an MCP server's own `tools/list` needs a session or credentials but its vendor publishes a document per tool, `--tool name=url` lists those instead, as URLs absolute or relative to the source's URL. GitHub's server is an example: its repository publishes a definition per tool. This excerpt lists two of them, and a real source lists every tool the connector's actions call, as recording runs them all:

  ```bash
  node scripts/connector_vendor_api --connector github \
    --source mcp=https://raw.githubusercontent.com/github/github-mcp-server/main/pkg/github/__toolsnaps__/ \
    --format mcp=mcp --endpoint mcp=https://api.githubcopilot.com/mcp/ \
    --tool mcp=get_me.snap --tool mcp=search_code.snap
  ```

  Every listed document must be fetched, so a tool the vendor stops publishing fails the source rather than leaving the snapshot quietly short of it. The source's own URL is then never read, and the tools are kept in the order they are listed.
- Where the vendor publishes nothing at all and only serves the spec to a request carrying credentials, the source is **captured** once and committed as the snapshot. Fetch the document yourself, with credentials, save it to a file, and record against it with `--capture`, plus a `--note` saying what capturing it took:

  ```bash
  node scripts/connector_vendor_api --connector box \
    --source mcp=https://mcp.box.com --format mcp=mcp --endpoint mcp=https://mcp.box.com \
    --capture mcp=box_tools.json --note mcp="tools/list of mcp.box.com, called with a developer token"
  ```

  The file has to be the whole document, as the URL serves it: it is the only thing read, so a spec that `$ref`s other files fails, and a Markdown reference, read from an index and the pages it links to, can't be captured. A first capture needs `--note`; a capture again keeps the note unless `--note` replaces it. The source is marked `"captured": true` and is never fetched again: `--refresh` keeps the snapshot, and `--drift` reports the source as `captured` instead of trying to fetch it, which would only answer 401 and open an issue every week. To refresh it, capture it again the same way; the new capture replaces the snapshot, and can also change the source's URL, format or endpoints. Without `--capture`, `--source`, `--format`, `--pages`, `--endpoint` and `--tool` can't change a captured source, as its snapshot was taken from the URL the manifest names. A server such as Box's, whose `tools/list` only answers to credentials, is captured this way.
- Follow the vendor where you can: a moving branch such as `main`, or a URL that always serves the latest file. A URL pinned to a commit always returns the same document, so `--drift` could never see a vendor change in it. Where the vendor only publishes a file per release or a dated file, with no URL for the latest (UniFi's `/network/v10.4.57/openapi.json`, Google's `GTI_API_v3_openapi_spec_10022025.json`), mark the source `"pinned": true` in `manifest.json` and give it a `note` saying why it can't follow the vendor. It is fetched like any other, so a vendor that removes the file still raises an issue and a change is still reported. Drift reports its status as for any source and adds `pinned: true`, as `unchanged` can't show a vendor change at a fixed URL; a drift issue shows it as `pinned URL`. Refreshing it means moving its URL with `--source`, which keeps `pinned` and `latest`; remove them by hand once a source follows the vendor.
- A source whose URL names a version can say where the vendor announces newer ones, with `"latest": { "url": ..., "pattern": ... }`: a page or API response, and a pattern with one capture group that finds a version in it and in the source's URL (`/network/(v\d+(?:\.\d+)+)` for UniFi, whose `/network/` page links the latest release). `--drift` fetches the page and, when the highest version it names is above the URL's, checks the connector against that version too, as if the source had moved: the same comparison as against the latest specs, by the same rules. The newer version's URL is the source's with the version replaced, or `latest.next`, with `{version}` in it, where the vendor moved the file. In `latest.next`, `{match}` stands for all the pattern matched around the version in the page, for a URL that depends on more than the version. The newer versions are compared with the latest specs, so the issue shows what moving changes on top of the refresh, and stays the same while neither version changes. They aren't checked when the latest specs need an issue already. If the connector passes, the refresh PR moves the source to the newer version. If it doesn't, or the connector sends the version itself, `--surface` opens an issue instead: what fails against the newer version, or that every action passes and the source and the version the connector sends need moving together. Mark the latter with `"sentByConnector": true` in `latest`, as Azure's `api-version` and `x-ms-version`, GitHub's `X-GitHub-Api-Version` and a version in the connector's base URL are: the check never moves them, as that changes what the connector calls. Neither holds back the refresh PR, which keeps refreshing the snapshot of the version the URL names. A page that names no version only logs a warning. `--source <name>=<url>` moves a source by hand, refreshes its snapshot and shows what changed.
- A path that carries an API version, such as Azure's `stable/2021-04-10/`, has the same limit on `main`: a new version is a new file. For Azure, point `latest` at the GitHub contents API listing of the `stable` folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/contents/<folder>/stable`, pattern `stable/(\d{4}-\d{2}-\d{2})`), but only where every version folder holds the file the source reads: a folder shared by several specs, such as Monitor's `Insights/stable`, lists versions that lack it, and would report one that isn't there. For those, point `latest` at the recursive Git tree of the folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/git/trees/main:<folder>?recursive=1`) and name the file in the pattern (`stable/(\d{4}-\d{2}-\d{2})/actionGroups_API\.json`), so only versions that hold it count. Where the vendor renamed the file in newer versions, as Azure App Service did (`WebApps.json`, then `openapi.json`), list the folder anyway and point `latest.next` at the new name (`.../stable/{version}/openapi.json`), as a pattern on the old name would never see the move. Where newer versions can be in either `stable/` or `preview/`, as Monitor's metric alerts are, match both folders in the pattern (`(?:stable|preview)/(\d{4}-\d{2}-\d{2}(?:-preview)?)/metricAlert\.json`) and point `latest.next` at `.../Insights/{match}`, so the newer version's URL keeps the folder the listing names.
- `--inspect` skips GraphQL, MCP and JSON-RPC sources, as it reads OpenAPI operations, and captured sources, as the vendor wouldn't serve them to a plain fetch.
- A `read` action may call GraphQL queries, MCP tools annotated `readOnlyHint` and JSON-RPC methods marked `x-read-only`. Anything else needs a `{ "name": "..." }` entry in the action's `queries` in `fixtures.json`, which says it changes no vendor state.
- `--drift` classifies changes to the operations the connector calls, as `oasdiff` does for OpenAPI. A response that widens is breaking, as a connector reading it may not handle the new value: for GraphQL a new value of an enum a response can hold, or a new union member (`findSchemaChanges`), and for MCP a new output enum value. New optional input is non-breaking, as is a new value of an enum only requests send. An MCP tool losing its `readOnlyHint` is breaking, as read actions may only call read-only tools. Any other change to an MCP schema, such as a tighter bound, is treated as breaking. JSON-RPC methods are compared the same way: their params as an object of the named params, their result as its schema, and losing `x-read-only` is breaking, as is a removed method or a change in how a method takes its params.

## Converting vendor references

The emulator serves OpenAPI 3.x, so recording first converts every other format a vendor publishes, with the converters in `src/shared/convert/`, one folder per format. References that need a `--format` list the values it takes.

Swagger 2.0 documents convert to OpenAPI 3.0 with `convertSwagger2` (`shared/convert/swagger2`). Operation-level `schemes` become operation `servers`, examples and defaults are left as they are, operations under AutoRest's `x-ms-paths` convert like those under `paths`, AutoRest's `x-ms-parameterized-host`, which Azure data-plane specs use instead of `host`, becomes a server whose variables are its parameters (with `useSchemePrefix: false`, the scheme moves out of the first parameter's default, so `{endpoint}/{apiVersion}` serves `https://{endpoint}/{apiVersion}`), and path and header arrays in a `collectionFormat` OpenAPI 3 can't express keep it as `x-collection-format`, which the emulator splits them by.

Google API Discovery documents convert to OpenAPI 3.0 with `convertDiscovery` (`shared/convert/discovery`; `isDiscoveryDocument` recognizes them). Each method becomes an operation at its `flatPath` under `rootUrl` + `servicePath`. Reserved expansions such as `v1/{+name}:access` can't match requests, because OpenAPI path parameters can't contain slashes, so `flatPath` is used instead. Each operation gets the API-wide parameters next to its own, its request and response schemas as JSON bodies, and its OAuth scopes as security requirements. Schemas become components, with draft 3 `required: true` property flags moved into `required` lists. Simple media uploads become operations of their own, served from `rootUrl`.

Some vendors publish their API reference as Markdown instead, with an [`llms.txt`](https://llmstxt.org) index linking a page per endpoint, written from a fixed template. `convertMarkdownReference({ format, pages })` (`shared/convert/markdown`) converts the fetched pages to OpenAPI 3.0, and `readLlmsIndex` lists the pages an index links to. Each template has its own parser, while the conversion to OpenAPI is shared: parameters by location, request bodies, nested response fields, and types with their enums, defaults, examples, bounds, patterns, `required`, `deprecated` and nullability. Pages that describe neither an endpoint nor an object are skipped. The formats (`MARKDOWN_REFERENCE_FORMATS`) are:

- `databricks-markdown` ([docs.databricks.com/api/llms.txt](https://docs.databricks.com/api/llms.txt)): nested bullet lists of `name (type, required|optional[, Deprecated])` with `Default:`, `Example:`, `Constraints:` and `Possible values:` lines. Object pages (`The Alert object`) become component schemas, which responses that say "Returns the Alert object" reference; objects with the same name in different API groups are prefixed with the group (`AlertsV1Alert`). Operations are served from any workspace host and take a bearer token.
- `brave-markdown` ([api-dashboard.search.brave.com/llms.txt](https://api-dashboard.search.brave.com/llms.txt)): parameter tables with enums, ranges and defaults in a Constraints column, and flat field tables whose names encode nesting (`web.results[].url`), where a type ending in `?` is optional and nullable. The page's base URL is the server, and its authorization table becomes API key security.

What a template can't express, such as a response given only as an example ("Returns a list of ClusterInfo objects"), is served from the example and corrected with an overlay where needed, not in the parser.

Others publish a reference rendered by [Aglio](https://github.com/danielgtaylor/aglio) from API Blueprint: one static HTML page for the whole API, with no machine-readable file. `convertAglioReference({ format, html })` (`shared/convert/html/aglio`) converts it to OpenAPI 3.0, and the format (`AGLIO_REFERENCE_FORMATS`) supplies what the page leaves out, such as the server. Each action gives a method, a URI template whose `{?limit,offset}` query expression names the query parameters, a "URI Parameters" list with each parameter's type, whether it is required and an example, and the example bodies and statuses of its requests and responses. The page lists no schemas, so request and response schemas are inferred from the examples: their types and properties, none of them required, a `null` making a property nullable and merging the elements of an array. They can therefore be narrower than the API (an example that shows a number where the API also takes a string) and are corrected with an overlay. Request bodies that aren't JSON, such as uploads, are left out. The format is:

- `threatq-html` ([helpcenter.threatq.com](https://helpcenter.threatq.com/Developer_Resources/ThreatQ_REST_API.htm), one file per release): served from any instance's `/api`, with a bearer token on every action but `POST /token`.

Pages rendered by [raml2html](https://github.com/raml2html/raml2html) from a RAML spec convert to OpenAPI 3.1 with `convertRaml2HtmlReference({ format, html })` (`shared/convert/html/raml2html`). Each method's dialog gives its method and path, its URI, query and header parameters with their types (`one of a, b` becoming an enum), whether they are required and an example, and the statuses and bodies of its requests and responses. Bodies keep the JSON Schema the page embeds, read as 3.1 schemas without their draft-04 `$schema` and `id`; bodies with only examples get schemas inferred from them as above. The format (`RAML2HTML_REFERENCE_FORMATS`) is:

- `otx-html` ([otx.alienvault.com](https://otx.alienvault.com/assets/static/external_api.html)): the page's relative base URI `/api/v1` is repeated in every path, so the server is the host, with an `X-OTX-API-KEY` header.

[Slate](https://github.com/slatedocs/slate) pages are written by hand, so `convertSlateReference({ format, html })` (`shared/convert/html/slate`) converts the endpoint sections a format names (`h1` ids) to OpenAPI 3.0. Each section's curl example gives the method (`-X`, `-G` for a GET with a query, or POST when it sends data) and the path below the format's server, and its `field` table the parameters: required when its `required` or `default` column says so, and an integer with bounds and a default when its `min`, `max` or `default` is a number. GET and DELETE parameters are sent in the query, others in a form body (multipart with `-F`). Response schemas are inferred from the JSON examples, skipping `...` elisions and examples that only hold `errors`. The format (`SLATE_REFERENCE_FORMATS`) is:

- `abuseipdb-html` ([docs.abuseipdb.com](https://docs.abuseipdb.com/)): the `*-endpoint` sections, served from `https://api.abuseipdb.com/api/v2` with a `Key` header.

Duo writes its references by hand in one layout, which `convertDuoReference({ format, html })` (`shared/convert/html/duo`) converts to OpenAPI 3.0. Each endpoint is a `GET /admin/v1/users/[user_id]` block under its heading; the same blocks after a header such as "Example Request", or with a query, are example requests. Its section runs to the next heading of its level or above, or to another endpoint's heading, and gives:

- its parameters, in the tables under "Parameters" (`Parameter`, `Paging Parameter`, `Query Parameter` or `Param`, then `Required?` and sometimes `Allow Multiple?`). A parameter is required when `Required?` says so outright, not "Required if …", and its table doesn't follow a bold label such as "Passcode", which names the value of another parameter it applies to. `alias1...4` stands for four parameters. GET and DELETE parameters are sent in the query, others in a form body, all as strings, and those that allow multiple values as arrays.
- its statuses, under "Response Codes", together with those the page lists for every signed request.
- its example responses, under "Example Response", without a leading status line, and with strings that wrap over lines joined. An endpoint that shows none and links to another ("Same as Retrieve User by ID") takes that one's examples.

The successful response is inferred from the examples, with the envelope the page describes (`stat` of `"OK"` and a `response`), and every other status gets the failure envelope (`stat` of `"FAIL"`, an integer `code`, a `message` and an optional `message_detail`). The format (`DUO_REFERENCE_FORMATS`) is:

- `duo-html` ([duo.com/docs/adminapi](https://duo.com/docs/adminapi), [duo.com/docs/authapi](https://duo.com/docs/authapi)): served from any customer's API hostname, with the HMAC signature as Basic auth.

ServiceNow publishes its [REST API reference](https://www.servicenow.com/docs/r/api-reference/rest-apis/api-rest.html) as a Fluid Topics portal, rendered in the browser, so a topic's own URL serves no content. The same topics are published as Markdown in ServiceNow's documentation repository ([`ServiceNow/ServiceNowDocs`](https://github.com/ServiceNow/ServiceNowDocs)), which is what the sources fetch. `convertServiceNowReference({ format, html })` (`shared/convert/html/servicenow`) converts one topic to OpenAPI 3.0, so a connector that calls several APIs has a source per topic. Each endpoint is an `article` whose heading gives its method and route (`Table - GET /now/table/{tableName}`) and whose "Default URL" gives its path:

- its path, query and request body tables. A description that starts with `Required.` makes the field required, `Data type:` gives its type, `Default:` its default when that is a single value, and a `Valid values:` list of `value: what it does` its enum. `api_version` is left out, as the default URL has none, and a `name-value pairs` row stands for any field. A body of `<String>` is a file sent as it is, and a `multipart/form-data` request is the upload with its `table_name`, `table_sys_id` and `uploadFile`.
- its status codes table. Every error status has the failure body ServiceNow documents for its REST errors.
- the JSON example of its cURL request that has a `result`, which gives the successful response's schema as the other converters infer it. A binary download, such as an attachment's `/file`, is served as any content type.

The release (`info.version`) is the one the topic names. The server is any instance's host, and requests take Basic or bearer authentication. The format (`SERVICENOW_REFERENCE_FORMATS`) is:

- `servicenow-markdown`: the topic's page in the documentation repository (`markdown/api-reference/rest-apis/c_TableAPI.md`). It has a branch per release and its default branch is the latest, so a source of `https://raw.githubusercontent.com/ServiceNow/ServiceNowDocs/HEAD/markdown/api-reference/rest-apis/c_TableAPI.md` follows ServiceNow's releases and needs neither `pinned` nor `latest`. The page's Markdown keeps the layout of the HTML topic, with the parameter tables as raw HTML, and `info.version` is its `release`.

`convertHtmlReference({ format, html })` (`shared/convert/html`) converts a page of any of these formats (`HTML_REFERENCE_FORMATS`) with its converter.

Tenable Security Center's API reference ([docs.tenable.com/security-center/api](https://docs.tenable.com/security-center/api/), exported from Confluence) is a page per resource, so `convertTenableScReference({ pages })` (`shared/convert/html/tenable_sc`) converts the fetched pages together (`tenable-sc-html`). The pages have a heading per path (listed under `{id}` and `{uuid}`) and the methods under it in a panel, a table or a bare heading, so `TENABLE_SC_OPERATIONS` lists the operations a connector may call with their pages, and a page with none is an error. For each operation the converter reads:

- Its query parameters: `fields`, `expand` and `filter` where a sub-heading introduces them, and any `?name=`, `name=<value>` or `name <number>` the text names. A GET operation also takes the properties of its request template as query parameters.
- Its JSON request, from the templates the pages write instead of schemas (`"port" : <number> DEFAULT 1,`): a property is typed only where its template is clear (`<string> "a" | "b"` is an enum), a number is also accepted as text, and none is required.
- Its answer, inferred from the examples under "Example Response". The examples are typed by hand, so a missing comma or colon and an elided \`...\` are repaired, and one with a bracket missing is read up to the mistake. An example that can't be read leaves the answer the envelope every call returns (\`type\`, \`response\`, \`error_code\`, \`error_msg\`, \`warnings\`, \`timestamp\`), which an overlay can fill in.

The source serves from any installation (`https://{host}/rest`) with the key in the `x-apikey` header.

Qualys's VM and PA API reference ([docs.qualys.com/en/vm/qweb-all-api](https://docs.qualys.com/en/vm/qweb-all-api/), written in Adobe RoboHelp) is a page per operation, of its own layout, so `convertQualysReference({ pages })` (`shared/convert/html/qualys`) converts the fetched pages together (`qualys-reference-html`). Which operations a page documents is listed in `QUALYS_OPERATIONS`: a page documents several actions at once or none by name, and every operation lists the path and API version it is documented for, so the converter reads that version's section, the part after the method line (`GET POST/api/3.0/fo/scan/?action=list`) up to the next one. A section gives:

- Its parameters, in `Parameter | Required/Optional | Data Type | Description` tables in the section, or in the page of parameters it links to (`scan_list_params.htm`). Every parameter is a string, as the data types are wrong for some (a scan reference is an "Integer") and everything is text in a query or a form; `name={0|1}` lists the values of an enum. A parameter is required when every table of the section requires it, and none is when its table groups parameters by what selects them. A GET operation's parameters are sent in the query, a POST operation's in a form body.
- Its answer, inferred from the XML examples that parse (the pages cut and elide them by hand, and those are left out), as each example gives the elements and attributes of the document. All values are text. An element under a `*_LIST` or `*_SET` is a list, and any other is one only where an example repeats it, so a schema can be narrower than the API, and an overlay corrects it. A page without an example that names `simple_return.dtd` is answered with the SIMPLE_RETURN document, which is also how every operation answers an error. An operation that fetches a file lists the media types it is sent in as `fileMediaTypes` in `QUALYS_OPERATIONS` (`application/json`, `text/csv` or `text/xml`), each a string or, for JSON, a list of records; the first is the one the emulator generates.

The `action` query parameter picks an operation among those of a path, so it is required with the operation's value, and the path is written with it in `x-ms-paths` (`/api/3.0/fo/scan/?action=list`) for the emulator to tell the operations apart, as AutoRest specs do. The source serves from the API server of any platform (`https://{host}`) with Basic auth, and every operation requires the `X-Requested-With` header.

- `qualys-reference-html` ([docs.qualys.com/en/vm/qweb-all-api](https://docs.qualys.com/en/vm/qweb-all-api/)): the pages under `mergedProjects/`, such as `qapi-scan/vm_scans/list_vm_scans.htm`.

AWS publishes its APIs as [Smithy](https://smithy.io) models ([`aws/api-models-aws`](https://github.com/aws/api-models-aws)), in the JSON AST that `isSmithyModel` recognizes. `convertSmithy(model)` (`shared/convert/smithy`) converts an `aws.protocols#restJson1` service (such as EKS, Lambda and X-Ray) to OpenAPI 3.0; models with several services take `{ service }`.

- Operations bound to the service or to its resources get their method and path from `@http`. Greedy labels such as `{Key+}` may span path segments, and URIs that fix query parameters (`/2018-10-31/layers?find=LayerVersion`) go under `x-ms-paths`.
- Input members become path, query and header parameters by `@httpLabel`, `@httpQuery`, `@httpQueryParams` (a form-exploded object, which takes the query keys no other member binds) and `@httpHeader`; the `@httpPayload` member, or the remaining members as a JSON object (`<Operation>RequestContent`, with `@jsonName`), become the body. A blob payload without a `@mediaType` takes `application/octet-stream` or any JSON, as Lambda Invoke payloads are sent. Output members become response headers and the body (`<Operation>ResponseContent`) at the `@http` status, or at `2XX` when an `@httpResponseCode` member sets it.
- Modeled errors of the operation and the service become responses at their `@httpError` status (400 for client and 500 for server errors otherwise). Errors that share a status are an `anyOf`, as error bodies with only a `message` match several of them.
- Shapes map to JSON Schema: structures, unions and enums as components, with `@required`, `@clientOptional`, `@length`, `@range`, `@pattern`, `@default`, `@sparse`, `@deprecated` and `@sensitive`. Timestamps follow `@timestampFormat` or the binding's default (epoch seconds in documents, `http-date` in headers, `date-time` in query strings and labels), blobs are base64 in documents (with `@length` bounds converted to the encoding's length) and raw bytes as payloads, and event streams are `application/vnd.amazon.eventstream`.
- Requests are served from `https://{endpointPrefix}.{region}.amazonaws.com` and, for SigV4 services, must carry an `Authorization` header (the signature isn't checked).

`smithy_openapi_parity.test.ts` compares the conversion with [smithy-openapi](https://smithy.io/2.0/guides/model-translations/converting-to-openapi.html), AWS's own, for the operations the connectors call, and lists where the two differ on purpose.

AWS's JSON RPC protocols, `awsJson1_0` and `awsJson1_1` (CloudWatch, CloudWatch Logs), have no paths, so `convertSmithy` describes them by operation instead (`toAwsJsonDocument`): `POST /<Operation>` on the regional host, with the input and output documents by member name (awsJson ignores `@jsonName`), the modeled errors at their `@httpError` status (or 400 for client and 500 for server errors), and an `x-amz-json` extension (`version`, `targetPrefix`, `endpointPrefix`) by which the emulator serves the document (see its README).

`aws.protocols#restXml` services, such as S3, convert like `restJson1` ones, with XML documents:

- Bodies are `application/xml`. Their schemas carry OpenAPI `xml` objects: the root element is the input or output shape's name (or `@xmlName`), with the service's `@xmlNamespace`; members are elements named by `@xmlName`, or attributes with `@xmlAttribute`, in their `@xmlNamespace`; lists are wrapped in `member` elements unless renamed or `@xmlFlattened`; and maps, which OpenAPI's `xml` can't describe, carry `x-smithy-xml-map` with their `entry`, key and value names. Timestamps in documents are `date-time`, and floats also take `NaN`, `Infinity` and `-Infinity` wherever they're sent.
- Errors are `<ErrorResponse><Error>` documents with the error's `Type`, `Code` (its name) and members, and a `RequestId`, or a bare `<Error>` for services with `noErrorWrapping` (S3).
- Operations with an `@endpoint` host prefix are served from that subdomain, and operations with an `@httpResponseCode` member also declare `2XX`. Members bound to the query or a label don't apply to responses, so they're part of the body there.
- Smithy mixins are expanded into the shapes that use them.
- S3: bucket operations are also served from virtual-hosted buckets (`{Bucket}.s3.{region}.amazonaws.com`, and its dual-stack and Transfer Acceleration hosts), whose `Bucket` server variable supplies the path parameter (`x-path-parameter`). S3's `x-id` query parameters, which only tell SDKs' routers apart, are optional (`x-optional-fixed-query`), so `GET /{Bucket}/{Key}` is GetObject unless the query says otherwise, such as `uploadId` for ListParts. S3 Express's control operations are served from `s3express-control.{region}.amazonaws.com`, and `@s3UnwrappedXmlOutput` operations answer with their one member as the root (`<LocationConstraint>`).

The emulator's tests of the AWS protocols serve committed conversions of their Smithy models (see its README); `src/shared/convert/smithy/emulator_fixtures.test.ts` fails when one is out of date, and rewrites them with `UPDATE_EMULATOR_FIXTURES=true`.

Microsoft Learn serves each page of its API references as Markdown to a request that asks for `text/markdown` (`Accept: text/markdown`, or the `accept=text/markdown` query parameter, which is what the source fetches so that every page is a plain URL). `convertLearnReference({ reference, pages })` (`shared/convert/markdown/learn`) converts the fetched pages of a reference together (`learn-markdown`). The pages share one template ("HTTP request", "Request headers", "Request body", "Response", "Example"), but say which entity an operation answers with only in prose, often without a link, so `LEARN_REFERENCES` lists, per reference, the operations a connector may call with their page, method, path and answer, the entities and their pages, and what the pages leave out. A page with no operation there is an error. For each operation the converter reads:

- Its method and path, from the page's "HTTP request" block, which must give the ones listed, or the page has changed. The block is written by hand, so it is normalized: a full URL or a bare `/api/...` path, an `/API` prefix, a method in any case (`Delete`), a `URL: GET:` prefix, placeholders spelled `{id}`, `{machine action id}` (wrapping onto the next line), `{machine_id}` or `<machineactionid>`, all in camelCase, and OData function paths such as `findbyip(ip='{IP}',timestamp={TimeStamp})`, whose placeholders are path parameters within the segment. A page that documents several methods in numbered sections (`## 1 Export health reporting (JSON response)`) is read by the section of the operation's block.
- Its parameters: the path's placeholders, the "Request URI parameters" table as query parameters, and where the page says it supports OData queries, `$filter`, `$top` (with the maximum the page states, including where it writes `$stop`) and `$skip`.
- Its request body, from the `Parameter | Type | Description` table under "Request body": a field is required when its description says `**Required**`, and a string lists its enum as "Possible values are" or "Allowed values are" followed by values marked as code, bold or quoted. A type that links to an entity page (`List<[Indicator](ti-indicator)>`) references that entity.
- Its success status, the first 2xx the "Response" section names.
- Its answer, as `LEARN_REFERENCES` lists it: an entity, a collection of them in OData's `{ value: [...] }` envelope, no body, or the page's response example, for answers no entity page describes (statistics, download links). Entities come from the `Property | Type | Description` table of their page, or of the section of it the reference names, with property names in camel case (pages write `ID` and `Name` for `id` and `name`). Examples are written by hand, so about half of them aren't JSON (`"osPlatform": "Windows10" "Windows11"`): an example is read with its status line and headers skipped, `...` elisions and Markdown escapes (`\@odata`, `\$metadata`) dropped, and a string that wraps onto the next line joined, and one that still isn't JSON is an error. This is why schemas come from the tables wherever there is one.

Learn's type names become JSON Schema: `String`, `Guid` (`uuid`), `DateTimeOffset` and `DateTime` (`date-time`), `Int32`, `Long` (`int64`), `Double` and `Numeric`, `Boolean`, `Class` (an object), collections (`String collection`, `List of strings`, `String[]`, `array[string]`, `Array`), and `Nullable` ones nullable. An `Enum` is a string of the values its description lists, and says nothing of its type when it lists none (the Indicator's `generateAlert` is a boolean). A type the reference doesn't define, such as `IpAddress`, allows any value. The reference supplies its servers, a bearer token, and the error every operation can answer with. The reference (`LEARN_REFERENCES`) is:

- `learn-markdown` for Defender for Endpoint ([learn.microsoft.com/en-us/defender-endpoint/api](https://learn.microsoft.com/en-us/defender-endpoint/api/exposed-apis-list)): the pages under `defender-endpoint/api/`, such as `get-machines`, served from `api.security.microsoft.com`, its regional hosts (`eu.api.security.microsoft.com`, …), the legacy `api.securitycenter.microsoft.com` and the US Government hosts, with the `{ "error": { "code", "message", "target" } }` body of [its errors](https://learn.microsoft.com/en-us/defender-endpoint/api/common-errors). Its reference index is [`toc.json`](https://learn.microsoft.com/en-us/defender-endpoint/toc.json).

## Drift detection

`--drift` compares a connector's committed artifacts with the vendor's latest specs, without writing them:

```bash
# One connector, or every connector with a manifest when --connector is left out
node scripts/connector_vendor_api --drift --connector firecrawl --report target/drift.json
```

For each connector it:

- fetches every source in `manifest.json` (a source that doesn't load is reported as unreachable);
- records the actions against the committed snapshots and against the latest specs, with the overlay applied, as a refresh would, but in a temporary copy of the folder;
- compares each regenerated snapshot with the committed one and classifies the changes with [`oasdiff`](https://github.com/oasdiff/oasdiff) `changelog`. The binary is `OASDIFF_BIN`, else `oasdiff` on the `PATH`, as for `@kbn/api-contracts`; Kibana's CI agents have it. A response that widens (a new enum value, a longer string) is breaking, since a connector reading the field may not handle it; deprecations are their own kind;
- verifies the new values of a response enum an action reads by running the action against the regenerated artifacts, with a response in which the field holds each new value (`verifyEnumValues`). The recording can't tell an action that only passes the value along from one that branches on it, so the handler is run on it instead. A value the handler copes with, without throwing, isn't reported; one it throws on, or that no response of the action could hold, stays in the field changes. This applies to both the latest specs and the newer versions;
- compares each GraphQL schema, cut down to the root fields the manifest records, with its committed snapshot using `graphql-js`'s schema changes, plus newly deprecated root fields, arguments and fields. Each change names its schema coordinate (`Item.name`) and is attributed to the root fields whose request or response reaches it, with the change ids `oasdiff` uses. An action's field use and its queries' selections are resolved to coordinates, so a changed field only concerns the actions that read, select or send it;
- reports overlay actions that no longer match the latest specs;
- for a source whose vendor names a newer version (`latest`), records the actions against that version too, in another copy, and reports in `newer` whether the connector passes against it.

Each connector in the JSON report gets a `verdict` and an `outcome`, and each of its sources a `status`; [States](#states) defines them. A connector the check can't run on at all is reported with an `error` instead.

`--surface` turns a report into GitHub issues, with `gh` and its `GITHUB_TOKEN`:

```bash
node scripts/connector_vendor_api --surface --report target/drift.json --github-repo elastic/kibana --dry-run
```

Each connector whose outcome is `issue`, or whose vendor names a newer version that it fails against or sends itself, gets one issue labelled `connector-validation`, found again on later runs by a marker in its body. The issue reports the two-run result, the classified changes, the problems and the stale overlay actions, and mentions the CODEOWNERS of the connector's spec module (not of its `vendor_api` folder, which the check's own team owns). It also carries those teams' `Team:` labels, as `teams.jsonc` in `@kbn/code-owners` gives them, so the repository's triage doesn't label it by guessing; an issue that stays open gets any of them it lacks, and labels it already has are kept. A change of owners alone updates the mention without a comment. A later run updates it when the findings change, reopens it when the connector drifts again, and closes it once the connector no longer needs an issue or no longer has vendor API artifacts. The issue points to the `/update-connector` skill, which fixes the connector, and to the `ai:update-connector` label, which has the `update-connector-fixer` workflow run the skill on CI and open a draft PR. The summary (`--summary`, default `target/connector_vendor_api/drift_summary.json`) lists the connectors to refresh, under `adopt` the sources the refresh moves to a newer version, and the body of the refresh PR. It also says how much the check covers (`coverage`, and as Markdown in `coverageAnnotation`): how many connectors are recorded, exempt (permanent or temporary) or neither, read from the committed artifacts as `--coverage` reads them; how many of the checked connectors can detect a vendor change, because they have a source that is fetched rather than captured and every such source was fetched on this run (the others are counted as captured only, or as having an unreachable source); and per connector, how many of its actions are tracked, meaning they call an operation a source describes, out of every action it declares. Both per-connector counts come from the drift report, so a report saved from another checkout stays consistent; a report written before coverage existed is still surfaced, and the annotation says its connectors' actions, and whether they can detect a vendor change, are unknown. If the coverage report can't be built, `--surface` logs a warning and leaves coverage out. Each `--drift` entry carries the same per-connector numbers in `coverage`, with its following sources, the pinned ones among them, its captured sources and its unmatched requests; the annotation marks the pinned ones, as their fixed URL only shows a vendor that edits or removes that file. `--dry-run` reads the issues but only logs what it would write.

The `kibana / connector vendor API drift` Buildkite pipeline (`.buildkite/pipelines/connector_vendor_api_drift.yml`) runs both weekly, creates the `connector-validation` label if it's missing, shows the coverage in the build annotation, and refreshes the artifacts of the `refresh` connectors in a single bot PR, moving the `adopt` sources with `--source`, which it closes once there is nothing left to refresh. A connector whose move fails is refreshed at the version it has, and one whose refresh fails is left out; `--refresh-pr-body` then writes the PR's description from the drift report with them as `--not-moved` and `--left-out`, so it describes what the PR commits. A failing coverage report fails the step, but only after the drift check and the refresh have run. Start a build by hand to check now; set `CONNECTOR_VENDOR_API_CONNECTOR` on the build to check one connector, which leaves the refresh PR alone. `CONNECTOR_VENDOR_API_GITHUB_REPO` in its resource definition switches it from a dry run (empty) to a sandbox repository or to `elastic/kibana`.

### How a run decides

These diagrams follow the code: the Buildkite step (`.buildkite/scripts/steps/connector_vendor_api_drift.sh`), then `detectDrift` (`drift_checking/detect_drift.ts`) and `surfaceDrift` (`drift_checking/handle_detected_drift/surface_drift.ts`) for each connector.

**The weekly run**

```mermaid
flowchart TD
    start(["The weekly build starts, or a person starts a build"]) --> mode{"What is the value of CONNECTOR_VENDOR_API_GITHUB_REPO?"}
    mode -- "no value" --> dry["Dry run on elastic/kibana:<br/>read the issues and log the changes.<br/>Do not write. Do not open a PR"]
    mode -- "a different repository" --> sandbox["Sandbox: write the issues to that repository.<br/>Do not open a PR"]
    mode -- "elastic/kibana" --> live["Live: write the issues and open the refresh PR"]
    dry --> oas
    sandbox --> oas
    live --> oas{"Is oasdiff available?<br/>The step installs 1.37.0 if OASDIFF_BIN has no value"}
    oas -- "no" --> failOas(["The step stops with an error"])
    oas -- "yes" --> detect["--drift: examine each connector that has a vendor_api/manifest.json,<br/>or only CONNECTOR_VENDOR_API_CONNECTOR<br/>(refer to Detecting one connector)"]
    detect -- "error" --> failDetect(["The step stops with an error"])
    detect --> report[("drift.json")]
    report --> label["If the run is not a dry run:<br/>create the connector-validation label if it does not exist"]
    label --> surface["--surface: do the steps for each report entry<br/>(refer to Surfacing one connector)"]
    surface -- "error before it writes the summary" --> failSurface(["The step stops with an error"])
    surface --> summary[("drift_summary.json:<br/>the action for each connector, the connectors to refresh,<br/>the sources to move to a newer version (#quot;adopt#quot;),<br/>the text of the refresh PR")]
    summary --> anyRefresh{"Are there connectors to refresh?"}
    anyRefresh -- "yes" --> refreshEach["Do --refresh for each connector, with --source for each source in #quot;adopt#quot;.<br/>If the move fails, do a plain refresh.<br/>If the refresh fails, undo it, remove it from the PR,<br/>and record the step as failed.<br/>--refresh-pr-body writes the PR text as the refreshes went"]
    refreshEach --> staged{"Did the refreshes change an artifact?"}
    staged -- "no" --> stale
    staged -- "yes" --> scope{"What are the mode and the scope?"}
    scope -- "dry run or sandbox" --> logOnly["Log the changes that the PR would make"]
    scope -- "live, one connector" --> logOnly
    scope -- "live, all connectors" --> refreshPr["Make connector-vendor-api-refresh again from main, and force-push it.<br/>Update the open refresh PR, or open a new refresh PR"]
    anyRefresh -- "no" --> stale{"Is the run live and for all connectors,<br/>with no failures and no refresh PR?"}
    logOnly --> stale
    refreshPr --> stale
    stale -- "yes" --> closeStale["Close the open refresh PR, if there is one.<br/>Its artifacts are old"]
    stale -- "no" --> annotate
    closeStale --> annotate["Add the action for each connector to the build annotation"]
    annotate --> exitCheck{"Did a connector, a GitHub write or a refresh fail?"}
    exitCheck -- "yes" --> failExit(["The step stops with an error"])
    exitCheck -- "no" --> pass(["The step is successful"])
```

**Detecting one connector**

Exempt connectors, and those not recorded yet, have no `vendor_api/manifest.json` and are not checked.

```mermaid
flowchart TD
    conn(["A connector with a vendor_api/manifest.json"]) -- "the check stops with an error" --> errEntry(["A report entry with the error"])
    conn --> snap["Record the actions offline against the committed snapshots,<br/>and run the response handling checks against them.<br/>Result: snapshot problems"]
    snap --> eachSource["Do these steps for each source in manifest.json.<br/>Do the steps for all sources at the same time"]
    eachSource --> isCaptured{"Is the source #quot;captured#quot;?"}
    isCaptured -- "yes" --> stCaptured["status: #quot;captured#quot;<br/>Do not fetch the source"]
    isCaptured -- "no" --> loads{"Does the latest spec load?"}
    loads -- "no" --> stUnreachable["status: #quot;unreachable#quot;, with the error"]
    loads -- "yes" --> loaded["The spec is loaded"]
    stCaptured --> hasLatest
    stUnreachable --> hasLatest
    loaded --> hasLatest{"Does the source have #quot;latest#quot;?"}
    hasLatest -- "no" --> noNewer
    hasLatest -- "yes" --> latestPage["Read the page of the vendor"]
    latestPage --> pageResult{"Which version does the page show?"}
    pageResult -- "a version higher than the version in the URL" --> newer["Add #quot;newerVersion#quot;"]
    pageResult -- "the version in the URL, or a lower version" --> noNewer["Add nothing"]
    pageResult -- "no version, or the page does not load" --> newerError["Add #quot;newerVersionError#quot;, and log a warning"]
    newer --> anyUnreachable
    noNewer --> anyUnreachable
    newerError --> anyUnreachable{"Is a source unreachable?"}
    anyUnreachable -- "yes" --> noCompare["Do not compare.<br/>The loaded sources get status: #quot;not-compared#quot;.<br/>There are no latest problems"]
    anyUnreachable -- "no" --> compare["In a temporary copy, refresh the artifacts:<br/>record the actions against the latest specs, with the overlay.<br/>If that succeeds, run the response handling checks against the copy.<br/>Result: latest problems (response handling problems the snapshots have too are left out), changes to the operations that the actions call,<br/>and overlay actions that do not apply.<br/>Keep the copy for the newer check if a source has #quot;newerVersion#quot;"]
    compare --> same{"For each loaded source:<br/>is the new snapshot the same as the committed snapshot?"}
    same -- "yes" --> stUnchanged["status: #quot;unchanged#quot;"]
    same -- "no" --> stChanged["status: #quot;changed#quot;<br/>oasdiff gives each change a kind: breaking, deprecation or non-breaking.<br/>Without oasdiff, the changes have no kind"]
    noCompare --> pinMark
    stUnchanged --> pinMark
    stChanged --> pinMark["For each source with #quot;pinned#quot; in manifest.json: add #quot;pinned: true#quot;"]
    pinMark --> snapProblems{"Are there snapshot problems?"}
    snapProblems -- "yes" --> vRegression["verdict: #quot;kibana-regression#quot;"]
    snapProblems -- "no" --> compared{"Did the check compare against the latest specs?"}
    compared -- "no" --> vUnknown["verdict: #quot;unknown#quot;"]
    compared -- "yes" --> latestProblems{"Are there latest problems?"}
    latestProblems -- "yes" --> vDrift["verdict: #quot;vendor-drift#quot;"]
    latestProblems -- "no" --> vHealthy["verdict: #quot;healthy#quot;"]
    vRegression --> needsIssue
    vUnknown --> needsIssue
    vDrift --> needsIssue
    vHealthy --> needsIssue{"Is one of these conditions true?<br/>The verdict is not #quot;healthy#quot;.<br/>An overlay action does not apply.<br/>A response field that an action reads changed.<br/>An action calls an endpoint that manifest.json marks #quot;removed#quot;.<br/>A source is unreachable.<br/>A changed source has no kind.<br/>A change must have a review (refer to Reviewing a change)."}
    needsIssue -- "yes" --> outIssue["outcome: #quot;issue#quot;"]
    needsIssue -- "no" --> refreshNeeded{"Do the actions call different operations,<br/>or did a source change?"}
    refreshNeeded -- "yes" --> outRefresh["outcome: #quot;refresh#quot;"]
    refreshNeeded -- "no" --> outNone["outcome: #quot;none#quot;"]
    outIssue --> hasNewer
    outRefresh --> hasNewer
    outNone --> hasNewer{"Did the check compare against the latest specs,<br/>and does a source have #quot;newerVersion#quot;?"}
    hasNewer -- "no" --> noNewerCheck(["Do not add #quot;newer#quot;"])
    hasNewer -- "yes" --> isIssueOutcome{"Is the outcome #quot;issue#quot; for more than calls to removed endpoints?"}
    isIssueOutcome -- "yes" --> newerSkipped(["Add #quot;newer#quot; without a check:<br/>only the URLs of the newer versions"])
    isIssueOutcome -- "no" --> newerLoads{"Does the newer version load?<br/>Its URL is the source URL with the new version, or #quot;latest.next#quot;"}
    newerLoads -- "no" --> newerBroken(["newer.validates: #quot;false#quot;, with the error"])
    newerLoads -- "yes" --> newerCompare["In a different copy, record the actions against the newer versions,<br/>as if the sources moved to them.<br/>Compare the result with the artifacts from the latest specs"]
    newerCompare -- "the check stops with an error" --> newerBroken
    newerCompare --> newerOutcome{"Is that outcome #quot;issue#quot; for more than calls to removed endpoints?"}
    newerOutcome -- "yes" --> newerFails(["newer.validates: #quot;false#quot;, with the problems"])
    newerOutcome -- "no" --> newerPasses(["newer.validates: #quot;true#quot;"])
```

A newer version doesn't decide the outcome: surfacing handles it.

**Reviewing a change**

Each classified change of a changed source:

```mermaid
flowchart TD
    change(["A change that oasdiff gave a kind"]) --> called{"Is the change to an operation that an action calls,<br/>or to all of the spec?"}
    called -- "to all of the spec, such as a security scheme, a server<br/>or a shared component, or to an operation that no action calls" --> kindUncalled{"What is the kind of the change?"}
    kindUncalled -- "non-breaking" --> noReview(["A review is not necessary"])
    kindUncalled -- "deprecation" --> review(["A review is necessary"])
    kindUncalled -- "breaking" --> runVerifies{"Is the verdict #quot;healthy#quot;, and is the change a request change<br/>that the recorded actions verify?"}
    runVerifies -- "yes" --> noReview
    runVerifies -- "no" --> fieldVerifies{"Is the verdict #quot;healthy#quot;, does the check record the field use of all actions,<br/>and does a comparison of the fields that the actions read verify the change?"}
    fieldVerifies -- "yes" --> noReview
    fieldVerifies -- "no" --> review
    called -- "to an operation that an action calls" --> eachCaller["Do these steps for each action that calls the operation"]
    eachCaller --> deprecatedProperty{"Does the change deprecate a property, and does the action<br/>pass the two runs with a record of its field use?"}
    deprecatedProperty -- "yes" --> usesIt{"Does the action send, read, copy or return the property?"}
    usesIt -- "yes" --> callerReviews["This action must have a review of the change"]
    usesIt -- "no" --> callerSkips["This action does not need a review of the change"]
    deprecatedProperty -- "no" --> kindCalled{"What is the kind of the change?"}
    kindCalled -- "non-breaking" --> callerSkips
    kindCalled -- "deprecation" --> callerReviews
    kindCalled -- "breaking" --> callerVerifies{"Does the action pass the two runs, and does the run verify the change?<br/>Or does the action pass with a record of its field use,<br/>and does a comparison of the fields verify the change?"}
    callerVerifies -- "yes" --> callerSkips
    callerVerifies -- "no" --> callerReviews
    callerReviews --> anyReviews
    callerSkips --> anyReviews{"Must one or more actions have a review of the change?"}
    anyReviews -- "yes" --> review
    anyReviews -- "no" --> noReview
```

**Surfacing one connector**

`--dry-run` logs each write below instead of making it.

```mermaid
flowchart TD
    entry(["A report entry"]) --> hasError{"Does the entry have an error?"}
    hasError -- "yes" --> aFailed(["action: #quot;failed#quot;"])
    hasError -- "no" --> findIssue["Find the issue of the connector:<br/>the issue with the connector-validation label and the marker of the connector.<br/>Use the open issue. If there is no open issue, use the last closed issue"]
    findIssue --> adopts{"Apart from calls to removed endpoints,<br/>is the outcome not #quot;issue#quot;, and does the connector pass against<br/>a newer version that it does not send?"}
    adopts -- "yes" --> addAdopt["Add the connector to the refresh PR, and move these sources"]
    adopts -- "no" --> isRefresh{"Apart from calls to removed endpoints,<br/>is the outcome #quot;refresh#quot;?"}
    isRefresh -- "yes" --> addRefresh["Add the connector to the refresh PR"]
    isRefresh -- "no" --> needIssue
    addAdopt --> needIssue
    addRefresh --> needIssue{"Is the outcome #quot;issue#quot;?<br/>Or is there a newer version that the connector fails against,<br/>that the check did not examine, or that the connector sends?"}
    needIssue -- "no" --> isOpen{"Is the issue open?"}
    isOpen -- "no" --> aOutcome(["action: the outcome,<br/>or #quot;refresh#quot; if the connector moves to a newer version"])
    isOpen -- "yes" --> pageFailed{"Does the issue show a newer version of a source,<br/>and did the page of that source not load in this run?"}
    pageFailed -- "yes" --> aInconclusive(["action: #quot;inconclusive#quot;<br/>The issue stays open"])
    pageFailed -- "no" --> closeIssue["Write a comment, and close the issue"]
    closeIssue --> aClosed(["action: #quot;closed#quot;"])
    needIssue -- "yes" --> isIssue{"Is the outcome #quot;issue#quot;?"}
    isIssue -- "yes" --> renderAll["Write all the findings in the issue"]
    isIssue -- "no" --> renderNewer["Write the newer-version issue:<br/>the problems with the newer version,<br/>or the instruction to move the version that the connector sends"]
    renderAll --> existing
    renderNewer --> existing{"What is the state of the issue?"}
    existing -- "there is no issue" --> create["Create the issue, with the connector-validation label<br/>and the Team labels of the connector's CODEOWNERS"]
    create --> aCreated(["action: #quot;created#quot;"])
    existing -- "closed" --> reopen["Open the issue again with the new text, and write a comment"]
    reopen --> aReopened(["action: #quot;reopened#quot;"])
    existing -- "open, with different findings or a different title" --> update["Update the issue, and write a comment"]
    update --> aUpdated(["action: #quot;updated#quot;"])
    existing -- "open, with the same findings" --> touch["If only the last-checked date changed,<br/>update the text. Do not write a comment"]
    touch --> aUnchanged(["action: #quot;unchanged#quot;"])
    closeIssue -. "the GitHub write fails" .-> aFailed
    create -. "the GitHub write fails" .-> aFailed
    reopen -. "the GitHub write fails" .-> aFailed
    update -. "the GitHub write fails" .-> aFailed
```

After every entry, each open issue of a connector that no longer has a `vendor_api/manifest.json` is commented on and closed. `--surface` writes the summary, then fails if any connector's action is `failed`.

`--coverage` writes one JSON document per connector as NDJSON (default `target/connector_vendor_api/coverage.ndjson`, or `--report`; `--json` writes one JSON array to `coverage.json` instead), from the committed artifacts and without network access. A coverage dashboard reads it. Each document has:

- `direction`: actions, events or both.
- `api_types`: the format of each source, plus `mcp` when actions call an MCP server no source describes; for an exempt connector, its `apiType`. `api_type_actions` counts the actions that call each (monday.com: 11 MCP, 7 GraphQL).
- `total_actions`: every action the connector declares, the denominator to measure coverage against. `api_type_actions` can't stand in for it: an action that calls two kinds of API counts under both, and an action whose requests the manifest only lists as unmatched falls into a bucket just when those requests are MCP (urlscan.io declares 7 actions and buckets 3).
- `auth_methods` and `auth_summary`: its auth types.
- `emulatable`, `emulation_blocker` and `oauth_emulation`: whether the emulator can serve it, and what stops it. An auth type that sends a static credential, signs its requests with a secret the emulator doesn't check (AWS Signature V4, Azure shared keys, Duo and Cortex XDR keys), or declares the token requests it sends (`tokenRequests`), is served; others, such as `ears`, are reported as `unchecked_auth`.
- `response_source` and `realistic_responses`: where its emulator responses come from.
- `drift_checkable` and `drift_protection`: `drift_checkable` is whether it has a committed vendor spec; `drift_protection` is `full` when the weekly check fetches at least one of its sources, `captured_only` when every source is captured (never fetched, so it can't detect a vendor change) and `none` when it is exempt or not recorded.
- `availability`, `available_in_workflows` and `available_in_agent_builder`: where it is available.
- For an exempt connector, its exemption as `exemption_reason`, `exemption_category` (`permanent` or `temporary`) and, for a temporary one, `exemption_blocked_by` (the issue number).

```bash
node scripts/connector_vendor_api --coverage
```

## Portability to the declarative format

Connectors can also ship out of band as declarative specs: one templated HTTP request per action ([#310028](https://github.com/elastic/kibana/issues/310028)). `--portability` says, per action, whether that format can express it today, and if not, which change would:

```bash
node scripts/connector_vendor_api --portability
```

To port the connectors, write the specs too, one `<connector id>.yaml` each:

```bash
node scripts/connector_vendor_api --portability --write-specs <folder> [--connector <id>]
```

A spec holds the actions the report calls `portable`, and has been parsed and built into a connector by Kibana's own code. A connector gets none when it has no usable test request, which a spec needs; the command names those. It also names the portable actions a spec lacks, as their request wasn't recorded, with the code that says why: a handler that checks something first, such as a granted OAuth scope (`auth_check_message`), or one that speaks JSON-RPC (`json_rpc_not_recorded`).

The report has one JSON document per action as NDJSON (default `target/connector_vendor_api/portability.ndjson`, or `--report`; `--json` writes one JSON array to `portability.json` instead), without network access. It takes about a minute for every connector. Each document has:

- `connector_id` and `action`.
- `state`: `portable` when the format can express the action today, `not_portable` when it can't. Whether the action is already ported is not known here, as the declarative specs live elsewhere.
- `code` and `reason`: why an action isn't portable, or what a portable one still lacks (`no_test_request`, `auth_check_message`, `json_rpc_not_recorded`); `null` when nothing. `reason` is the text of the handler's own refusal. The codes, with their descriptions, are `PORTABILITY_CODES` in `src/portability/portability_codes.ts`.
- `blocker`: for a `not_portable` action, the sub-issue of #310028 whose change would unlock it, or `never` when no planned change makes it declarative. Some change the format (`FORMAT_ISSUES`), others the actions framework or the connector (`FRAMEWORK_ISSUES`). `chained_requests` has [#313369](https://github.com/elastic/kibana/issues/313369), which decides per action whether it can become one call or is for Workflows. `null` for a portable action and an `unclassified` one.
- For `handler_default` and `config_default`, the only thing in the way is the handler's own fallback for an input, which `reason` names. A fixed one (`input.limit ?? 50`) is unlocked by porting it as the `default` of `$ifSet` ([#313368](https://github.com/elastic/kibana/issues/313368)); one from config (`input.location ?? config.location`) is a `config_default`, which conditional values unlock ([#313077](https://github.com/elastic/kibana/issues/313077)).
- `loosened`: the input checks the declarative form can't keep, such as patterns and item counts ([#313080](https://github.com/elastic/kibana/issues/313080)), each with its input path. Kibana would accept the action, but let through inputs the handler's schema refuses. `null` for an action without a declarative form.
- `reshaped`: whether the declarative form returns other data than the handler, which picked, renamed or added fields. `null` for an action without a declarative form.
- `emulator_operations`: for an action that is portable, or that only a `handler_default` or what its handler does with the placeholder response keeps from being so, the most distinct vendor operations it called in one run against the connector's vendor spec; `null` for the others. An action that called two or more in one run made chained requests, so it is `not_portable` with the code `chained_requests` instead, with that said in `reason`. The placeholder response is empty, so a handler that looks something up first stops there when it finds nothing. This needs a recorded vendor spec.
- `vendor_spec`: what the package knows of the vendor's spec for the action. `tracked` (the connector is recorded and the action calls an operation a source describes), `untracked` (recorded, but the action calls nothing a source lists), `exempt` (the connector can't have a vendor spec), `temporarily_exempt` (an issue blocks it) or `not_recorded`.
- `exemption_api_type`, `exemption_reason` and `exemption_blocked_by`: the connector's entry in `vendor_api_exemptions.json`, for an exempt one.

How an action is ported: its handler runs with a fake HTTP client and placeholder inputs, unique tokens for strings and numbers, `true` then `false` for booleans, and each value of an enum in turn. The one request it makes becomes the declarative request, with each token replaced by its `{{ input.x }}` template. A second run with only the required inputs finds the optional ones, and has to send what the templates give for those inputs: a default in the input's schema is fine, but a handler's own fallback (`input.limit ?? 50`) is a `handler_default` or `config_default`, and any other difference a conditional value. An enum is only templated where the request holds its value; a request that differs in another way is a conditional value, or a `request_variant` in the URL. An input the request doesn't hold is changed in one more run: if the request changes with it, the handler converts it (`template_filter`). If not, an optional one is left out of the declarative input and listed in `loosened`, and a required one keeps the action from being portable. The response is a placeholder that records which fields the handler reads. An action is left out, with its reason, when it makes no request or more than one, applies its own auth or another than most of the connector's actions, changes an input before sending it, sends a value only for some inputs or one made from the current time (other than in its `User-Agent`), or puts a template where the format doesn't allow one. What a handler throws is classified by `classifyReason`; reasons it doesn't know get the `unclassified` code, as does a port that failed, and count as not portable.

Kibana's own `parseDeclarativeConnectorSpec` and `materializeDeclarativeConnectorSpec` validate each ported connector, so an action that comes out `portable` is one Kibana would accept. A connector without a usable test request is validated with a placeholder one. The vendor's spec is not part of that check: the contract test already holds each recorded connector to it.

## States

Every state a connector, a vendor spec source or a drift run can be in. [How a run decides](#how-a-run-decides) shows when each one is reached.

**Connector**

| State | Definition |
|---|---|
| Recorded | Has a `vendor_api/manifest.json`. Its actions run against the snapshots in CI, and the drift check covers it. |
| Exempt | Listed in `vendor_api_exemptions.json` with a reason, as it can't have a vendor spec. Not checked; it can't also have a manifest. |
| Not recorded yet | Neither a manifest nor an exemption. Not checked; a new connector in this state fails the contract test ([#295688](https://github.com/elastic/kibana/issues/295688) backfills existing ones). |

**Source setup** (`manifest.json`)

| Setting | Definition |
|---|---|
| Follows the vendor (default) | The URL always serves the vendor's newest spec, such as a file on `main` or a "latest" URL. |
| `"pinned": true` | The URL names a fixed version, commit or dated file, as the vendor publishes no URL for the newest one. Fetched like any other source. Needs a `note`. |
| `"captured": true` | The vendor only serves the spec with credentials, so it was captured once and is never fetched; refresh it by capturing it again. Needs a `note`; can't be pinned or have `latest`. |
| `latest` | A page and a pattern that find the vendor's highest version, to check the connector against one above the version in the URL. `next` gives the newer version's URL where it isn't the source's with the version replaced. Works with following and pinned sources. |
| `latest.sentByConnector: true` | The connector sends the version itself, such as Azure's `api-version` or `x-ms-version`, GitHub's `X-GitHub-Api-Version`, or a version in its base URL. A newer version it passes against gets an issue rather than being moved, as moving changes what the connector calls. |

**Source status** (`sources` in the drift report)

| Status or field | Definition |
|---|---|
| `unchanged` | The latest spec loaded, and the regenerated snapshot is the committed one. |
| `changed` | The latest spec loaded, and the regenerated snapshot differs: `changes` lists each change as `breaking`, `deprecation` or `non-breaking`, or is missing when no `oasdiff` was available. |
| `unreachable` | The latest spec couldn't be fetched or loaded; `error` says why. |
| `captured` | A captured source, not fetched. |
| `not-compared` | The latest spec loaded, but another source of the connector didn't, and the actions are only recorded against all of them at once. |
| `newerVersion` | With `latest`: the vendor names a higher version than the URL's (`current`, `latest`). |
| `newerVersionError` | With `latest`: the page didn't load or names no version, so whether a newer one exists is unknown. |
| `pinned: true` | The source is pinned in the manifest, so `unchanged` can't show a vendor change. |

**Newer version check** (`newer`, when a source has `newerVersion` and every latest spec loaded)

| Field | Definition |
|---|---|
| `sources` | Per source with a newer version: `current`, `latest`, the newer version's `url`, and `sentByConnector`. |
| `validates` | The connector passes against the newer versions by the rules of a refresh: the drift against them has no `issue` outcome, apart from calls to removed endpoints. |
| `sentByConnector` | One of the sources has `latest.sentByConnector`, so the check doesn't move them. |
| `drift` | The drift against the newer versions, as if the sources had moved, compared with the artifacts regenerated from the latest specs, with its own verdict and outcome. |
| `error` | Why the newer versions weren't checked: one didn't load, the check failed, or the latest specs need an issue already. Then there is no `drift`. |

**Verdict** (`verdict`)

| Verdict | Definition |
|---|---|
| `healthy` | The actions pass against the committed snapshots and the latest specs. |
| `vendor-drift` | They pass against the snapshots, but not against the latest specs. |
| `kibana-regression` | They fail against the snapshots already, without any vendor change. |
| `unknown` | A source was unreachable, so the actions weren't run against the latest specs. |

Passing includes the [response handling checks](#response-handling-checks). Against the latest specs, only a problem the snapshots don't have counts, such as a vendor documenting a new error status that a handler returns a result for. Each problem is listed under its action as well.

**Outcome** (`outcome`)

| Outcome | Definition |
|---|---|
| `none` | Nothing to refresh or report. |
| `refresh` | Everything passes, and a source changed or the actions call other operations, with no change that needs review. The refresh PR updates the artifacts. |
| `issue` | The verdict isn't `healthy`, an overlay action no longer applies, a response field an action reads changed, a source is unreachable or unclassified, a change needs review, or an action calls an endpoint the manifest marks `removed`. Not refreshed, unless calls to removed endpoints are the only reason. |

A newer version doesn't change the outcome, which is about the latest specs. One the connector passes against and doesn't send itself is moved to in the refresh PR; any other gets an issue of its own, and a `refresh` connector is still refreshed. An `issue` connector's issue names the newer version too. A new `info.version` alone changes nothing, since some vendors bump it on every deploy. A connector the check can't run on at all is reported with an `error` instead of these fields.

**Surfacing action** (`actions` in the drift summary)

| Action | Definition |
|---|---|
| `created` | It needs an issue and has none: one is opened. |
| `reopened` | It needs an issue, and its latest one is closed: that one is reopened with the new findings, with a comment. |
| `updated` | It needs an issue, and its open one has other findings or another title: the issue is updated, with a comment. |
| `unchanged` | It needs an issue, and its open one has the same findings: no comment; the body is updated only when the last-checked date changed. |
| `closed` | Its open issue is no longer needed, or the connector no longer has a manifest: the issue is closed, with a comment. |
| `inconclusive` | Its open issue isn't needed on this run's findings, but it reported a newer version of a source whose page couldn't be read this run: the issue stays open. |
| `refresh`, `none` | It needs no issue and has no open one: its outcome, or `refresh` when it moves to a newer version. |
| `failed` | The check couldn't run on it, or a GitHub write failed. `--surface` fails after handling every connector. |

The summary's `refresh` list has every connector whose outcome is `refresh`, including those that also get an issue for a newer version, those whose only issue is calling an endpoint the vendor removed, and those that move to a newer version, whose sources and URLs `adopt` lists.

## Running a connector in Kibana against its contract emulator

`node scripts/connector_emulate` serves connectors' contract emulators through an [emulator proxy](./src/emulator/README.md), so a running Kibana can execute them without vendor credentials or network access:

```bash
# Answers from the committed snapshots, with the overlay applied
node scripts/connector_emulate --connector firecrawl
# Answers from each source's current vendor spec instead
node scripts/connector_emulate --connector firecrawl --spec latest --port 5691
```

Each connector is served from its `vendor_api` folder: the committed snapshots (or, with `--spec latest`, each source's current spec), its overlay, the manifest's pagination and its committed `recordings/`. The per-action `responses` in `fixtures.json` are not served, because a proxied request doesn't say which action sent it. To serve specific responses for one run, such as an empty inbox or a rate limit, pass them with `--fixtures` and `--recordings`:

```bash
# fixtures.json-style responses: [{ "method": "POST", "path": "/scrape", "status": 200, "body": { ... } }]
node scripts/connector_emulate --connector firecrawl --fixtures scenarios/empty_results.json
# Recordings ({ "exchanges": [{ operation, request, response }] }): one file, or a folder of them
node scripts/connector_emulate --connector firecrawl --recordings scenarios/recorded/
```

A `--fixtures` file names each operation by the spec's path template, relative to its server URL. A fixture can take a `when`, to answer only some requests, and `responses` in place of `status`, `headers` and `body`, to answer an action that polls in turn. Fixtures are served as written, so a paginated operation needs one per page:

```json
[
  { "method": "GET", "path": "/items", "status": 200, "body": { "items": [{ "id": "1" }], "next": "two" } },
  { "method": "GET", "path": "/items", "when": { "query": { "cursor": "two" } }, "status": 200, "body": { "items": [] } },
  {
    "method": "GET",
    "path": "/crawl/{id}",
    "responses": [
      { "status": 200, "body": { "status": "scraping" } },
      { "status": 200, "body": { "status": "completed", "data": [] } }
    ]
  }
]
```

The emulator's [README](./src/emulator/README.md) describes which fixture a request gets and how sequences advance. Fixtures are served first, then conforming recordings (those given for the run ahead of those committed in `vendor_api/recordings/`), then the spec's examples and samples. Fixtures and recordings the spec rejects are listed on startup.

On startup it prints:

- the Kibana settings to use: `xpack.actions.proxyUrl` pointing at the proxy, and `xpack.actions.customHostSettings` entries that trust its CA for the vendor hosts in the specs. Vendor hosts that come from connector config, such as a tenant's subdomain, need `NODE_EXTRA_CA_CERTS=data/connector_emulate/ca.crt` instead, which trusts the CA for every host;
- for connectors that sign in through the browser (OAuth authorization code), what that also needs: `server.publicBaseUrl`, which Kibana builds the OAuth redirect URI from and without which it refuses to start the flow, and a browser that sends its requests through the proxy, such as a throwaway Chrome profile started with `--proxy-server=http://127.0.0.1:<port> --ignore-certificate-errors --user-data-dir=<empty directory>`, so the vendor's authorize page is the emulator's. Browsers don't proxy `localhost`, so Kibana stays reachable;
- the emulator's control endpoints, through which tests read and reset the calls;
- the MCP server for agents, at `/_emulator/mcp`.

The CA is kept in `--ca-dir` (default `data/connector_emulate`), created on first use, so Kibana keeps trusting it when the emulator restarts. Every request is logged with its status, where its response came from (`[fixture]` or `[recording]`), and the violations of failed ones.

### Several connectors in one Kibana

One emulator can serve several connectors, so one Kibana runs all their tests:

```bash
node scripts/connector_emulate --connector outlook,one_drive
# Every connector with a vendor_api/manifest.json
node scripts/connector_emulate --all
# Run fixtures and recordings name their connector
node scripts/connector_emulate --connector outlook,one_drive --fixtures outlook=scenarios/empty_inbox.json
```

Each connector is answered from its own `vendor_api` folder and run fixtures. Give each one the credential `emulate-<id>`, such as `emulate-one_drive`, as its API key, token, Basic auth user or password, or OAuth client ID, so its requests reach it; the vendor hosts that several connectors call are listed on startup.

The emulator also answers the OAuth URLs of each connector's auth types, as each auth type declares them in `tokenRequests` (read by `connectorOAuthEndpoints`): the token and authorization URLs in their `defaults`, such as GitHub's or Slack's, Google's token URL for service accounts, and Microsoft Entra's for AKS. An auth type that requests a token from a token URL must declare `tokenRequests`, which `src/shared/common/connector_oauth_endpoints.test.ts` checks by configuring every auth type. For a token or authorization URL the user enters, such as Outlook's `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` or a Salesforce instance's, any URL works: a request no operation matches is answered as a token request when it posts a `grant_type`, or as an authorization request when it has `response_type`, `client_id` and `redirect_uri`. That includes a token URL the vendor's spec declares only for other grants, such as Okta's, which takes the auth type's grant too. With the client ID `emulate-<id>`, the request and the tokens it gets reach the connector. `connector_oauth_endpoints.test.ts` sends each OAuth connector's token requests as Kibana would, to an entered URL and to each token URL its specs declare, and fails when one isn't answered. The emulator's [README](./src/emulator/README.md) describes the routing, `?connector=<id>` on the control endpoints, and running tests in parallel.

Start Kibana with `NODE_EXTRA_CA_CERTS` rather than the printed `customHostSettings`, which list every vendor host. Kibana has one `xpack.actions.proxyUrl`, so comparing the committed snapshots with the latest specs takes one emulator and one Kibana per `--spec`.

### Specs without a connector

`--source` serves any spec the emulator can serve without a connector, such as the API of a connector that isn't written yet. It takes the specs, by URL or file, and the `--format`, `--pages`, `--endpoint` and `--tool` flags that describe them, the way `node scripts/connector_vendor_api --inspect` does, so Swagger, Google Discovery, AWS Smithy, Markdown and HTML references are converted as recording converts them:

```bash
node scripts/connector_emulate --source v1=https://example.com/openapi.json --source v2=./specs/v2.yaml
node scripts/connector_emulate --source ec2=./aws/ec2.smithy.json
node scripts/connector_emulate --source api=./schema.graphql --format api=graphql --endpoint api=https://api.example.com/graphql
```

The specs are served as given, with no overlay, `fixtures.json` or committed recordings; `--fixtures` and `--recordings` work as for one connector.
