---
navigation_title: "MCP Server"
type: reference
description: "MCP Server connector reference for discovering and calling the tools of a remote Model Context Protocol server over Streamable HTTP."
applies_to:
  stack: preview 9.5
  serverless: preview
---

# MCP Server connector [mcp-server-action-type]

The MCP Server connector connects to any remote [Model Context Protocol](https://modelcontextprotocol.io/docs/getting-started/intro) (MCP) server over Streamable HTTP. It reuses one connection across requests instead of connecting and disconnecting for every call, which keeps you within the rate limits that MCP servers set for clients. After you connect, you choose which of the server's tools to enable, and agents and workflows can call them.

You can use this connector in **Agent Builder** and **Workflows**.

## Create connectors in {{kib}} [define-mcp-server-ui]

You can create connectors in **{{stack-manage-app}} > {{connectors-ui}}**.

### Connector configuration [mcp-server-connector-configuration]

MCP Server connectors have the following configuration properties:

Server URL
:   The URL of the MCP server, for example `https://example.com/mcp`.

**Authentication**
:   How {{kib}} authenticates to the server. Choose one of:

    * No authentication
    * Bearer token
    * Basic authentication (username and password)
    * API key header (a header name and key)
    * OAuth 2.0 client credentials
    * OAuth 2.0 authorization code

### Choose the tools to enable [mcp-server-select-tools]

An MCP server decides which tools it offers, so {{kib}} lists them only after the connector has been saved:

1. Fill in the connector settings, then select **Save and discover tools**. If the connector uses OAuth authorization code, select **Save and authorize** instead. {{kib}} saves the connector, keeps the form open, and starts the authorization in a new tab.
2. After you authorize, {{kib}} connects with the saved settings and lists the server's tools. To list them again later, edit the connector and select **Discover tools**. If you changed the server URL or credentials, save before you discover.
3. Select the tools to enable. The first time you discover tools, {{kib}} selects the read-only ones. {{kib}} uses the annotations that the server publishes to tell read-only and destructive tools apart.

{{kib}} stores only the names of the selected tools. Their descriptions and input schemas are read from the server whenever they are needed, so they stay current as the server changes. If the server removes a tool that you selected, the tool stays in the list so that you can clear it.

## Test connectors [mcp-server-test-connector]

You can test connectors when you create or edit the connector in {{kib}}. The test lists the tools on the server.

## Connector actions [mcp-server-connector-actions]

`listTools`
:   List the tools that the MCP server exposes, with their descriptions and input schemas. {{kib}} uses it to fill the tool picker and to describe the selected tools to agents and workflows. It runs whether or not you select it, and agents can't call it directly. {{kib}} caches the listing for a few minutes for each connector and user, so agents and workflows don't ask the server on every use. **Discover tools** always asks the server again.

Each tool that you select is also available as an action with the same name as the tool. Its parameters are the tool's own input schema.

## Connector networking configuration [mcp-server-connector-networking-configuration]

Use the [Action configuration settings](/reference/configuration-reference/alerting-settings.md#action-settings) to customize connector networking, such as proxies, certificates, or TLS settings. You can set configurations that apply to all your connectors or use `xpack.actions.customHostSettings` to set per-host configurations.
