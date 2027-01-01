/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { ServerCapabilities } from '@modelcontextprotocol/sdk/types.js';
import type { Logger } from '@kbn/core/server';
import type {
  ClientDetails,
  CallToolParams,
  CallToolResponse,
  ContentPart,
  ListToolsResponse,
  Tool,
  McpClientOptions,
} from './types';
import { isEmbeddedResourcePart, isResourceLinkPart, isTextPart } from './types';
import { ZodJsonSchemaValidator } from './json_schema_validator';
import { McpNotConnectedError } from './mcp_not_connected_error';
import { withoutRejectedOutputSchemasTransport } from './without_rejected_output_schemas';

/**
 * Produces a human-readable error message from a connection error,
 * surfacing the `cause` that would otherwise be hidden behind
 * the opaque "fetch failed" message from Node.js.
 */
function formatConnectionErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const cause = error instanceof Error ? error.cause : undefined;

  if (cause instanceof Error) {
    return `${message} (cause: ${cause.message})`;
  }

  return message;
}

/**
 * Adds the cause of a failed request to its message. The new error keeps the original `cause`,
 * not the original error, because callers only look one level deep to classify a failure.
 * Errors without a cause, such as the SDK's own, are returned unchanged.
 */
function withCauseInMessage(error: unknown): unknown {
  if (error instanceof Error && error.cause instanceof Error) {
    return new Error(formatConnectionErrorMessage(error), { cause: error.cause });
  }

  return error;
}

/**
 * McpClient is a wrapper around the MCP client SDK.
 * It provides a simple interface for connecting to an MCP client,
 * listing tools, and calling tools.
 */
export class McpClient {
  private readonly client: Client;
  private readonly transport: Transport;

  private connected: boolean = false;

  public name: string;
  public version: string;

  constructor(
    private readonly logger: Logger,
    clientDetails: ClientDetails,
    {
      headers = {},
      fetch: customFetch,
      maxRetries = 3,
      reconnectionDelayGrowFactor = 1.5,
      initialReconnectionDelay = 1000,
      maxReconnectionDelay = 10000,
    }: McpClientOptions = {}
  ) {
    this.name = clientDetails.name;
    this.version = clientDetails.version;

    this.transport = withoutRejectedOutputSchemasTransport(
      new StreamableHTTPClientTransport(new URL(clientDetails.url), {
        requestInit: {
          headers,
        },
        ...(customFetch ? { fetch: customFetch } : {}),
        reconnectionOptions: {
          maxRetries,
          reconnectionDelayGrowFactor,
          initialReconnectionDelay,
          maxReconnectionDelay,
        },
      }),
      (toolName) =>
        this.logger.debug(
          `MCP server ${this.name}, ${this.version} lists tool ${String(
            toolName
          )} with an outputSchema the MCP SDK rejects; listing it without one`
        )
    );

    this.client = new Client(
      {
        name: clientDetails.name,
        version: clientDetails.version,
      },
      {
        jsonSchemaValidator: new ZodJsonSchemaValidator(this.logger),
      }
    );
    // The SDK drops its transport when the connection closes. Track that so a pooled, long-lived
    // instance does not keep reporting itself as connected.
    this.client.onclose = () => {
      if (this.connected) {
        this.connected = false;
        this.logger.debug(`MCP server ${this.name}, ${this.version} closed the connection`);
      }
    };
  }

  /**
   * Public getter for the connection status.
   */
  isConnected(): boolean {
    return this.connected;
  }

