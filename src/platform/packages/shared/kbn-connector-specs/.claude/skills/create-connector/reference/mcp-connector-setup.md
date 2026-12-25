# MCP-Native Connector Setup

Instructions for setting up a connector backed by an MCP server. MCP-native connectors get their own connector spec with typed actions that wrap MCP tools via `withMcpClient`.

## Run the Scaffold Generator

```bash
node scripts/generate connector <name> --id ".<id>" --owner "<team>"
```

Replace `<team>` with the GitHub team that will own this connector (e.g., `@elastic/response-ops`, `@elastic/workchat-eng`, `@elastic/workflows-eng`). If unsure, ask the user which team should own the connector in CODEOWNERS.

This creates the standard scaffold. Then modify the spec to use the MCP-native pattern.

After running the generator, replace all `TODO:` placeholders in generated files with real content before proceeding.

## Implement the MCP-Native Connector Spec

Follow the GitHub and Tavily connectors as reference:
- `src/platform/packages/shared/kbn-connector-specs/src/specs/github/github.ts`
- `src/platform/packages/shared/kbn-connector-specs/src/specs/tavily/tavily.ts`

### Key elements:

1. **Schema**: Wrap in `lazySchema()` and include a `serverUrl` field pointing to the MCP server URL:
   ```typescript
   import { z, lazySchema } from '@kbn/zod/v4';
   import { UISchemas } from '../../connector_spec_ui';

   schema: lazySchema(() =>
     z.object({
       serverUrl: UISchemas.url('https://mcp.example.com/mcp/')
         .describe('MCP server URL')
         .meta({ label: 'Server URL' }),
     })
   ),
   ```

2. **Typed actions**: Create a typed action for each MCP tool. Set `isTool: true` and add a plain-string `description`. Use `callToolJson` for actions that return JSON (the common case) and `callToolContent` for binary/file downloads:
   ```typescript
   import { withMcpClient, callToolJson, callToolContent } from '../../lib/mcp';

   actions: {
     // JSON-returning action (search, list, get metadata, etc.)
     search: {
       isTool: true,
       description: 'Search for items by keyword. Returns matching results with IDs and summaries.',
       input: SearchInputSchema,
       handler: async (ctx, input: SearchInput) => {
         return callToolJson(ctx, 'exact_mcp_tool_name', input);
       },
     },
     // Binary/file download action — use callToolContent, not callToolJson
     downloadFile: {
       isTool: true,
       description:
         'Download the content of a file. ' +
         'WARNING: Returns base64-encoded binary for non-text files — only call this when ' +
         'you have a plan to process the data (e.g. via an Elasticsearch ingest pipeline ' +
         'attachment processor). Large files produce very large payloads.',
       input: GetFileInputSchema,
       handler: async (ctx, input: GetFileInput) => {
         return callToolContent(ctx, 'get_file_content', { id: input.id });
       },
     },
   },
   ```

3. **Escape hatches**: Always include `listTools` and `callTool` actions for dynamic tool discovery. Wrap their inline schemas in `lazySchema()`:
   ```typescript
   listTools: {
     isTool: true,
     description: 'List all MCP tools exposed by the server. Useful for dynamic discovery.',
     input: lazySchema(() => z.object({})),
     handler: async (ctx) => {
       return withMcpClient(ctx, async (mcp) => {
         const { tools } = await mcp.listTools();
         return tools;
       });
     },
   },
   callTool: {
     isTool: true,
     description: 'Call any MCP tool by name with arbitrary arguments. Use listTools first to discover available tools.',
     input: lazySchema(() =>
       z.object({
         name: z.string().min(1).max(200).describe('The MCP tool name (from listTools)'),
         arguments: z
           .record(z.string().max(200), z.unknown())
           .optional()
           .describe('Tool arguments as a key/value map'),
       })
     ),
     handler: async (ctx, input: CallToolInput) => {
       return callToolContent(ctx, input.name, input.arguments);
     },
   },
   ```

   Also set `mcpTools` on the spec to the vendor's tool names: every tool in `vendor_api/snapshots/mcp.mcp.json`, plus any the `callTool` description names. A failed `callTool` is reported in usage telemetry by tool name only when it is listed there, and as `other` otherwise, so never build the list from request data. A contract test fails when the snapshot has a tool the list is missing.

4. **Connection test**: Include a test handler that validates the MCP connection:
   ```typescript
   test: {
     description: i18n.translate('connectorSpecs.yourConnector.test.description', {
       defaultMessage: 'Verifies connection to the Your Service MCP server.',
     }),
     handler: async (ctx) => {
       return withMcpClient(ctx, async (mcp) => {
         const { tools } = await mcp.listTools();
         return { ok: true, message: `Connected. ${tools.length} tools available.` };
       });
     },
   },
   ```

