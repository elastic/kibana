---
name: create-connector
description: Creates a new connector spec for Kibana. Use when asked to create (or add) a new connector, integration, or data source.
allowed-tools: WebFetch, WebSearch, Read, Grep, Glob, Write, Edit, Bash, Skill
context: fork
argument-hint: "[3rd-party-service-name] [actions to build]"
---

# Create a Connector

We're going to create a new connector spec for **$0**. The connector will enable Kibana to interact with the third-party service and expose operations as tools for AI agents.

## Reference Materials

- **[reference/connector-patterns.md](reference/connector-patterns.md)** — Directory structure, file templates, and registration patterns
- **[reference/pr-validation-table.md](reference/pr-validation-table.md)** — Format for the `## Validated` action-by-action table required in every connector PR description

## Step 1: Determine the Connector Strategy

Check if $0 has an official hosted MCP server. If so, creating an MCP-native connector is preferred.

**MCP server available?** → Read [reference/mcp-connector-setup.md](reference/mcp-connector-setup.md) and follow its steps.

**No MCP server available?** → Read [reference/custom-connector-setup.md](reference/custom-connector-setup.md) and follow its steps.

Follow only the steps for the chosen path. Do not mix them.

### Choose the actions

Decide which vendor operations become actions before researching any one of them. If the invocation
lists actions after the service name (`build-connector` passes the list the user confirmed), build those.
Otherwise propose a set yourself. For a custom connector, list what the spec offers after scaffolding with
`node scripts/connector_vendor_api --inspect --connector <id> --source v1=<url> --grep <area>`; for an
MCP connector, the server's tools are the candidates (`listTools` and `callTool` reach the rest).

Choose from the questions a user is likely to ask an agent about $0, not from the breadth of the API:

- at least one discovery action (the current user, the projects, spaces or accounts it can see), so the
  IDs other actions take can be found;
- for every search or list, a way to open a result; for every write, a way to read the state back;
- one action with a `type` enum where the vendor has the same operation for several entity types;
- `write` and `destroy` operations only where a use case needs them. Leave the others out and give the
  reason. `isTool: false` is only for the two cases in "`isTool`, `scope`, and action descriptions";
- no deprecated operations (the listing marks them).

These are the "Tool Design" checks in `review-connector`, applied before the code exists. A given list
is only extended where it fails them, and each addition is reported as such.

Record the result in the PR description's `## Connector actions` section (see
[reference/pr-validation-table.md](reference/pr-validation-table.md)), and start your report with it,
so the user can change the set before the connector is tested.

### Choose the inbound events

Decide this in the same pass as the actions, before writing handlers. Add `events` when the vendor
can POST a webhook, subscription, or callback that should start a workflow, open or update a case,
or raise an alert. The user asking for bi-directional sync, response-ops style, or "the same
connector for cases and alerts" means a dual spec, not a second connector and not a classic
ActionType.

If the invocation lists event keys, build those. Otherwise propose the set: one typed event per
vendor occurrence a workflow, case, or alert will actually use (created, updated, resolved, a
comment), and leave the rest of the vendor catalog out. Say which occurrences you are not modeling.
A connector that only calls the vendor gets no `events`; say that explicitly in the report.

Declare `events` in the same PR as the actions. An inbound-only connector uses
`supportedFeatureIds: ['workflows']` (see `.inboundWebhook`).

### Find the vendor's specification

Look for the vendor's API description in this order, and stop at the first that works. Look in a
browser, not only with a page fetch: many docs sites are rendered by JavaScript, and a spec download
link, an `llms.txt` or a `.yaml` file often appears only in the page's network requests or its
"Open API" or "Download" menu. Vendors with more than one API (a configuration API and a monitoring one)
can publish a spec for each on separate pages, so look for every API the actions will call.

1. **A machine-readable spec**: OpenAPI or Swagger (YAML or JSON), a Google Discovery document, an
   AWS Smithy model, a GraphQL schema, an MCP server or an OpenRPC document. Check the docs site's
   download links and its network requests, the vendor's GitHub organization, and a Postman collection's
   source. Pass its URL to `--source`.
2. **An `llms.txt`**: try `/llms.txt` and `/llms-full.txt` on the docs host and at the API
   reference's path. It indexes the reference as Markdown pages, which the `*-markdown` formats convert
   (`brave-markdown`, `databricks-markdown`).