  /**
   * Connect to the MCP client and return the connected status and capabilities.
   */
  async connect(): Promise<{ connected: boolean; capabilities?: ServerCapabilities }> {
    if (!this.connected) {
      this.logger.debug(`Attempting to connect to MCP server ${this.name}, ${this.version}`);
      try {
        // connect() performs the initialization handshake with the MCP server as per MCP protocol
        await this.client.connect(this.transport);
        this.connected = true;
        this.logger.debug(`Connected to MCP server ${this.name}, ${this.version}`);
      } catch (error) {
        const errorMessage = formatConnectionErrorMessage(error);
        this.logger.error(
          `Error connecting to MCP server ${this.name}, ${this.version}: ${errorMessage}`
        );
        // Keep the original error as `cause` so callers can classify connect-phase failures
        // (for example an SDK RequestTimeout during the initialize handshake).
        if (error instanceof StreamableHTTPError) {
          throw new Error(errorMessage, { cause: error });
        } else if (error instanceof UnauthorizedError) {
          throw new Error(`Unauthorized error: ${errorMessage}`, { cause: error });
        } else {
          throw new Error(`Error connecting to MCP server: ${errorMessage}`, { cause: error });
        }
      }
    }
    // return the full list of capabilities as a by-product of the initialization handshake
    const capabilities = this.client.getServerCapabilities();

    return {
      connected: this.connected,
      capabilities,
    };
  }

  /** Server capabilities from the initialize handshake; undefined until connected. */
  getServerCapabilities(): ServerCapabilities | undefined {
    if (!this.connected) {
      return undefined;
    }
    return this.client.getServerCapabilities();
  }

  /**
   * Disconnect from the MCP client and return the disconnected status.
   */
  async disconnect(): Promise<void> {
    if (this.connected) {
      this.logger.debug(`Attempting to disconnect from MCP server ${this.name}, ${this.version}`);
      await this.client.close();
      this.connected = false;
      this.logger.debug(`Disconnected from MCP client ${this.name}, ${this.version}`);
    }
  }

  /**
   * List the tools available on the MCP client.
   */
  async listTools(): Promise<ListToolsResponse> {
    if (!this.connected) {
      throw new McpNotConnectedError(this.name, this.version);
    }

    this.logger.debug(`Listing tools from MCP server ${this.name}, ${this.version}`);
    const getNextPage = async (cursor?: string): Promise<Tool[]> => {
      const response = await this.client.listTools({ cursor }).catch((error) => {
        throw withCauseInMessage(error);
      });

      if (response.isError) {
        throw new Error(`Error listing tools: ${response.error}`);
      }

      const { tools, nextCursor } = response;

      return [
        ...tools.map((tool): Tool => {
          return {
            description: tool.description,
            inputSchema: tool.inputSchema,
            name: tool.name,
            annotations: tool.annotations,
          };
        }),
        ...(nextCursor ? await getNextPage(nextCursor) : []),
      ];
    };

    const tools: ListToolsResponse = {
      tools: await getNextPage(),
    };

    return tools;
  }

  /**
   * Call a tool on the MCP client.
   * This method returns text content, plus resource links and embedded resources.
   * It does not support other content types such as images and audio.
   * @param {CallToolParams} params - The parameters for the tool call.
   */
  async callTool(params: CallToolParams): Promise<CallToolResponse> {
    if (!this.connected) {
      throw new McpNotConnectedError(this.name, this.version);
    }

    this.logger.debug(`Calling tool ${params.name} on MCP server ${this.name}, ${this.version}`);
    const response = await this.client
      .callTool({
        name: params.name,
        arguments: params.arguments,
        ...(params._meta ? { _meta: params._meta } : {}),
      })
      .catch((error) => {
        throw withCauseInMessage(error);
      });

    const content = (Array.isArray(response.content) ? response.content : []) as Array<
      ContentPart | null | undefined
    >;
    const allowedParts = content.filter(
      (part): part is ContentPart =>
        isTextPart(part) || isResourceLinkPart(part) || isEmbeddedResourcePart(part)
    );
    const textParts = allowedParts.filter(isTextPart);

    if (response.isError) {
      // Tool execution errors are returned as text content parts
      // See https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling
      const errorText = textParts.map((part) => part.text).join('\n') || 'Unknown tool error';
      throw new Error(
        `Error calling tool '${params.name}' with arguments '${JSON.stringify(
          params.arguments
        )}': ${errorText}`
      );
    }

    return {
      content: allowedParts,
    };
  }
}
