# Vendor API tooling

How `@kbn/connector-specs` records the vendor API each connector depends on, runs actions against it offline, and watches it for vendor changes. Paths are relative to the package root, and commands run from the repository root.

## Contract Tests

`createContractContext` (in `src/test/vendor_api`) runs actions offline against the vendor's OpenAPI spec, using [`@kbn/connector-emulate`](../../../../kbn-connector-emulate/README.md). The handler gets a real axios client, authenticated by the connector's own auth type, whose requests are validated and answered by the mock:

```typescript
import { createContractContext } from '../../test/vendor_api/create_contract_context';

const { runAction, mock } = await createContractContext({
  connector: FirecrawlConnector,
  specs: [firecrawlOpenApiSpec],
});

await runAction('scrape', { url: 'https://example.com' });
expect(mock.calls.flatMap(({ requestViolations }) => requestViolations)).toEqual([]);
```

Inputs are parsed with the action's schema first. Auth secrets the test leaves out get the auth type's defaults, or placeholders its schema accepts; `serviceAccountJson` gets a service account key with a throwaway RSA key, so GCP auth types can sign their JWTs. OAuth auth types get a fixed access token.

`AuthContext` and `ActionContext` have an optional `fetchTestOnly`, set only by contract contexts (never in Kibana, where the global `fetch` is used). It exists so auth helpers that exchange tokens themselves, such as GCP's, can reach the mock, which answers token URLs. Do not use it for vendor calls: those must go through `client`, which applies Kibana's proxy and SSL settings. While a contract context configures its auth type or runs an action, the global `fetch` throws, so a request that bypasses the mock fails instead of reaching the network.

## Vendor API artifacts

