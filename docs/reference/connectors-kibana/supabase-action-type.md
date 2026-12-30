---
navigation_title: "Supabase"
type: reference
description: "Use the Supabase connector to explore projects and database schemas, run SQL, check security and performance issues, and query project logs through Supabase's hosted MCP server, and start workflows from database webhooks."
applies_to:
  stack: preview 9.7
  serverless: preview
---

# Supabase connector [supabase-action-type]

The Supabase connector lets an agent or a workflow work with your Supabase projects: find a project, read its database schema, answer questions with SQL, audit it for security and performance problems, and investigate errors in its logs and Edge Functions. It can also start a workflow when a row is inserted, updated, or deleted in a Supabase table.

You can use this connector in **Agent Builder** and **Workflows**.

The Supabase connector connects to Supabase's hosted MCP server (`https://mcp.supabase.com/mcp`). Refer to the [Supabase MCP server documentation](https://supabase.com/docs/guides/getting-started/mcp) for details on the server.

By default, the connector is read-only: the server URL includes `read_only=true`, so the server runs SQL in a read-only transaction and leaves out the tools that change projects, such as `apply_migration` and `deploy_edge_function`.

## Create connectors in {{kib}} [define-supabase-ui]

You can create a Supabase connector in **{{stack-manage-app}}** → **{{connectors-ui}}**.

### Get API credentials [supabase-api-credentials]

