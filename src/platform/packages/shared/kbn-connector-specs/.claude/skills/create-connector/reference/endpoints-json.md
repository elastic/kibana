# Declare a connector's hosts in `endpoints.json`

Every connector has an `endpoints.json` next to its code, in `src/specs/{connector}/` (nested
connectors, such as `atlassian/jira-cloud`, put it in their own folder). The hosts the connector talks
to live in that file and nowhere else. A conventions test (`src/conventions.test.ts`) fails a connector
that has no file, or that names a host in a string literal in its code. The weekly drift check compares
the file with what the vendor publishes (`source`, below).

Read `src/endpoints/endpoints_file.ts` for the schema and its rules, and `src/endpoints/resolve_endpoints.ts`
for what connector code calls. Start `endpoints.json` with `"$schema": "../../endpoints/endpoints.schema.json"`
(one more `../` for a nested connector).

## Use it in code

```ts
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

const ENDPOINTS = defineEndpoints(endpointsJson);
const API_BASE = serverUrl(ENDPOINTS, 'api'); // a fixed server
const tenantBase = serverUrl(ENDPOINTS, 'api', { subdomain }); // a template with a free variable
```

`serverUrl` refuses a free value that is not one DNS label (or path segment), so `evil.example#` never
reaches a request. Never build a host from a user value with a template literal.

## Which shape fits

| The connector talks to | Declare | Look at |
| --- | --- | --- |
| One or a few fixed vendor hosts (API, OAuth authorize and token, MCP) | `servers` with a `purpose`: `api`, `authorize`, `token`, `mcp`, `graphql`, `download`, `git` | `github`, `notion`, `slack` |
| A host the user enters (self-hosted, a tenant URL) | `"servers": []` and `fromConfig` naming the config or secret field, its `kind` (`url`, `url_list`, `host`, `connection_string`) and `purpose` | `elasticsearch`, `jenkins`, `okta` |
| A host with a region, cloud or site, chosen from a list | `servers` templates, `variables`, and `combinations` (the form's dropdown: option keys, default, the servers each option uses). Keep the saved option keys unchanged | `datadog`, `abnormal_security`, `microsoft_entra_id` |
| A host with a tenant or region the user types | a free `variable` (with `label`, or `from: "input"`) inside a server template; optionally `match` | `zendesk`, `onelogin`, `aws_lambda`, `amazon_s3` |
| Google or Microsoft login and API hosts | `include` a shared set from `src/auth_types/endpoints/`: `google_oauth`, `google_apis`, `microsoft_login`, `microsoft_graph`, `microsoft_sovereign` | `gmail`, `one_drive`, `microsoft_defender_xdr` |
| A database or directory (host and port fields) | `fromConfig` with `kind: "host"` and `portField`, or `url_list` | `postgresql`, `active_directory` |
| Nothing outbound (inbound events only) | `"servers": []` | `inbound_webhook` |
| A host it only learns while running (a download link, a data region) | `runtime`: a `pattern` such as `*.zoom.us`, or `sameOriginAs` a server id or a `fromConfig` field | `slack`, `zoom`, `sentinelone` |

A free variable inside a host needs a fixed domain after it (the last two labels), unless the server
is `vendorServed`. A variable that is the whole host must use `patterns` or `fromConfig`.

## Sandbox and form

- A connector with a sandbox takes its hosts from the file: `sandbox: sandboxFromEndpoints(ENDPOINTS)`.
  It adds the `api`, `mcp` and `git` hosts, and the `fromConfig` URL fields. Mark a server
  `"sandbox": false` when the connector never calls it (a link host).
- Region and cloud dropdowns take their options from `combinationOptionKeys`, `combinationDefault` and
  `describeOptions`, so the form and the file cannot differ.
- For a subdomain input, show the fixed text around it: `...hostAffixes(ENDPOINTS, 'api', 'subdomain')`
  in the field's `.meta({ ... })` gives `prepend: 'https://'` and `append: '.vendor.com'`.

## No host literals in code

The conventions test scans the connector's `.ts` files (not `.test.ts`, not `test_helpers.ts`) for a
host in a string literal. It skips comments and `placeholder:` lines, templates with `{`, docs links
(`docs.`, `developer.`, `elastic.co/docs`), `example.com`, `.example`, OAuth scopes (`/auth/`, `/.default`)
and Google service identifiers. Put form placeholders on a `placeholder:` line, and use `example.com`
for an example URL. Never silence the test by splitting or joining a literal.

## `source`: what the weekly check compares with

When the vendor publishes where its API is served, add a `source`:

```json
"source": {
  "url": "https://vendor.example.com/openapi.json",
  "extractor": "openapi-servers",
  "accepted": { "extra": ["login.vendor.com"], "reason": "The spec lists only API hosts." }
}
```

Pick the vendor's own document, the same one `vendor_api/manifest.json` trusts when it fits:

| Document | `extractor` |
| --- | --- |
| OpenAPI 3 with fixed `servers` | `openapi-servers` (`openapi-servers-described` when options are named by the server description) |
| Swagger 2 | `swagger2-host` |
| Google discovery document | `google-discovery-root` |
| A docs page that states the base URL | `html-base-url` |
| AWS regions (the connector's `region` variable) | `aws-regions` |
| A vendor docs table or list | a new extractor, in `kbn-connector-vendor-api-tooling/src/drift_checking/endpoints/extractors/`, with a saved fixture and a test, registered in `extractors.ts` |

`accepted.extra` lists hosts in the file that the vendor document leaves out (OAuth, MCP, a second
API), and `accepted.missing` lists vendor hosts the connector deliberately does not use. Both need a
`reason`. Do not use them to make a real difference disappear.

A `combinations` file names its options, so the extractor must produce the same option keys (the
`datadog-sites` and `microsoft-graph-deployments-html` extractors do). A shared set can carry a `source`
that the connectors including it inherit, unless they have their own or name their options.

Leave `source` out when no vendor publishes a host list (a self-hosted product, a templated tenant
host, an MCP-only host) and say so in the PR description.

## Check it

```bash
node scripts/jest src/platform/packages/shared/kbn-connector-specs/src/conventions.test.ts -t "<connector folder>"
node scripts/connector_vendor_api --endpoints --connector <metadata id without the leading dot>
```

The first checks that the file is valid and that no host literal is left in the code. The second runs
the source against the vendor's live document and must say "the hosts match the vendor". `scripts/lint`
and `scripts/oxfmt` skip JSON, so keep the file formatted by hand (2 spaces).