3. **API documentation in HTML**: a reference page, or a page per resource or operation.
4. **Check the existing HTML converters before writing anything.** The formats in the
   [`@kbn/connector-vendor-api-tooling` README](../../../../kbn-connector-vendor-api-tooling/README.md)
   ("Converting vendor references" and its list of formats) read the output of a documentation generator (Aglio,
   raml2html, Slate) as well as one vendor's layout. Run
   `--inspect --source v1=<url> --format v1=<format>` with each format that matches the page's
   generator and layout, and use one if it lists the operations the actions need. Listing the
   operations is not enough: some formats write one vendor's server and authentication into the
   result (`otx-html` always emits AlienVault's server and `X-OTX-API-KEY`). Run
   `--inspect --operation '<METHOD> <path>'` and check that the `servers` and security schemes are
   the vendor's. If they are not, the format is not reusable as it is: use one that takes the vendor's
   configuration, or offer a converter (next step).
5. **None fits: offer the user a dedicated converter** for the vendor's HTML (or Markdown) reference,
   and wait for the answer, as it is a larger piece of work. If the user agrees, build the converter in the same PR
   as the connector's recording, not in a PR of its own. Describe what the pages look
   like and what the converter would read. Follow an existing converter in
   `kbn-connector-vendor-api-tooling/src/shared/convert/` (for example `zabbix-html` or `bitdefender-html`,
   which read a page per method). Do not exempt the connector instead without
   that offer.

Only a vendor with none of these (a binary protocol, a spec behind credentials, no public reference) is
exempted; see "No usable spec?" in Step 4, and name in the reason what you looked at.

### Research the vendor API before writing schemas or handlers

For a custom (non-MCP) connector, do this before Step 2. Start from the vendor's own machine-readable
spec: find its URL, then list and describe the operations your actions will call with
`node scripts/connector_vendor_api --inspect --connector <id> --source v1=<url> [--grep <text> | --operation '<METHOD> <path>']`,
and write each action's method, parameter locations and zod bounds from that description. The first
inspection adds the source to the connector's `vendor_api/manifest.json`; leave out `--source` after it. See "Start
from the vendor's spec" in
[reference/custom-connector-setup.md](reference/custom-connector-setup.md). The connector is recorded
and checked against the same spec in Step 4, so code written from it avoids most of what recording
would report.

Then, for each action, find the vendor's real API docs and verify what the spec doesn't settle — don't
assume: update semantics (partial vs. full-replace, including
nested objects sent whole), the HTTP method and body shape of that exact route, how array query params
are encoded, whether optional modifier params (`scope`, filters, flags) on `POST`/`PATCH` actions belong
in the query string or the JSON body, the auth scope or cloud role (and the level it is granted at) each
action needs, each identifier field's allowed format, the resource variants the vendor documents, and
whether the service has regional/self-hosted domain variants. See "Research the Vendor API Before Writing
Any Code" in
[reference/custom-connector-setup.md](reference/custom-connector-setup.md) for the full checklist. Bugs
found late (during manual testing or review) that trace back to skipping this step are expensive to fix
one action at a time — verifying up front is cheaper.

**If the vendor API is GraphQL**, docs examples and general familiarity are not enough to get input type
names and field selections right — verify every hardcoded type/field name against the real schema via
introspection before writing the handler. See "Verify GraphQL Schemas via Introspection" in
[reference/custom-connector-setup.md](reference/custom-connector-setup.md).

## Step 2: Create the Connector Spec

Create the connector spec in `src/platform/packages/shared/kbn-connector-specs/src/specs/{connector_name}/`.

Follow the patterns in [reference/connector-patterns.md](reference/connector-patterns.md):

1. **`{connector_name}.ts`** — ConnectorSpec definition with metadata, auth, schema, and actions
2. **`types.ts`** — Zod input schemas and inferred TypeScript types for each action
3. **`{connector_name}.test.ts`** — Unit tests
4. **`icon/index.tsx`** — Brand icon component
5. **Helper files, when the spec file passes 500 lines** — request plumbing, response shaping and
   credential exchanges in sibling files, each with its own test file. Keep `{connector_name}.ts` under
   500 lines and never over 1000; see
   [Keep the spec file under 500 lines](reference/connector-patterns.md#keep-the-spec-file-under-500-lines)

Register in `src/platform/packages/shared/kbn-connector-specs/src/all_specs.ts` and `connector_icons_map.ts`.

### `supportedFeatureIds` on a new connector

Ship `supportedFeatureIds: ['agentBuilder', 'workflows']` and any `events` in the same PR. Some
existing specs ship `['agentBuilder']` only, with a comment about Production-NonCanary and a
follow-up PR. That rule no longer applies; do not copy it.

In the same PR, add the connector to the workflow visual builder's Scout tests. These tests rebuild
fixture workflows through the graph form and fail on any value the form cannot author.
Add one step of the connector (an action with its main input fields) to
`x-pack/platform/plugins/shared/workflows_management/test/scout/ui/fixtures/graph_rebuild/workflows/connectors.yaml`,
with `connector-id` set to a placeholder, and a matching entry (the connector's `connectorTypeId` and
secrets) in the `connectors` fixture of `graph_rebuild/fixtures.ts`. The two ids differ: the step's `type` is
the connector's workflow step type (for Slack, `slack`), while the fixture's `connectorTypeId` is its action type
id (`.slack`). Run `graph_rebuild/README.md`'s command for `connectors.spec.ts`. The directory belongs to the
workflows team.

A connector with only inbound `events` and no actions (`actions: {}`) has no step to add: skip this.

**MCP connectors**: Use [reference/mcp-connector-setup.md](reference/mcp-connector-setup.md) as the direct starting template for the spec — it has concrete, copy-ready examples with the correct `lazySchema`, `callToolJson`/`callToolContent`, and test-mock patterns already in place. Do not reverse-engineer from existing connectors.

**Type every handler explicitly.** Annotate each action's `input` parameter with its `z.infer`-derived
type from `types.ts` (`handler: async (ctx, input: SearchInput) => { ... }`). Without the annotation it
silently resolves to `any` — nothing fails to compile, but the handler gets zero type checking against
its own Zod schema. Do this for every action as you write it, not as a later cleanup pass; with a dozen
or more actions in one file it's easy to leave some untyped if you defer it.

**Wrap every Zod schema in `lazySchema()`.** Whenever a Zod schema is assigned to a variable, wrap it in
`lazySchema(() => ...)` from `@kbn/zod/v4`. This covers the input schemas in `types.ts` and also
module-level helpers, e.g. `const IpAddressSchema = lazySchema(() => z.union([z.ipv4(), z.ipv6()]));`.
Wrap the spec's `schema` and any inline action `input` the same way. `lazySchema` defers building the
schema until first use, so loading the connector registry does not build every connector's schemas at
import time.

**Keep `test.enabled: true` on a connector that calls the vendor.** The scaffold generates
`test: { enabled: true, handler: ... }` — don't drop `enabled` when you flesh out the handler body.
An inbound-only spec (`actions: {}`) keeps `enabled: false`. Test is an outbound call.

**Add inbound `events` when the vendor pushes them.** Bi-directional
connectors — cases, alerting, and workflows that start from the vendor — use this same spec:
outbound `actions` and inbound `events`. Follow [Inbound events](../../../README.md#inbound-events)
in the package README and [Inbound events](reference/connector-patterns.md#inbound-events) here.
Omit `events` when the connector never receives a webhook, subscription, or callback.

1. Add `metadata.id` to `SPECS_ALLOWED_EVENTS` in `src/specs_allowed_events.ts` in the same change.
   The contract test rejects `events` on an id that is not in the set.
2. Define the event in `@kbn/connector-topics` first, in
   `src/platform/packages/shared/kbn-connector-topics/src/events/{connector}.ts`, and export it from
   that package's `index.ts`. The export is `{ name, eventSchema }`. `name` is the public event id
   (`github.issues`, the same string `buildEventId(metadata.id, definitionKey)` produces).
   `eventSchema` is the spoke payload: `lazySchema(() => z.object(...))` with `.describe()` on each
   field. Leave `title`, `description`, `connectorId`, `connectorTypeId`, `spaceId`, and
   `correlationKey` off it.
3. In `{connector}/events.ts`, build the spec event with `toConnectorSpecEvent` from that export.
   `title` and `description` stay on the spec and use `i18n.translate`. Assign the export to
   `events` on the spec, next to `actions`. Do not spread it into `actions`. Do not keep a second
   schema in `types.ts` or `event_schemas.ts`, and do not declare a second event id.
4. Keep the outbound `actions` on a dual connector. An inbound-only connector (nothing to call on
   the vendor) uses `actions: {}` and `test.enabled: false`.
5. One typed event per product event you can name and a workflow, case, or alert will use.
6. `handleEvents` emits that topic `name` for a recognized body and `{ type: 'emit', events: [] }`
   otherwise.
   A vendor handshake (URL verification, `validationToken`, a top-level `challenge`) returns
   `{ type: 'http', httpResponse }` and does not emit. Use a vendor id as `correlationKey` when
   the payload has one (max 128 characters); use a UUID only when it does not.
7. Do not put `ingestTokenHash` on the schema. Do not read secrets in `handleEvents`. `events.headers`
   lists only lowercase names, and never `authorization` or `cookie`. Do not log `rawBody` at info.
8. Add `{connector}/events.test.ts` (Step 4). Document the ingest URL, the token, and an example
   payload on the connector docs page (Step 5).

Copy a shipped spoke: `servicenow_search/events.ts` for typed case events, `github/events.ts` for a
header allowlist, `slack/events.ts` for several keys plus an HTTP ack on emit, `inbound_webhook.ts`
for an opaque body. 

Replace the placeholder icon with a proper brand icon. Do NOT generate an icon, use the official brand icon or tell the
user you could not find one. Search for existing SVG/PNG files in:
- `src/platform/packages/shared/kbn-connector-specs/src/specs/*/icon/`
- `x-pack/platform/plugins/shared/stack_connectors/public/connector_types/{connector}/`

## Step 3: Write LLM-Quality Descriptions and Skill Content

AI agents rely on descriptions to choose the right action and construct valid inputs. Every action and parameter must have high-quality descriptive text.

### `isTool`, `scope`, and action descriptions

Set `isTool: true` on an action, `destroy` actions included, unless one of these is true:

- **It exposes a secret:** the response can contain a live credential (a secret value, token, key, kubeconfig, MFA bypass code) that you cannot remove from it.
- **It is catastrophic:** one call can destroy or take over a whole system, not one item in it (delete a cluster, wipe a device, run a command on thousands of hosts, run any SQL statement).

Only then set `isTool: false`, which keeps the action for workflows, and put the reason in a comment above it. "It changes data" and "it is an admin operation" are not reasons. For those, `scope` states the risk and the admin decides: a new connector starts with only its `read` actions enabled, and each `write` or `destroy` action is an opt-in. See the `isTool` section in [reference/connector-patterns.md](reference/connector-patterns.md) for examples.

Every action **must** also have an explicit `scope` field — never omit it. A wrong `scope` can enable a dangerous action by default. Classify each action:

- `scope: 'read'` — pure reads; no external state modified (GET-only, searches, listings, downloads)
- `scope: 'write'` — creates or appends new data without touching existing state (send message, create resource, add comment)
- `scope: 'destroy'` — overwrites, updates, or deletes existing state (resolve/update/delete anything, patch a record); also use for generic escape-hatch actions (`request`, `callTool`, `callRestApi`) since they can do anything

When uncertain, prefer `'destroy'` over `'write'` — it's safer to over-classify. See the `scope` section in [reference/connector-patterns.md](reference/connector-patterns.md) for the full table, examples, and the scope that common operations (isolate a host, disable a user, add to a blocklist) have in every connector.

Every entry MUST have a `description` field (plain string, NOT `i18n.translate()`) that explains:
- What the action does
- When an agent should use it (vs. other actions)
- What it returns
- For download/binary actions: a WARNING about large base64 payloads and the need for post-processing

### Parameter descriptions

Every Zod parameter in input schemas MUST have a `.describe()` call that includes:
- What the parameter controls
- Concrete examples or allowed values
- Any constraints (format, length, required vs. optional behavior)

See the ServiceNow, Slack, and GitHub connector specs for examples of strong description quality.

### The `skill` property

Add a `skill` property to the ConnectorSpec — a markdown string providing higher-level LLM guidance:
- Multi-step workflow patterns (e.g., "to create an incident, first call X, then Y")
- Common gotchas and error cases
- Best practices for the service

Use the `[...].join('\n')` pattern to keep the string readable in source:

```ts
skill: [
  '## $0 Connector',
  '',
  'Use this connector to ...',
  '',
  '### Common patterns',
  '- To do X, first call `actionA` then `actionB`',
].join('\n'),
```

## Step 4: Create Tests

Add tests following the existing examples:

1. **Connector spec tests** — See `google_drive/google_drive.test.ts` or `slack/slack.test.ts` for the pattern.
2. **Inbound event tests**, when the spec has `events` — `{connector}/events.test.ts`, following
   `servicenow_search/events.test.ts` or `github/events.test.ts`. Assert the id is allowlisted, every
   `eventId` is the topic `name`, a recognized body emits that name and passes `validateEmittedEvents`,
   an unrecognized body emits nothing, and a handshake (if the vendor has one) returns `type: 'http'`
   without emitting. Prefer the vendor id as `correlationKey` in the recognized case.

You do not need to execute the tests — just create the files. You should, however, run
`node scripts/lint <path>` on every file you create or edit (including test files) before moving on.
This is fast, requires no running Kibana/Elasticsearch, and catches mechanical rule violations — e.g. a
forbidden non-null assertion (`@typescript-eslint/no-non-null-assertion`) in a test file's
`Connector.action!.handler` — that a code-reading self-review or an AI PR reviewer can miss, and that
otherwise only surface once CI's lint step fails the build.

Unit tests that mock `ctx.client` yourself cannot catch bugs where the mock encodes the same
wrong assumption as the handler (e.g. asserting on the axios default array-param serialization when the
vendor actually needs a different form, or asserting that an optional modifier param is sent as a query
param when the vendor actually expects it in the body). For any handler you flagged during vendor API
research as having non-obvious update, serialization, or query-string-vs-body semantics, add a test that
asserts on the *exact* request shape sent (URL, method, body, and params/paramsSerializer) against what the
docs say the vendor expects — not just that the handler resolves without throwing.

A mock also goes stale. When live testing or vendor docs disprove a response shape you had assumed, the
mock that encodes the old shape is a second place to fix — and a test that never asserts on the handler's
return value will keep passing with the wrong mock in place. Assert the returned value, not just that the
call resolved.

**Write tests for the paths live testing will not reach.** Verifying a connector against one real account
exercises the happy path and little else. The edges that review finds instead are predictable, so cover
them with unit tests up front — each one only if your connector has the thing it tests:

- **if an action proxies a call whose non-2xx answers are meaningful** — that non-2xx returned as a
  result, with its error body intact. An ordinary `GET` that 404s is an error and stays one; do not add
  this test by turning a real error into a result.
- **if a request sends a credential in a custom header** — a 3xx response, asserting both
  `maxRedirects: 0` and the returned `Location`
- **if a list action follows a continuation link** — a multi-page response, asserting every page is
  followed and that the page cap reports `truncated`
- **if a list action follows a continuation link** — an off-origin link, asserting pagination stops and
  no authenticated follow-up request is made. Cover a protocol-relative link (`//evil.example/items`)
  as well as an absolute one, because it reads as relative and resolves to a different origin. Without
  this case a regression that drops the origin guard still passes every test above, and the connector's
  credentials go to the host the link names
- **if an input carries a size or byte bound** — an over-sized input rejected at the schema boundary,
  including a **non-ASCII** case for a byte bound
- **if a regex constrains a URL path** — every accept *and* reject case, table-driven
- **if an action polls an operation URL from a response** (`Location`, `Azure-AsyncOperation`) — an
  off-origin URL, asserting no authenticated request is made; and a 403 during polling, asserting it is
  raised at once rather than after the poll timeout
- **if an action accepts a URL-shaped cursor from the caller** — a same-host URL for a different
  tenant or repository, asserting it is rejected
- **if a handler replaces a nested object** — the least obvious field of that object set on the current
  resource, asserting it survives an update that does not mention it
- **if the connector has more than one auth type** — each auth-specific branch, with `authType` in
  `ctx.secrets` and the connector's config in `ctx.config`, as the executor builds them
- **if the vendor documents resource variants** — one fixture per variant (e.g. DNS-only cluster, System
  pool), asserting each variant's output and constraint

A connector with none of these (an MCP-only spec, or one whose actions are plain `GET` reads) owes none
of them. Write the tests its own surface needs instead.

### Record the vendor API contract

Every connector has a `vendor_api/` folder next to its spec, or an entry in `vendor_api_exemptions.json`;
the contract test fails otherwise. The folder records the vendor operations each action calls and a cut-down
snapshot of the vendor's spec, so the connector is checked offline against it on every CI run. See
"Vendor API artifacts" in the [`@kbn/connector-vendor-api-tooling` README](../../../../kbn-connector-vendor-api-tooling/README.md) for the file formats.

A new or moved spec URL in `manifest.json` changes the firewall allowlist of the `update-connector-fixer`
workflow. When the `Validate agentic workflow locks` check fails on it, run
`node .github/scripts/connector_spec_hosts.js --write .github/workflows/update-connector-fixer.md`, then
`node scripts/ensure_gh_aw_version.js && gh aw compile update-connector-fixer --no-check-update`, and commit both files and the lock file.

1. **Record.** The sources you inspected in Step 1 are already in `manifest.json`, so run:

   ```bash
   node scripts/connector_vendor_api --connector {connector_name}
   ```

   It records against the same documents you inspected, kept since then in `data/connector_vendor_api`.
   A spec you didn't inspect is added with `--source name=url`, one per spec; YAML, JSON, Swagger 2.0
   and Google Discovery documents all work.
   The script runs every action against a mock built from the spec, under each auth type, with inputs
   generated from its schema: without and with optional properties, at every upper bound, and with each
   enum value. The connector's enabled `test` handler runs too, as the `_test` action, so the operation
   **Test** calls is recorded and served by the emulator; its problems are reported, and fixed in
   `fixtures.json` and `manifest.json`, under `_test` like an action's. After changing the connector,
   rerun it without `--source` to record offline against the committed snapshots.
2. **Fix every problem it reports.** Fix the connector first; correct the spec only with evidence:
   - *breaks the spec*: the action sent something the vendor rejects. A *String is too long* or
     *exceeds maximum* error usually means the action's schema is looser than the vendor's; tighten the
     `.max()` to the vendor's limit. Other errors are wrong field names, types or locations in the
     handler.
   - *matches no operation*: the path or method is wrong, or the spec lacks the endpoint. If the vendor's
     docs document it, add an overlay action (below). If the endpoint is real but documented nowhere
     machine-readable, list it in `unmatched` in `manifest.json`, with a `reason` that links the docs page
     or a follow-up issue. Use `{name}` for the variable path segments. If the vendor removed the
     endpoint, drop the action or move it to the replacement; if that has to wait, list it with
     `"status": "removed"` and a `reason` that links the issue tracking the fix, so the drift check
     reports the action as failing instead of not checked.
   - *has scope 'read' but sent …*: the action is `read` but sends a `POST`/`PUT`/`PATCH`/`DELETE`. If
     the vendor documents that operation as a query (a search sent as `POST`), add it to the action's
     `queries` in `fixtures.json`; otherwise the scope is wrong.
   - *no generated input passes the action's schema*: give the action an `input` in `fixtures.json` with
     the values its refinements need, such as an ID in the vendor's format.
   - *threw before sending a request under every auth type*: the handler rejects every sampled config or
     input; add the `input` it needs, or fix the handler.
   - *looks like it returns a collection, but has no pagination*: declare `pagination` for that
     operation in `manifest.json`, or `"none"` if it returns everything at once.
   - *input "…" accepts more than … allows*: the input takes values the vendor field it feeds
     rejects, for the `format`, `pattern`, `enum` or bound named. Give the input the same constraint
     (`.guid()` for `format: uuid`, as zod's `.uuid()` also rejects UUIDs the vendor takes;
     `.datetime({ offset: true })` for `date-time`; the vendor's `pattern` as a `.regex()`). An
     `anyOf` finding lists every shape the vendor takes; accept all of them, not just the first.
     Copy a constraint only onto the input the finding names: a filter, a prefix or a pagination
     cursor isn't an identifier, even when it filters on one. If the input is looser on purpose, such
     as a refinement that checks the value another way, list it under `looseInputs` in
     `fixtures.json` with that reason. For every input you give a format or pattern, add a row to
     `src/specs/<connector>/input_formats.test.ts` (using `describeInputFormats` from
     `src/test/input_formats.ts`) with values the vendor takes and values it doesn't.
   - *failed on a response at the schema's bounds*, *crashed on HTTP …* or *returned a result for
     HTTP …*: the handler throws on a response the vendor can send, or turns a vendor error into a
     result. Fix the handler. *Stopped paging*, *didn't stop* or *returned a result missing … items*:
     the handler's pagination disagrees with the operation's `pagination` descriptor; fix whichever
     is wrong against the vendor's docs. Opt out under `responseChecks` in `fixtures.json` only when
     the action behaves that way on purpose, and say why. A check *skipped* because the action's
     fixture answers every call isn't a problem.
3. **Review the warnings.** For each proposed `pagination` descriptor, check it against the vendor's docs:
   the parameter that selects the page, the page size parameter, and where the items and the next cursor
   sit in the response. Correct it in `manifest.json`; the script keeps what is declared. Handler errors
   on sampled responses are usually harmless, but read them.
4. **Correct the spec with an overlay, with evidence.** `vendor_api/overlay.yaml` is an
   [OpenAPI Overlay](https://spec.openapis.org/overlay/latest.html) applied whenever the spec is loaded.
   Add an action for:
   - a limit stated only in the docs prose ("max 100"), found during research: add `maxLength`,
     `maximum` or `maxItems` to the parameter or property;
   - a spec defect found while verifying against the real API: a missing parameter, a wrong type, an
     undocumented request body.

   Every action states its evidence in `description`: the docs URL and what it says, or what the real API
   did. Without evidence, a reviewer can't tell a correction from a workaround that hides a connector bug.

   ```yaml
   overlay: 1.0.0
   info: { title: Example API corrections, version: 1.0.0 }
   actions:
     - target: $.paths['/search'].get.parameters[?@.name == 'limit'].schema
       description: 'https://docs.example.com/search#limit says "at most 100 results per page".'
       update:
         maximum: 100
   ```
5. **No usable spec?** Only after the search in "Find the vendor's specification" (a spec, `llms.txt`, HTML with an existing converter, and the offer of a new one) came up empty, add the connector to `vendor_api_exemptions.json` with a `category`, an `apiType`
   and a `reason` that names what is missing (no public spec, a database protocol rather than HTTP). Use
   `permanent` when no tooling could record it, or `temporary` with the issue it waits on in `blockedBy`
   (a spec behind credentials). [Vendor API artifacts](../../../../kbn-connector-vendor-api-tooling/README.md#vendor-api-artifacts) in the vendor API
   tooling README lists the API types. New connectors can be exempted
   in the PR that adds them, and reviewers check the entry. Connectors that already exist can't be added.
6. **Run the contract test** and commit the whole `vendor_api/` folder:

   ```bash
   node scripts/jest src/platform/packages/shared/kbn-connector-vendor-api-tooling/src/record_connectors/connector_spec_vendor_api_contract.test.ts
   ```

### Self-review before handing off

First run the deterministic checks, and fix every failure for your connector:

```bash
node scripts/jest src/platform/packages/shared/kbn-connector-specs/src/connector_spec_quality_contract.test.ts
node scripts/jest src/platform/packages/shared/kbn-connector-vendor-api-tooling/src/record_connectors/connector_spec_vendor_api_contract.test.ts
```

They check that the docs page exists at the URL derived from the connector id, that it states the
availability `supportedFeatureIds` allows (and only that), that a page for a connector without workflow
support does not describe workflow use, that the docs page avoids internal wording ("custom connector", "MCP-native",
"connector spec"), that the navigation links resolve, that every tool action and input parameter has a
description, and that every input string and array has a `.max()`. The vendor API contract test checks
that the connector's `vendor_api/` artifacts are current, that no action sends a request the vendor's
spec rejects or has an input looser than the vendor field it feeds, and that each action handles the
boundary, multi-page and error responses the spec allows. Do not re-check those by hand.

Then, before treating the connector as done, re-read the whole diff once, end to end, specifically hunting for:

- A spec file over 500 lines — move request plumbing, response shaping and credential exchanges into
  sibling helper files with their own tests, and fold duplicated handler code into one shared function
- Any action without a `scope` field, and any `isTool: false` without a comment that names the secret it
  exposes or the system it can destroy
- An `isTool: true` action whose response can contain a live credential, `read` actions included
- A `scope` that differs from the "Same operation, same scope" table in `reference/connector-patterns.md`
- A `scope` that looks wrong: a "get"/"list"/"search" action marked `write` or `destroy`, or an update/delete/patch action marked `read`
- A `scope: 'read'` on an action whose request is a `POST`/`PATCH` — read the vendor's documentation for
  that route and keep `read` when it only reads (a GraphQL query and a search-with-a-body are read-only
  `POST`s); change it when the documentation says the call changes state
- Any request carrying a credential in a custom header (`x-api-key`, `x-functions-key`, `private-token`)
  without both `maxRedirects: 0` and a `validateStatus` that accepts the 3xx — axios forwards a custom
  header across a cross-host redirect, and rejects the 3xx by default
- An action that proxies a call to caller-controlled code or a caller-named route, with no
  `validateStatus` — a deliberate non-2xx answer becomes a connector error the agent cannot inspect
- A status code used as the sole evidence for a classification, *inside a proxying action* (e.g. treating
  every 401/403 as a bad credential) — the service's own authorization responses are indistinguishable
  by status. Conversely, a `test` handler or plain read that accepts 401/403 as a result — a failed
  credential check must fail
- A list action that reads `response.data.value` (or equivalent) without following the vendor's
  continuation link, or that follows a continuation URL with `ctx.client` without resolving it against
  `ctx.client.getUri()` and checking its origin first — that sends the connector's credentials to
  whatever host the link names
- Any other URL the connector did not build — a `Location`/`Azure-AsyncOperation` header, an operation
  link, a caller-supplied cursor — requested with `ctx.client` without an origin check, and for a
  caller-supplied URL, without checking its path belongs to the configured tenant and requested resource
- A list action that can return `hasMore: true` with no cursor or page input to fetch the next page,
  while a sibling list action has one
- A poll or retry loop that retries every error instead of only transient statuses (short-lived 404,
  429, 5xx), or an error explanation that treats 401 and 403 as the same thing
- `ctx.config.authType` anywhere — the discriminator is in `ctx.secrets.authType`
- A handler that `PUT`s a nested object built from input, without copying every field of that object's
  vendor type that the input does not set
- A method or body shape written by analogy with a neighbouring endpoint rather than read from that
  route's OpenAPI/swagger entry
- A returned handle (operation ID, job ID) missing an input the follow-up action needs, such as a
  project or subscription that overrides the connector default; a discovery action whose results no
  other action accepts as input
- An output field computed by the connector but named as if the vendor reported it
- A `create`/`set` action that replaces an existing value under the same key, marked `write` instead of
  `destroy`
- A `skill` recipe step whose action does not return the field the step reads; a state an action can put
  a resource into (draft, stopped) with no action to leave it
- One regex helper shared by identifier fields whose vendor formats differ, or an identifier pattern that
  rejects the vendor's fully qualified form
- A size bound measured with `.length` on a serialized string where the message says "bytes"
- A regex guarding a URL path that has only been tested for what it accepts, never for what it must reject
- Handlers still typed with implicit `any` (missing the `input: XInput` annotation)
- A Zod schema assigned to a variable (`const XSchema = z.…`), or a spec `schema` / inline action
  `input`, that is not wrapped in `lazySchema(() => ...)`
- `test.enabled` missing or set to `false` on a connector that has outbound actions. An inbound-only
  spec keeps `test.enabled: false`
- A new connector without `'workflows'` in `supportedFeatureIds`, or without the agreed event keys
  in `events`
- `events` present while `metadata.id` is absent from `SPECS_ALLOWED_EVENTS`
- an event defined only on the spec, or an `eventId` that is not the `@kbn/connector-topics` `name`
  (that name still equals `buildEventId(metadata.id, definitionKey)`), a payload with secrets, or
  `events.headers` containing `authorization`, `cookie`, or a mixed-case name
- `handleEvents` logging `rawBody` at info, or `ingestTokenHash` declared on the connector schema
- Leftover schemas/constants from earlier iterations that are no longer referenced anywhere
- Repeated calls to the same helper (e.g. building a base URL twice) that should be a single local variable
- `z.record(z.string(), ...)` or `z.array(z.record(...))` keys without a `.max()` bound
- Update-action inputs where every field is optional — should they `.refine()` to require at least one?
- ID/GUID-like fields that flow into a query or filter string without a format constraint (regex) — an
  unconstrained value here is an injection risk
- A user-supplied or config-derived value (ID, slug, org name) interpolated into a URL path segment
  without `encodeURIComponent()` — search the whole file for `` `${baseUrl} `` and check every `${...}`
  after it
- Auth scopes mentioned inconsistently across the three places a user might see them: the auth field's
  `helpText`, the docs page's "Authentication" summary line, and the docs page's "Get API credentials"
  setup steps. Grep for the scope names across all three files/sections and confirm every action's
  required scope appears in all of them, not just one
- Naming/casing inconsistencies vs. sibling connectors (e.g. `webpackChunkName` casing)
- Doc wording that could misread "required" as applying only to the last-listed parameter
- `POST`/`PATCH` actions with optional modifier params (`scope`, filters, flags) — confirm against the
  vendor's docs whether each one belongs in the query string or the JSON body, checked per action against
  the docs rather than assumed from a similar-looking sibling action in the same file
- For GraphQL-backed connectors: every input type name and response field selection in a hardcoded
  query/mutation string has been checked against the real schema via introspection, not just written from
  a docs example or general knowledge — see "Verify GraphQL Schemas via Introspection" in
  [reference/custom-connector-setup.md](reference/custom-connector-setup.md)

This mirrors what the `review-connector` skill checks — running it yourself first means real review
cycles catch new problems instead of re-flagging things you could have caught alone.

## Step 5: Write Documentation

Create a connector doc page in `docs/reference/connectors-kibana/{name}-action-type.md`.

### Prerequisites

This step requires documentation skills from https://github.com/elastic/elastic-docs-skills. Check availability by invoking `docs-check-style` (use the Skill tool). If it fails with "skill not found", stop and tell the user:

> Documentation skills are not installed. Please install them:
>
> ```bash
> curl -sSL https://raw.githubusercontent.com/elastic/elastic-docs-skills/main/install.sh | bash
> ```
>
> Then re-run this step.

### Write the doc page

1. Read 1-2 existing connector docs from `docs/reference/connectors-kibana/` as templates (for example, `zendesk-action-type.md`, `jira-cloud-action-type.md`). Follow the same structure.
2. Write the new doc page. Use `docs-syntax-help` if unsure about MyST Markdown syntax.

   Three things a template page will not teach you:

   - **State what the connector can be used with**, right after the intro paragraph, matching
     `supportedFeatureIds`. A connector that supports both says `You can use this connector in
     **Agent Builder** and **Workflows**.` An Agent Builder-only one uses the note in
     `gitlab-action-type.md`, and a Workflows-only one says it is available in **Workflows** only.

     On an Agent Builder-only page, nothing else may suggest workflow use: not the opening sentence
     ("a workflow or agent can..."), and not the actions. An `isTool: false` action on such a connector
     is reachable only through the `_execute` API — mark it `_(not yet available)_` and explain the
     marker in the note, linking the Run a connector API (copy the note from
     `databricks-action-type.md`), instead of calling it "workflow only".
   - **Do not use internal vocabulary.** "custom connector", "MCP-native", "connector spec" and
     "stack connector" are our words for our implementation; a reader has no way to tell what a
     *non*-custom connector would be. Describe what the connector does instead.
   - **Do not interrupt a Markdown table.** A paragraph inserted between two rows ends the table, and
     every row after it renders as raw pipe-delimited text with no header of its own. When you add a note
     about an action, put it below the final row — then count the rendered rows against the number of
     actions to confirm the table is still contiguous.

   A connector with `events` documents, in that same page:

   - the ingest URL for this type id
     (`POST {publicBaseUrl}/s/{spaceId}/api/actions/events/{connector_type_id}/{connector_id}`,
     with no `/s/{spaceId}` in the `default` space)
   - how the vendor sends the ingest token (`Authorization: Bearer` or `?token=`)
   - one example body and the fields on the emitted event
   - that Receive events is turned on per connector instance, and the token comes from rotate

   An inbound-only connector documents them as available in Workflows, matching
   `supportedFeatureIds: ['workflows']`.

3. Run these skills on the new file and fix any issues:
   - `frontmatter-description` — generate the `description` frontmatter field
   - `page-opening-optimizer` — verify H1 and opening paragraph
   - `applies-to-tagging` — validate `applies_to` block
   - `docs-check-style` — check Elastic style guide compliance

### Update navigation and listings

1. Add an entry in `docs/reference/toc.yml` under the `data-context-sources-connectors.md` section (the
   scaffold generator does this automatically) — **not** the `elastic-connectors.md` section, which is
   reserved for the small, fixed set of Kibana-native connectors (Cases, Index, ServerLog, Obs AI Assistant).
2. Add a row in `docs/reference/connectors-kibana/_snippets/data-context-sources-connectors-list.md`
   (the generator inserts a placeholder row here too — replace its `TODO` description), ordered
   alphabetically within the correct category (most connectors belong in "Third-party search"; check for
   a better-fitting category like "Threat intelligence" or "Identity management" first).
3. **Check every shared file you touched.** Run `git diff` on `toc.yml`, the connector-list snippet,
   `all_specs.ts`, `connector_icons_map.ts`, and `CODEOWNERS`. Every added line must refer to *this*
   connector, and every linked file must exist in this branch. The AKS PR added an Azure DevOps entry to
   both `toc.yml` and the snippet, pointing at a page that did not exist, most likely carried over from
   another connector built in the same session. This matters most when building several connectors in
   a row.

Once you are done developing the connector spec, tests, and documentation, let the user review your work before next steps.

### If this connector's PR hasn't been opened yet

Whenever this connector's PR is opened — whether by `build-connector`'s Task 12, a later session, or a
human — its description must include a `## Validated` section: a table listing every action the spec
exposes and whether it's been observed working. If you ran this skill standalone (not via
`build-connector`) and no live testing happened yet, still note this requirement to the user so the table
doesn't get skipped when the PR is written. See
[reference/pr-validation-table.md](reference/pr-validation-table.md) for the exact format.

The PR must also carry the `release_note:feature` and `Feature:Actions/ConnectorTypes` labels. If you open
the PR yourself, add them with `gh pr create --label "release_note:feature" --label "Feature:Actions/ConnectorTypes" ...`
(or `gh pr edit <number> --add-label ...` afterward). If a human opens the PR, remind them to add both.

## Important Notes

- **Stop if architectural gaps emerge** — This skill is for adding connectors to the catalog, not for enhancing platform features
- **Write rich descriptions** — Every action and parameter must have descriptive text that helps LLMs choose the right action and construct valid inputs; add a `skill` property with multi-step patterns and gotchas
- **Follow existing patterns** — Look at Slack, GitHub, Google Drive, and ServiceNow connectors for reference
- **DO NOT modify existing documentation** — There may be existing connectors with similar names. Do not modify their documentation files.