Each connector can have a `vendor_api/` folder next to its spec, recording the vendor API it depends on ([#295685](https://github.com/elastic/kibana/issues/295685)). `recordActions` (in `src/test/vendor_api`) produces most of it: it runs every action against the contract mock, with inputs generated from the action's schema, and records the vendor operations each one calls. The inputs are:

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

Vendors that publish their API reference as Markdown pages with an [`llms.txt`](https://llmstxt.org) index, instead of a spec, are recorded from those pages. `--format` names the template the pages follow (`databricks-markdown` or `brave-markdown`, see the `@kbn/connector-emulate` README), and the source's URL is the index. `--pages` limits the pages fetched to URL prefixes, absolute or relative to the index, such as the folders of the API groups the connector calls; without it, every page the index links to on its own origin is fetched. Both are kept in `manifest.json`, so `--refresh` needs neither:

```sh
node scripts/connector_vendor_api --connector brave-search --source search=https://api-dashboard.search.brave.com/llms.txt --format search=brave-markdown --pages search=api-reference/web/search/
node scripts/connector_vendor_api --connector databricks --source docs=https://docs.databricks.com/api/llms.txt --format docs=databricks-markdown --pages docs=jobs/v2/ --pages docs=clusters/v2/ --pages docs=warehouses/v1/ --pages docs=alerts/v1/
```

The pages are converted to OpenAPI with `convertMarkdownReference`, and recorded, projected and snapshotted like any other source. A prefix that selects no page fails the run, as the vendor may have moved the group. `--inspect` takes `--format` and `--pages` too, and adds them to the manifest with the source.

The folder holds:

- `manifest.json`: the sources and the operations each action calls.
- `snapshots/<source>.openapi.json`: each vendor spec, converted to OpenAPI 3 if needed (from Swagger 2.0, from a Google API Discovery document such as `https://gmail.googleapis.com/$discovery/rest?version=v1`, or from an AWS Smithy model, such as the files in [`aws/api-models-aws`](https://github.com/aws/api-models-aws), read from `main` so that drift sees a change; `awsJson1_0` and `awsJson1_1` services, such as CloudWatch, become an operation per `POST /<Operation>`, marked `x-amz-json` so the mock serves them by `X-Amz-Target`) and cut down to the recorded operations (under `paths`, or AutoRest's `x-ms-paths` for specs such as Azure Blob Storage's) and what they reference. Descriptions, examples and `x-` extensions other than `x-speakeasy-pagination`, `x-ms-pageable` and `x-ms-skip-url-encoding` (which marks a path parameter that spans segments, such as Azure's `{scope}`), and the routing that converted Smithy models carry (`x-path-parameter` for S3's virtual-hosted buckets, `x-optional-fixed-query` for its `x-id`) are dropped so that wording changes don't produce diffs. Snapshots are the vendor's spec as published: the overlay is not applied to them, but they keep the components its updates reference.
- `snapshots/<source>.graphql` and `snapshots/<source>.mcp.json`: for GraphQL and MCP sources, the root fields or tools the actions call and what they reach, without documentation. See [GraphQL and MCP sources](#graphql-and-mcp-sources).
- `overlay.yaml` (optional): an [OpenAPI Overlay](https://spec.openapis.org/overlay/latest.html) correcting the vendor specs, applied whenever they are loaded, including while recording. An action that matches nothing in specs fetched from the vendor (`--refresh`, `--drift`) is reported, as the vendor may have fixed the spec. Offline runs (`--check`) don't report it: a snapshot only has the operations the connector calls, so the action may still be needed.
- `fixtures.json` (optional): see below.

Actions run with a connector config sampled from the connector's `schema`, required properties only, so optional settings such as custom base URLs keep their defaults. They run under each auth type in `auth.types`, with placeholder secrets, and the manifest lists the operations reached under any of them, so an action that only some auth types allow (such as Gmail's write actions, which Elastic-managed OAuth refuses) is still recorded.

Connectors that can't have a vendor spec, such as ones that talk to a database driver instead of an HTTP API, are listed in `src/test/vendor_api/vendor_api_exemptions.json`, by `metadata.id` with a reason. Existing connectors without a `vendor_api` folder are simply not recorded yet; [#295688](https://github.com/elastic/kibana/issues/295688) backfills them.

Recording checks each action's `scope`. A `read` action may only send `GET`, `HEAD` or `OPTIONS`, or call the operations its fixture lists in `queries`, so other tools (such as live verification) can rely on `scope: 'read'` meaning the action changes no vendor state.

Recording also checks OAuth scopes. Auth types that get a token through `getToken` (such as `oauth_authorization_code` and `oauth_client_credentials`) receive one carrying the `scope` they request, usually the auth type's `defaults`, and the mock runs with `checkScopes: 'report'`: a request whose operation needs a scope the token lacks is still answered, so the recording doesn't change, but it is reported with the granted scopes and those that would do. The scopes a spec lists for an operation are read as alternatives, as vendors mean them. Scopes the contract context samples aren't checked: an auth type without a default `scope` requests its own fallback, as it would in Kibana. Where the vendor's spec is wrong about scopes, correct it in `overlay.yaml`.

The script fails when:

- a request breaks the spec;
- a `read` action sends any other request;
- an operation an action calls needs OAuth scopes its auth type doesn't request;
- a `queries` entry is never needed;
- a response override breaks the spec;
- a request matches no operation and isn't listed in `unmatched`;
- an operation looks like it returns a collection, but has no `pagination` and none could be proposed;
- an action throws before sending a request under every auth type, so nothing it calls would be recorded.

Other handler errors, auth types that can't be used against the contract mock, and proposed `pagination` descriptors are reported as warnings. An action's errors under an auth type it refuses are left out when another auth type works.

### Contract test

`src/test/vendor_api/connector_spec_vendor_api_contract.test.ts` runs in the package's Jest config, offline. It fails when:

- a connector has both a `vendor_api/manifest.json` and an exemption, or an exemption names no connector;
- coverage shrinks since the merge base (`GITHUB_PR_MERGE_BASE` in CI, otherwise the merge base with `upstream/main` or `origin/main`): a connector that had a `vendor_api/manifest.json` there no longer has one, or a new connector has neither a `vendor_api/manifest.json` nor an exemption. Without a merge base, this check is skipped;
- re-recording a connector against its committed snapshots finds a problem from the list above, or would change `manifest.json` or a snapshot. This catches actions added or changed without rerunning the script.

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

- `sources`: one entry per vendor spec. `format` is what the vendor publishes (`openapi`, `swagger`, `discovery` or `smithy`, or the template of a Markdown reference, whose `url` is its `llms.txt` index and `pages` the URL prefixes fetched). `apiVersion` is the spec's `info.version`; Markdown references have none. `fetchedAt` only changes when the snapshot changes. An optional `note`, written by hand and kept on updates, explains an unusual source, such as a vendor test fixture.
- `operations`: per action, the operations its runs matched, by source, lowercase method and path template, sorted.
- `pagination`: how an operation pages, as the contract mock takes it (see the `@kbn/connector-emulate` README), or `"none"` for one that returns everything at once. Operations look like they return a collection when they take a cursor, offset or page parameter, a page size next to an array in the response, or return a bare array. For those without one, the script proposes a descriptor from `x-speakeasy-pagination`, `x-ms-pageable` or parameter and field names, and warns so it gets reviewed; when it can't, it fails until one is declared. Declared descriptors are kept on every run.
- `unmatched`: per action, requests that match no operation in any source, with the reason that's expected. A `{name}` path segment matches any value, as the generated inputs vary. A request that matches nothing and isn't listed fails the script.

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
- `responses`: served by the mock for the action's runs instead of sampled responses, so handlers that branch on a response take the intended path. A `source` restricts an override to one spec, and a `when` (`path`, `query` and `headers` by value, and the `body` fields it lists) to the requests with those values. Overrides that break the spec, or name an operation it lacks, are reported.

`vendorApiFixturesSchema` is the schema.

### GraphQL and MCP sources

Connectors that call a GraphQL API or an MCP server have no paths to record, so their operations go by name: `{ "source": "main", "name": "query boards" }` for a GraphQL root field, and `tools/call search` for an MCP tool. A connector can mix them with OpenAPI sources. Name the format, and the URLs the connector calls, as the spec's URL doesn't tell:

```bash
node scripts/connector_vendor_api --connector monday_com \
  --source main=https://example.com/schema.graphql --format main=graphql \
  --endpoint main=https://api.monday.com/v2
```

- A `graphql` source's URL serves SDL or an introspection result, and an `mcp` source's serves a `tools/list` result, wrapped in JSON-RPC or not. The URL is only read with `GET`, so a server that needs an introspection request or an MCP session, or credentials, is captured once and served from a file.
- Where an MCP server's own `tools/list` needs a session or credentials but its vendor publishes a document per tool, `--tool name=url` pins those instead, as URLs absolute or relative to the source's URL. GitHub's server is an example: its repository publishes a definition per tool. This excerpt lists two of them, and a real source lists every tool the connector's actions call, as recording runs them all:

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
- Follow the vendor where you can: a moving branch such as `main`, or a URL that always serves the latest file. A URL pinned to a commit always returns the same document, so `--drift` could never see a vendor change in it. Where the vendor only publishes a file per release or a dated file, with no URL for the latest (UniFi's `/network/v10.4.57/openapi.json`, Google's `GTI_API_v3_openapi_spec_10022025.json`), mark the source `"pinned": true` in `manifest.json` and give it a `note` saying why it can't follow the vendor. It is fetched like any other, so a vendor that removes the file still raises an issue and a change is still reported. Drift reports its status as for any source and adds `pinned: true`, as `unchanged` can't show a vendor change at a fixed URL; a drift issue shows it as `pinned URL`. Refreshing it means moving its URL with `--source`, which keeps `pinned` and `latest`; remove them by hand once a source follows the vendor. A source whose URL names a version can say where the vendor announces newer ones, with `"latest": { "url": ..., "pattern": ... }`: a page or API response, and a pattern with one capture group that finds a version in it and in the source's URL (`/network/(v\d+(?:\.\d+)+)` for UniFi, whose `/network/` page links the latest release). `--drift` fetches the page and, when the highest version it names is above the URL's, checks the connector against that version too, as if the source had moved: the same comparison as against the latest specs, by the same rules. The newer version's URL is the source's with the version replaced, or `latest.next`, with `{version}` in it, where the vendor moved the file. The newer versions are compared with the latest specs, so the issue shows what moving changes on top of the refresh, and stays the same while neither version changes. They aren't checked when the latest specs need an issue already. If the connector passes, the refresh PR moves the source to the newer version. If it doesn't, or the connector sends the version itself, `--surface` opens an issue instead: what fails against the newer version, or that every action passes and the source and the version the connector sends need moving together. Mark the latter with `"sentByConnector": true` in `latest`, as Azure's `api-version` and `x-ms-version`, GitHub's `X-GitHub-Api-Version` and a version in the connector's base URL are: the check never moves them, as that changes what the connector calls. Neither holds back the refresh PR, which keeps refreshing the snapshot of the version the URL names. A page that names no version only logs a warning. `--source <name>=<url>` moves a source by hand, refreshes its snapshot and shows what changed. A path that carries an API version, such as Azure's `stable/2021-04-10/`, has the same limit on `main`: a new version is a new file. For Azure, point `latest` at the GitHub contents API listing of the `stable` folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/contents/<folder>/stable`, pattern `stable/(\d{4}-\d{2}-\d{2})`), but only where every version folder holds the file the source reads: a folder shared by several specs, such as Monitor's `Insights/stable`, lists versions that lack it, and would report one that isn't there. For those, point `latest` at the recursive Git tree of the folder (`https://api.github.com/repos/Azure/azure-rest-api-specs/git/trees/main:<folder>?recursive=1`) and name the file in the pattern (`stable/(\d{4}-\d{2}-\d{2})/actionGroups_API\.json`), so only versions that hold it count. Where the vendor renamed the file in newer versions, as Azure App Service did (`WebApps.json`, then `openapi.json`), list the folder anyway and point `latest.next` at the new name (`.../stable/{version}/openapi.json`), as a pattern on the old name would never see the move.
- `--inspect` skips GraphQL and MCP sources, as it reads OpenAPI operations, and captured sources, as the vendor wouldn't serve them to a plain fetch.
- A `read` action may call GraphQL queries and MCP tools annotated `readOnlyHint`. Anything else needs a `{ "name": "..." }` entry in the action's `queries` in `fixtures.json`, which says it changes no vendor state.
- `--drift` classifies changes to the operations the connector calls, as `oasdiff` does for OpenAPI. A response that widens is breaking, as a connector reading it may not handle the new value: for GraphQL a new value of an enum a response can hold, or a new union member (`findSchemaChanges`), and for MCP a new output enum value. New optional input is non-breaking, as is a new value of an enum only requests send. An MCP tool losing its `readOnlyHint` is breaking, as read actions may only call read-only tools. Any other change to an MCP schema, such as a tighter bound, is treated as breaking.

### Drift detection

`--drift` compares a connector's committed artifacts with the vendor's latest specs, without writing them:

```bash
# One connector, or every connector with a manifest when --connector is left out
node scripts/connector_vendor_api --drift --connector firecrawl --report target/drift.json
```

For each connector it:

- fetches every source in `manifest.json` (a source that doesn't load is reported as unreachable);
- records the actions against the committed snapshots and against the latest specs, with the overlay applied, as a refresh would, but in a temporary copy of the folder;
- compares each regenerated snapshot with the committed one and classifies the changes with [`oasdiff`](https://github.com/oasdiff/oasdiff) `changelog`. The binary is `OASDIFF_BIN`, else `oasdiff` on the `PATH`, as for `@kbn/api-contracts`; Kibana's CI agents have it. A response that widens (a new enum value, a longer string) is breaking, since a connector reading the field may not handle it; deprecations are their own kind;
- reports overlay actions that no longer match the latest specs;
- for a source whose vendor names a newer version (`latest`), records the actions against that version too, in another copy, and reports in `newer` whether the connector passes against it.

Each connector in the JSON report gets a `verdict` and an `outcome`, and each of its sources a `status`; [States](#states) defines them. A connector the check can't run on at all is reported with an `error` instead.

`--surface` turns a report into GitHub issues, with `gh` and its `GITHUB_TOKEN`:

```bash
node scripts/connector_vendor_api --surface --report target/drift.json --github-repo elastic/kibana --dry-run
```

Each connector whose outcome is `issue`, or whose vendor names a newer version that it fails against or sends itself, gets one issue labelled `connector-validation`, found again on later runs by a marker in its body. The issue reports the two-mock result, the classified changes, the problems and the stale overlay actions, and mentions the CODEOWNERS of the connector's folder. A later run updates it when the findings change, reopens it when the connector drifts again, and closes it once the connector no longer needs an issue or no longer has vendor API artifacts. The issue points to the `/update-connector` skill, which fixes the connector. The summary (`--summary`, default `target/connector_vendor_api/drift_summary.json`) lists the connectors to refresh, under `adopt` the sources the refresh moves to a newer version, and the body of the refresh PR. `--dry-run` reads the issues but only logs what it would write.

The `kibana / connector vendor API drift` Buildkite pipeline (`.buildkite/pipelines/connector_vendor_api_drift.yml`) runs both weekly, creates the `connector-validation` label if it's missing, and refreshes the artifacts of the `refresh` connectors in a single bot PR, moving the `adopt` sources with `--source`, which it closes once there is nothing left to refresh. Start a build by hand to check now; set `CONNECTOR_VENDOR_API_CONNECTOR` on the build to check one connector, which leaves the refresh PR alone. `CONNECTOR_VENDOR_API_GITHUB_REPO` in its resource definition switches it from a dry run (empty) to a sandbox repository or to `elastic/kibana`.

#### How a run decides

These diagrams follow the code: the Buildkite step (`.buildkite/scripts/steps/connector_vendor_api_drift.sh`), then `detectDrift` (`drift/detect_drift.ts`) and `surfaceDrift` (`drift/surface_drift.ts`) for each connector.

**The weekly run**

```mermaid
flowchart TD
    start(["Weekly build, or one started by hand"]) --> mode{"CONNECTOR_VENDOR_API_GITHUB_REPO"}
    mode -- "empty" --> dry["Dry run against elastic/kibana:<br/>issues read, writes only logged, no PR"]
    mode -- "another repository" --> sandbox["Sandbox: issues written there, no PR"]
    mode -- "elastic/kibana" --> live["Live: issues and the refresh PR"]
    dry --> oas
    sandbox --> oas
    live --> oas{"oasdiff available?<br/>1.37.0 is installed unless OASDIFF_BIN is set"}
    oas -- "no" --> failOas(["Step fails"])
    oas -- "yes" --> detect["--drift: detect every connector with a vendor_api/manifest.json,<br/>or only CONNECTOR_VENDOR_API_CONNECTOR<br/>(see Detecting one connector)"]
    detect -- "fails" --> failDetect(["Step fails"])
    detect --> report[("drift.json")]
    report --> label["Unless a dry run: create the connector-validation label if it's missing"]
    label --> surface["--surface: handle each report entry<br/>(see Surfacing one connector)"]
    surface -- "fails before writing the summary" --> failSurface(["Step fails"])
    surface --> summary[("drift_summary.json:<br/>each connector's action, the connectors to refresh,<br/>the sources they move to a newer version (adopt),<br/>the refresh PR body")]
    summary --> anyRefresh{"Connectors to refresh?"}
    anyRefresh -- "yes" --> refreshEach["--refresh each one, with --source for the sources it adopts;<br/>a move that fails falls back to a plain refresh; a refresh that fails is undone,<br/>left out of the PR, and fails the step"]
    refreshEach --> staged{"Did the refreshes change any artifact?"}
    staged -- "no" --> stale
    staged -- "yes" --> scope{"Mode and scope"}
    scope -- "dry run or sandbox" --> logOnly["Log what the PR would change"]
    scope -- "live, one connector" --> logOnly
    scope -- "live, every connector" --> refreshPr["Rebuild connector-vendor-api-refresh from main, force-push it,<br/>and update the open refresh PR or open one"]
    anyRefresh -- "no" --> stale{"Live, every connector,<br/>nothing failed and no refresh PR this run?"}
    logOnly --> stale
    refreshPr --> stale
    stale -- "yes" --> closeStale["Close the open refresh PR, if any:<br/>its artifacts are outdated"]
    stale -- "no" --> annotate
    closeStale --> annotate["Annotate the build with each connector's action"]
    annotate --> exitCheck{"Did a connector, a GitHub write or a refresh fail?"}
    exitCheck -- "yes" --> failExit(["Step fails"])
    exitCheck -- "no" --> pass(["Step passes"])
```

**Detecting one connector**

Exempt connectors, and those not recorded yet, have no `vendor_api/manifest.json` and are not checked.

```mermaid
flowchart TD
    conn(["Connector with a vendor_api/manifest.json"]) -- "the check throws" --> errEntry(["Report entry with an error"])
    conn --> snap["Record the actions offline against the committed snapshots<br/>→ snapshot problems"]
    snap --> eachSource["Each source in manifest.json"]
    eachSource --> isCaptured{"captured?"}
    isCaptured -- "yes" --> stCaptured["status: #quot;captured#quot;<br/>not fetched"]
    isCaptured -- "no" --> loads{"Does its latest spec load?"}
    loads -- "no" --> stUnreachable["status: #quot;unreachable#quot;, with the error"]
    loads -- "yes" --> loaded["Loaded"]
    stCaptured --> latestPage
    stUnreachable --> latestPage
    loaded --> latestPage["Each source with latest: read the vendor's page"]
    latestPage --> pageResult{"What does the page name?"}
    pageResult -- "a higher version than the URL's" --> newer["newerVersion"]
    pageResult -- "the URL's version or lower" --> noNewer["nothing added"]
    pageResult -- "nothing, or it didn't load" --> newerError["newerVersionError, and a warning"]
    newer --> anyUnreachable
    noNewer --> anyUnreachable
    newerError --> anyUnreachable{"Is any source unreachable?"}
    anyUnreachable -- "yes" --> noCompare["No comparison: the loaded sources get status: #quot;not-compared#quot;,<br/>and there are no latest problems"]
    anyUnreachable -- "no" --> compare["In a temporary copy, refresh the artifacts: record the actions<br/>against the latest specs with the overlay applied<br/>→ latest problems, whether the actions call other operations,<br/>overlay actions that no longer apply<br/>(the copy stays for the newer check when a source has newerVersion)"]
    compare --> same{"Each loaded source:<br/>is the regenerated snapshot the committed one?"}
    same -- "yes" --> stUnchanged["status: #quot;unchanged#quot;"]
    same -- "no" --> stChanged["status: #quot;changed#quot;<br/>oasdiff classifies each change as breaking, deprecation or non-breaking;<br/>without oasdiff the changes are unclassified"]
    noCompare --> pinMark
    stUnchanged --> pinMark
    stChanged --> pinMark["Each source marked pinned in manifest.json: pinned: true"]
    pinMark --> snapProblems{"Snapshot problems?"}
    snapProblems -- "yes" --> vRegression["verdict: #quot;kibana-regression#quot;"]
    snapProblems -- "no" --> compared{"Compared with the latest specs?"}
    compared -- "no" --> vUnknown["verdict: #quot;unknown#quot;"]
    compared -- "yes" --> latestProblems{"Latest problems?"}
    latestProblems -- "yes" --> vDrift["verdict: #quot;vendor-drift#quot;"]
    latestProblems -- "no" --> vHealthy["verdict: #quot;healthy#quot;"]
    vRegression --> needsIssue
    vUnknown --> needsIssue
    vDrift --> needsIssue
    vHealthy --> needsIssue{"Does any of these hold?<br/>the verdict isn't #quot;healthy#quot;<br/>an overlay action no longer applies<br/>a response field an action reads changed<br/>a source is unreachable<br/>a changed source is unclassified<br/>a change needs review (see Reviewing a change)"}
    needsIssue -- "yes" --> outIssue["outcome: #quot;issue#quot;"]
    needsIssue -- "no" --> refreshNeeded{"Do the actions call other operations,<br/>or did a source change?"}
    refreshNeeded -- "yes" --> outRefresh["outcome: #quot;refresh#quot;"]
    refreshNeeded -- "no" --> outNone["outcome: #quot;none#quot;"]
    outIssue --> hasNewer
    outRefresh --> hasNewer
    outNone --> hasNewer{"Did the latest specs compare,<br/>and does a source have newerVersion?"}
    hasNewer -- "no" --> noNewerCheck(["No newer field"])
    hasNewer -- "yes" --> isIssueOutcome{"outcome: #quot;issue#quot;?"}
    isIssueOutcome -- "yes" --> newerSkipped(["newer: not checked, only the newer URLs"])
    isIssueOutcome -- "no" --> newerLoads{"Does the newer version load?<br/>at the URL with the version replaced, or at latest.next"}
    newerLoads -- "no" --> newerBroken(["newer: doesn't validate, with the error"])
    newerLoads -- "yes" --> newerCompare["In another copy, record the actions against the newer versions,<br/>as if the sources had moved, and compare with the artifacts<br/>regenerated from the latest specs"]
    newerCompare -- "the check fails" --> newerBroken
    newerCompare --> newerOutcome{"Would that outcome be #quot;issue#quot;?"}
    newerOutcome -- "yes" --> newerFails(["newer: doesn't validate, with what fails"])
    newerOutcome -- "no" --> newerPasses(["newer: validates"])
```

A newer version doesn't decide the outcome: surfacing handles it.

**Reviewing a change**

Each classified change of a changed source:

```mermaid
flowchart TD
    change(["A classified change"]) --> called{"Does an action call its operation?"}
    called -- "no" --> kindUncalled{"Kind"}
    kindUncalled -- "non-breaking" --> noReview(["No review"])
    kindUncalled -- "deprecation" --> review(["Needs review"])
    kindUncalled -- "breaking" --> runVerifies{"Verdict healthy, and a request change<br/>that running the actions verifies?"}
    runVerifies -- "yes" --> noReview
    runVerifies -- "no" --> fieldVerifies{"Verdict healthy, field use tracked for every action,<br/>and a change that comparing the fields read verifies?"}
    fieldVerifies -- "yes" --> noReview
    fieldVerifies -- "no" --> review
    called -- "yes" --> eachCaller["Each action that calls it"]
    eachCaller --> deprecatedProperty{"Does it deprecate a property, and does the action<br/>pass both runs with its field use tracked?"}
    deprecatedProperty -- "yes" --> usesIt{"Does the action send, read, copy or return the property?"}
    usesIt -- "yes" --> callerReviews["This action reviews it"]
    usesIt -- "no" --> callerSkips["Not for this action"]
    deprecatedProperty -- "no" --> kindCalled{"Kind"}
    kindCalled -- "non-breaking" --> callerSkips
    kindCalled -- "deprecation" --> callerReviews
    kindCalled -- "breaking" --> callerVerifies{"Does the action pass both runs and running it verifies the change,<br/>or pass with field use tracked and comparing the fields verifies it?"}
    callerVerifies -- "yes" --> callerSkips
    callerVerifies -- "no" --> callerReviews
    callerReviews --> anyReviews
    callerSkips --> anyReviews{"Does any calling action review it?"}
    anyReviews -- "yes" --> review
    anyReviews -- "no" --> noReview
```

**Surfacing one connector**

`--dry-run` logs each write below instead of making it.

```mermaid
flowchart TD
    entry(["Report entry"]) --> hasError{"Reported with an error?"}
    hasError -- "yes" --> aFailed(["action: #quot;failed#quot;"])
    hasError -- "no" --> findIssue["Its issue: labelled connector-validation, with the connector's marker;<br/>the open one, else the latest closed one"]
    findIssue --> adopts{"outcome isn't #quot;issue#quot;, and the connector passes against<br/>a newer version it doesn't send itself?"}
    adopts -- "yes" --> addAdopt["Listed for the refresh PR, moving those sources"]
    adopts -- "no" --> isRefresh{"outcome: #quot;refresh#quot;?"}
    isRefresh -- "yes" --> addRefresh["Listed for the refresh PR"]
    isRefresh -- "no" --> needIssue
    addAdopt --> needIssue
    addRefresh --> needIssue{"outcome: #quot;issue#quot;, or a newer version it fails against,<br/>couldn't be checked against, or sends itself?"}
    needIssue -- "no" --> isOpen{"Is its issue open?"}
    isOpen -- "no" --> aOutcome(["action: its outcome,<br/>or #quot;refresh#quot; when it moves to a newer version"])
    isOpen -- "yes" --> pageFailed{"Did the issue report a newer version of a source<br/>whose page couldn't be read this run?"}
    pageFailed -- "yes" --> aInconclusive(["action: #quot;inconclusive#quot;<br/>the issue stays open"])
    pageFailed -- "no" --> closeIssue["Comment and close it"]
    closeIssue --> aClosed(["action: #quot;closed#quot;"])
    needIssue -- "yes" --> isIssue{"outcome: #quot;issue#quot;?"}
    isIssue -- "yes" --> renderAll["Render every finding"]
    isIssue -- "no" --> renderNewer["Render the newer-version issue: what fails against it,<br/>or that the version the connector sends needs moving too"]
    renderAll --> existing
    renderNewer --> existing{"Its issue"}
    existing -- "none" --> create["Create it"]
    create --> aCreated(["action: #quot;created#quot;"])
    existing -- "closed" --> reopen["Reopen it with the new body, and comment"]
    reopen --> aReopened(["action: #quot;reopened#quot;"])
    existing -- "open, findings or title changed" --> update["Update it, and comment"]
    update --> aUpdated(["action: #quot;updated#quot;"])
    existing -- "open, same findings" --> touch["Update the body without a comment<br/>when only the last-checked date changed"]
    touch --> aUnchanged(["action: #quot;unchanged#quot;"])
    closeIssue -. "GitHub write fails" .-> aFailed
    create -. "GitHub write fails" .-> aFailed
    reopen -. "GitHub write fails" .-> aFailed
    update -. "GitHub write fails" .-> aFailed
```

After every entry, each open issue of a connector that no longer has a `vendor_api/manifest.json` is commented on and closed. `--surface` writes the summary, then fails if any connector's action is `failed`.

`--coverage` writes one JSON document per connector as NDJSON (default `target/connector_vendor_api/coverage.ndjson`, or `--report`; `--json` writes one JSON array to `coverage.json` instead), from the committed artifacts and without network access: its direction (actions, events or both), API types (the format of each source, plus `mcp` when actions call an MCP server no source describes; for an exempt connector, one type read from the exemption's free-text reason) with `api_type_actions`, how many actions call each (monday.com: 11 MCP, 7 GraphQL; an action that calls two kinds counts under both), `total_actions`, every action it declares (`api_type_actions` counts an action under each kind of API it calls, and an action whose requests the manifest only lists as unmatched falls into a bucket just when those requests are MCP, so its values both double-count and omit: urlscan.io declares 7 actions and buckets 3. It gives each type's share of the declared actions, not a unique count of the actions a vendor spec covers, so `total_actions` is the denominator to measure coverage against), auth types, whether the emulator can serve it and what stops it, where its mock responses come from, whether it has a vendor spec to check for drift, and where it is available (Workflows, Agent Builder). A coverage dashboard reads it.

```bash
node scripts/connector_vendor_api --coverage
```

### States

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
| `validates` | The connector passes against the newer versions by the rules of a refresh: the drift against them has no `issue` outcome. |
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

**Outcome** (`outcome`)

| Outcome | Definition |
|---|---|
| `none` | Nothing to refresh or report. |
| `refresh` | Everything passes, and a source changed or the actions call other operations, with no change that needs review. The refresh PR updates the artifacts. |
| `issue` | The verdict isn't `healthy`, an overlay action no longer applies, a response field an action reads changed, a source is unreachable or unclassified, or a change needs review. Not refreshed. |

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

The summary's `refresh` list has every connector whose outcome is `refresh`, including those that also get an issue for a newer version, and those that move to a newer version, whose sources and URLs `adopt` lists.

### Running a connector in Kibana against its contract mock

`node scripts/connector_emulate` serves connectors' contract mocks through an [`@kbn/connector-emulate` proxy](../../../../kbn-connector-emulate/README.md#server-mode), so a running Kibana can execute them without vendor credentials or network access:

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

[Responses](../../../../kbn-connector-emulate/README.md#responses) describes which fixture a request gets and how sequences advance. Fixtures are served first, then conforming recordings (those given for the run ahead of those committed in `vendor_api/recordings/`), then the spec's examples and samples. Fixtures and recordings the spec rejects are listed on startup.

On startup it prints:

- the Kibana settings to use: `xpack.actions.proxyUrl` pointing at the proxy, and `xpack.actions.customHostSettings` entries that trust its CA for the vendor hosts in the specs. Vendor hosts that come from connector config, such as a tenant's subdomain, need `NODE_EXTRA_CA_CERTS=data/connector_emulate/ca.crt` instead, which trusts the CA for every host;
- the [control endpoints](../../../../kbn-connector-emulate/README.md#control-endpoints), through which tests read and reset the calls;
- the MCP server for agents, at `/_mock/mcp`.

The CA is kept in `--ca-dir` (default `data/connector_emulate`), created on first use, so Kibana keeps trusting it when the emulator restarts. Every request is logged with its status, where its response came from (`[fixture]` or `[recording]`), and the violations of failed ones.

#### Several connectors in one Kibana

One emulator can serve several connectors, so one Kibana runs all their tests:

```bash
node scripts/connector_emulate --connector outlook,one_drive
# Every connector with a vendor_api/manifest.json
node scripts/connector_emulate --all
# Run fixtures and recordings name their connector
node scripts/connector_emulate --connector outlook,one_drive --fixtures outlook=scenarios/empty_inbox.json
```

Each connector is answered from its own `vendor_api` folder and run fixtures. Give each one the credential `emulate-<id>`, such as `emulate-one_drive`, as its API key, token, Basic auth user or password, or OAuth client ID, so its requests reach it; the vendor hosts that several connectors call are listed on startup. [Several connectors](../../../../kbn-connector-emulate/README.md#several-connectors) describes the routing, `?connector=<id>` on the control endpoints, and running tests in parallel.

Start Kibana with `NODE_EXTRA_CA_CERTS` rather than the printed `customHostSettings`, which list every vendor host. Kibana has one `xpack.actions.proxyUrl`, so comparing the committed snapshots with the latest specs takes one emulator and one Kibana per `--spec`.