## MCP Tool Discovery

Use the connector's `listTools` action to discover the **exact MCP tool names** before writing action handlers. Tool names often use underscores (e.g., `tavily_search`) even when documentation shows hyphens.

After creating the connector instance in Kibana, verify tool names via:

```bash
source "$(git rev-parse --show-toplevel)/scripts/kibana_api_common.sh"
kibana_curl -X POST -H "Content-Type: application/json" \
  "$KIBANA_URL/api/actions/connector/<connector_id>/_execute" \
  -d '{"params":{"subAction":"listTools","subActionParams":{}}}'
```

During initial creation, use names from MCP server documentation but be prepared to fix them during testing.

## Write LLM-Quality Descriptions and Skill Content

Good descriptions make typed actions discoverable and usable by LLMs. Apply descriptions at three levels:

1. **Action-level `description`**: Describe what the action does and when to use it. Use plain strings (not `i18n.translate()`) — action descriptions are for LLM consumption only.
   ```typescript
   actions: {
     search: {
       isTool: true,
       description: 'Search for repositories, code, issues, and other GitHub content using GitHub search syntax.',
       input: SearchInputSchema,
       handler: withMcpClient(async (client, input) => { ... }),
     },
   },
   ```

2. **Param-level `.describe()`**: Add `.describe()` to every Zod field in the input schema. This tells the LLM what each parameter means and what values are valid.
   ```typescript
   const SearchInputSchema = lazySchema(() =>
     z.object({
       query: z.string().max(1000).describe('GitHub search query using GitHub search syntax (e.g., "repo:elastic/kibana is:open label:bug")'),
       type: z.enum(['repositories', 'code', 'issues', 'users']).describe('The type of GitHub content to search'),
     })
   );
   ```

3. **`skill` property** (optional): Provide a `skill` string on the connector spec to give the LLM high-level guidance on multi-step patterns and gotchas. Use the `[...].join('\n')` pattern:
   ```typescript
   skill: [
     'Use search to find items by keyword, then getItem to retrieve full details by ID.',
     'For tools not covered by typed actions, use listTools to discover available MCP tools, then call them with callTool.',
   ].join('\n'),
   ```

## Shared MCP Library

Use these utilities from `src/platform/packages/shared/kbn-connector-specs/src/lib/mcp/`:

- `with_mcp_client.ts` — wraps a handler to automatically create and manage the MCP client
- `create_mcp_client_from_axios.ts` — creates an MCP client from an Axios-based connector context
- `call_tool_helpers.ts` — helpers for calling MCP tools

## Vendor API Contract

The vendor API contract test needs `vendor_api/` artifacts or an exemption for every connector. An
MCP-native connector calls MCP tools, not operations of an OpenAPI spec. Record it as an MCP source
first, in this order:

1. A URL that returns the `tools/list` result to a plain `GET` without credentials, bare
   (`{ "tools": [...] }`) or wrapped in JSON-RPC (`{ "result": { "tools": [...] } }`): use it as the
   source. This keeps drift checked automatically.
2. The tool definitions the vendor publishes, one document per tool (`--tool name=url`).
3. Anything a plain `GET` can't fetch, because it needs credentials or an MCP request: fetch the
   `tools/list` result yourself, save it to a file and record with
   `--capture <source>=<file> --note <source>="<what capturing it took>"` (a first capture needs the
   note). A captured source is never fetched, so drift is only found when someone captures it again.

See [GraphQL and MCP sources](../../../../../kbn-connector-vendor-api-tooling/README.md#graphql-and-mcp-sources) in
the vendor API tooling README. Only if none of these is possible, add it to
`src/platform/packages/shared/kbn-connector-vendor-api-tooling/src/vendor_api_exemptions.json`, in the PR that adds the connector:

```json
".my_connector": {
  "category": "temporary",
  "blockedBy": 123456,
  "apiType": "mcp",
  "reason": "Calls the vendor's hosted MCP server, whose `tools/list` needs authentication"
}
```

Use `temporary` with an open issue that tracks recording this connector in `blockedBy` (open one if
none does), or `permanent` if nothing could record it. [Vendor API artifacts](../../../../../kbn-connector-vendor-api-tooling/README.md#vendor-api-artifacts) in the vendor
API tooling README lists the categories and API types.

If some actions also call the vendor's REST API directly, record those instead; see "Record the vendor
API contract" in the skill.

## ID Alignment

MCP-native connectors follow the same ID alignment rules as custom connectors:

1. `ConnectorSpec.metadata.id` in the connector spec
2. Key in `ConnectorIconsMap` in `connector_icons_map.ts`
