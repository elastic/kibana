---
navigation_title: "MCP"
mapped_pages:
  - https://www.elastic.co/guide/en/kibana/current/mcp-action-type.html
applies_to:
  stack: preview 9.3-9.6, ga 9.7+
  serverless: ga
---

# MCP connector and action [mcp-action-type]
The Model Context Protocol (MCP) connector communicates with remote [MCP](https://modelcontextprotocol.io/docs/getting-started/intro) servers to retrieve and call their tools. This connector is required to use external MCP tools in [Elastic Agent Builder](docs-content://explore-analyze/ai-features/elastic-agent-builder.md).

## Prerequisites [mcp-prerequisites]

Before you create an MCP connector:

- On {{serverless-full}}, you need a [project feature tier](docs-content://deploy-manage/deploy/elastic-cloud/project-settings.md) that includes Agent Builder or Workflows, which use this connector. The Security Analytics Essentials and Observability Logs Essentials tiers don't include them.
- On {{stack}} deployments or clusters, you need an [Enterprise subscription](https://www.elastic.co/subscriptions). With a lower subscription, the connector fails with an error that names your current license, such as `Action type .mcp is disabled because your basic license does not support it`.
- The MCP server must support the [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports#streamable-http) transport. The connector doesn't support the older HTTP+SSE transport or stdio. A server that only supports HTTP+SSE fails with an error such as `Method Not Allowed`. To use a stdio server, put a proxy in front of it that exposes a Streamable HTTP endpoint.

## Create connectors in {{kib}} [define-mcp-ui]

You can create an MCP connector in **{{stack-manage-app}} > {{connectors-ui}}**. For example:

:::{image} ../images/mcp-connector.png
:alt: MCP connector
:screenshot:
:::

### Connector configuration [mcp-connector-configuration]

MCP connectors have the following configuration properties:

Name
:   The name of the connector.

Server URL
:   The URL of the MCP server.

HTTP headers (under Additional settings)
:   A custom set of HTTP headers that you can use to connect to an MCP server.

    Config
    :   {{kib}} stores the value unencrypted, and the connector API returns it. Don't use this type for credentials.

    Secret
    :   {{kib}} stores the value encrypted, and the connector API doesn't return it. Use this type for credentials.

    {{kib}} sends both types of headers to the MCP server in the same way.

### Authentication [mcp-authentication]

The connector authenticates with static credentials that you store on the connector, such as a token in a **Secret** header. It sends the same credentials for every user and every call. It doesn't support OAuth and doesn't refresh tokens, so when a token expires, calls fail until you update the connector.

## Network settings [mcp-network-settings]
```{applies_to}
stack: preview 9.3-9.6, ga 9.7+
```

The MCP connector follows these [action settings](../configuration-reference/alerting-settings.md) in `kibana.yml`:

- [`xpack.actions.allowedHosts`](../configuration-reference/alerting-settings.md#xpack-actions-allowedhosts): Controls which hosts the connector can call.
- [`xpack.actions.customHostSettings`](../configuration-reference/alerting-settings.md#xpack-actions-customhostsettings): Sets TLS options for specific hosts, for example to trust a private certificate authority.
- [`xpack.actions.ssl.verificationMode`](../configuration-reference/alerting-settings.md#action-config-verification-mode): Controls how the connector verifies the server certificate.
- [`xpack.actions.proxyUrl`](../configuration-reference/alerting-settings.md#xpack-actions-proxyurl): Sends requests through a proxy.
- [`xpack.actions.proxyBypassHosts`](../configuration-reference/alerting-settings.md#xpack-actions-proxybypasshosts): Lists hosts that the connector calls without the proxy.

On {{stack}} 9.3.0 and 9.3.1, the connector follows only `allowedHosts`. It ignores the other settings, so a server behind a proxy or with a certificate from a private certificate authority can fail even when the settings are correct.

## Test connectors [mcp-action-configuration]

You can test connectors as you’re creating or editing the connector in {{kib}}. For example:

:::{image} ../images/mcp-test-connector.png
:alt: MCP test connector
:screenshot:
:::

MCP connectors offer three actions:

`test`
:   Test the connection to the remote MCP server with any auth that was provided.

`listTools`
:   Call the MCP server's `listTools` endpoint. Returns a list of tools and their input and output schemas.

`callTool`
:   Call a specific MCP server tool.

:::{tip}
Call `listTools` first to understand how to correctly call an MCP server's tools, before using the `callTool` action. 
:::

## Send workflow run details to the MCP server [mcp-workflow-metadata]
```{applies_to}
stack: ga 9.7+
serverless: ga
```

When a workflow calls an MCP tool, the MCP server can't tell which user ran the workflow. To send this information, set `includeMetadata: true` on the `mcp.callTool` step:

```yaml
steps:
  - name: call_tool
    type: mcp.callTool
    connector-id: <connector-id>
    with:
      name: <tool-name>
      arguments: {}
      includeMetadata: true
```

{{kib}} adds these keys to the `_meta` field of the MCP `tools/call` request:

| `_meta` key | Value |
| --- | --- |
| `co.elastic.kibana/username` | The username of the execution identity that {{kib}} records when the run starts. |
| `co.elastic.kibana/user_profile_uid` | The user profile ID of that user, when it is available. |
| `co.elastic.kibana/workflow_id` | The ID of the workflow that the run belongs to. |
| `co.elastic.kibana/workflow_execution_id` | The workflow execution ID. |
| `co.elastic.kibana/run_as` | The ID of the service account that the workflow runs as. Only for workflows that run as a service account. |

The user depends on how the run starts. For example, a manual run uses the user who starts it, and a scheduled run uses the user who last saved the workflow. Refer to [Whose privileges authorize a run](docs-content://explore-analyze/workflows/authorization.md#workflows-authorization-user). For a workflow that runs as a service account, the user is the identity that started the run, not the service account. The service account is in `co.elastic.kibana/run_as`.

The workflow ID doesn't prove that a saved version of the workflow ran. A test run can run unsaved changes with the same ID.

{{kib}} sets these values. The workflow author can't change them. `includeMetadata` is `false` by default. It does nothing when the call comes from the [`_execute` API](https://www.elastic.co/docs/api/kibana/operation/operation-post-actions-connector-id-execute).

## Send Elastic Agent Builder call details to the MCP server [mcp-agent-builder-metadata]
```{applies_to}
stack: ga 9.7+
serverless: ga
```

Elastic Agent Builder MCP tools call the MCP server through this connector, and by default the MCP server can't tell which user or agent made the call. To send this information, select **Send call details to the MCP server** when you [create or edit the MCP tool](docs-content://explore-analyze/ai-features/agent-builder/tools/mcp-tools.md#add-a-single-tool) or when you [bulk import MCP tools](docs-content://explore-analyze/ai-features/agent-builder/tools/mcp-tools.md#bulk-import-mcp-tools). With the [tools API](https://www.elastic.co/docs/api/kibana/operation/operation-post-agent-builder-tools), set `include_metadata: true` in the tool `configuration`. This option is off by default.

{{kib}} adds these keys to the `_meta` field of the MCP `tools/call` request:

| `_meta` key | Value |
| --- | --- |
| `co.elastic.kibana/username` | The username of the user whose request runs the agent. For an API key, this is the owner of the key. |
| `co.elastic.kibana/user_profile_uid` | The user profile ID of that user, when it is available. |
| `co.elastic.kibana/agent_id` | The ID of the agent that calls the tool. |
| `co.elastic.kibana/conversation_id` | The ID of the conversation, when the agent runs in a conversation. |
| `co.elastic.kibana/agent_execution_id` | The ID of the agent execution. |
| `co.elastic.kibana/run_as` | The ID of the service account that the agent runs as. Only for agents that run as a service account. |

When you run the tool directly with the [Run a tool](https://www.elastic.co/docs/api/kibana/operation/operation-post-agent-builder-tools-execute) API, no agent calls it, so {{kib}} leaves out the agent, conversation, and agent execution keys.

For an agent that runs as a service account, the user is the identity that started the run, not the service account. The service account is in `co.elastic.kibana/run_as`.

{{kib}} sets these values. The agent and the tool arguments can't change them.

:::{note}
For both workflows and Elastic Agent Builder, the MCP server can trust these values only if {{kib}} is the only client that can call it. Put the credentials of the MCP server in a **Secret** HTTP header, not a **Config** header.
:::