1. Log in to the [Supabase dashboard](https://supabase.com/dashboard).
2. Go to **Account preferences** → **Access Tokens** (`supabase.com/dashboard/account/tokens`) and select **Generate new token**.
3. Name the token, for example `kibana-connector`, and copy it. Supabase shows the token only once.
4. When configuring the connector, enter the token as the Bearer token.

### Connector configuration [supabase-connector-configuration]

MCP Server URL
:   The URL of the Supabase MCP server. Defaults to `https://mcp.supabase.com/mcp?read_only=true`. Remove `?read_only=true` only if the connector should be able to change data with `executeSql` or `callTool`. Do not add a `project_ref` parameter: the actions take the project as an input, and a project-scoped server URL changes their parameters.

Authentication
:   Bearer token. Use a Supabase personal access token. The token has the same access as your Supabase account, in every organization you belong to.

### Test connectors [supabase-connector-test]

You can test connectors when you create or edit the connector in {{kib}}. The test lists the tools the Supabase MCP server offers and shows `Connected. <n> tools available.`, which confirms the server URL and the personal access token. A 401 error means the token is missing or not valid.

## Available actions [supabase-available-actions]

| Action | Description |
|--------|-------------|
| `listOrganizations` | List the organizations the token can access. |
| `listProjects` | List every project the token can access, with its project ref, name, organization, region, and status. |
| `getProject` | Get one project's details and status. Parameters: `projectId` (required). |
| `listTables` | List the tables in a project's database, with row estimates and row level security status, and optionally their columns and keys. Parameters: `projectId` (required), `schemas` (defaults to `["public"]`), `verbose`. |
| `listMigrations` | List the schema migrations applied to a project's database. Parameters: `projectId` (required). |
| `executeSql` | Run SQL against a project's database and return the rows. With the default server URL, the SQL runs in a read-only transaction. Parameters: `projectId` (required), `query` (required). |
| `getIssues` | Run Supabase's security, performance, and health checks on a project and return the issues found, each with a link to its fix. Parameters: `projectId` (required), `type` (`all`, `security`, `performance`, or `health`), `severity` (`info`, `warning`, or `critical`). |
| `queryLogs` | Run a read-only SQL query over a project's logs for a window of at most 24 hours. Parameters: `projectId` (required), `sql` (required), `timestampStart`, `timestampEnd`. |
| `listEdgeFunctions` | List the Edge Functions deployed to a project. Parameters: `projectId` (required). |
| `getEdgeFunction` | Get one Edge Function, including its deployed source files. Parameters: `projectId` (required), `functionSlug` (required). |
| `searchDocs` | Search the Supabase documentation with a GraphQL query. Parameters: `graphqlQuery` (required). |
| `listTools` | List every tool the Supabase MCP server offers, including tools without an action above. |
| `callTool` | Call any Supabase MCP server tool by name, for tools without an action above, such as `list_extensions` or `generate_typescript_types`. Parameters: `name` (required), `arguments`. |

`projectId` is the project ref: the 20 lowercase letters in the project URL `https://<ref>.supabase.co`, also returned by `listProjects`.

## Receive Supabase database webhook events [supabase-inbound-events]

The connector can start a workflow from a Supabase database webhook. A saved connector does not receive events until **Receive events** is turned on for that connector. After you save a new connector, {{kib}} shows the **Webhook URL** and the ingest token once, so copy them then. For an existing connector, save it, then select **Rotate ingest token**. A new token stops the previous one from working. This toggle appears when `xpack.actions.inboundEvents.enabled` is `true`.

Supabase must be able to reach a {{kib}} URL. Supabase cannot call `localhost`. In {{kib}}, you need an Enterprise license and `server.publicBaseUrl` set to the host that Supabase uses to reach {{kib}}.

A workflow subscribes to an event by using its id as the trigger `type`. The webhook fields are on the event: `event.type`, `event.schema`, `event.table`, `event.record`, and `event.old_record`. A body whose `type` is not `INSERT`, `UPDATE`, or `DELETE` does not start a workflow.

| Workflow event | When it runs | Fields |
| --- | --- | --- |
| `supabase.row_inserted` | A database webhook reports an `INSERT` | The new row on `event.record`. `event.old_record` is null. |
| `supabase.row_updated` | A database webhook reports an `UPDATE` | The row after the change on `event.record`, and before it on `event.old_record` |
| `supabase.row_deleted` | A database webhook reports a `DELETE` | The deleted row on `event.old_record`. `event.record` is null. |

### Webhook URL and authentication [supabase-inbound-url]

Supabase does not send the ingest token unless you add it. In the webhook, add an HTTP header `Authorization` with the value `Bearer <ingest-token>`. The **Webhook URL** field does not include the token.

The URL has one of these shapes. The default space has no `/s/<space-id>` prefix.

```text
https://<kibana-host>/api/actions/events/.supabase/<connector-id>
https://<kibana-host>/s/<space-id>/api/actions/events/.supabase/<connector-id>
```

The ingest token authenticates the webhook request. The workflow runs with the identity of the last user who saved the connector. The token is separate from the connector's personal access token.

### Add a database webhook [supabase-inbound-webhook]

In the Supabase dashboard, open the project and go to **Database Webhooks**, then create a webhook.

- **Table**: the table to watch.
- **Events**: any of **Insert**, **Update**, and **Delete**.
- **Type of webhook**: **HTTP Request**, method `POST`, and the webhook URL.
- **HTTP Headers**: `Content-Type: application/json` and `Authorization: Bearer <ingest-token>`.

Supabase sends each change asynchronously from the database with the `pg_net` extension. Failed requests are listed in the `net._http_response` table of the project.

### Subscribe a workflow to an event [supabase-inbound-subscribe]

This workflow runs for `supabase.row_inserted`. Replace `<connector-id>` with the connector instance id. `"*"` subscribes to every connector of this type.

```yaml
version: "1"
name: Supabase row inserted
enabled: true
triggers:
  - type: supabase.row_inserted
    connector-id: "<connector-id>"
steps:
  - name: log_row
    type: console
    with:
      message: "New row in {{ event.schema }}.{{ event.table }}, id {{ event.record.id }}"
```

### Test with a sample event [supabase-inbound-example]

POST this body to the ingest URL. It starts `supabase.row_inserted` with `event.table` `users`.

```bash
curl -X POST \
  'https://<kibana-host>/api/actions/events/.supabase/<connector-id>' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <ingest-token>' \
  -d '{
    "type": "INSERT",
    "schema": "public",
    "table": "users",
    "record": { "id": 1, "email": "ada@example.com" },
    "old_record": null
  }'
```

## Connector networking configuration [supabase-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.
