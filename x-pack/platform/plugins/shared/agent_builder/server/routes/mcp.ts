/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { JSONRPCResponse, TextContent } from '@modelcontextprotocol/sdk/types.js';
import {
  CallToolResultSchema,
  ErrorCode,
  isJSONRPCErrorResponse,
  isJSONRPCRequest,
} from '@modelcontextprotocol/sdk/types.js';
import type { IKibanaResponse } from '@kbn/core-http-server';
import { schema } from '@kbn/config-schema';
import path from 'node:path';
import { createToolIdMappings } from '@kbn/agent-builder-genai-utils/langchain';
import type { InternalToolDefinition } from '@kbn/agent-builder-server';
import { MCP_SERVER_PATH } from '@kbn/agent-builder-common';
import { isErrorResult } from '@kbn/agent-builder-common/tools/tool_result';
import { markToolSpanAsError } from '@kbn/inference-tracing';
import { apiPrivileges } from '../../common/features';
import type { RouteDependencies } from './types';
import { getHandlerWrapper } from './wrap_handler';
import { KibanaMcpHttpTransport } from '../utils/mcp/kibana_mcp_http_transport';
import { AGENT_SOCKET_TIMEOUT_MS } from './utils';
import { getCurrentSpaceId } from '../utils/spaces';
import { getUserAgent } from '../utils/user_agent';
import { AUDIT_OUTCOME } from '../audit';
import { asError } from '../utils/as_error';
import {
  loadMcpToolCallCaller,
  loadTracingPrivacySettings,
  setMcpToolCallCallerAttributes,
  withMcpToolCallSpan,
} from '../tracing';
import { MCP_TOOL_CALL_METHOD } from '../tracing/attributes';

const MCP_SERVER_NAME = 'elastic-mcp-server';
const MCP_SERVER_VERSION = '0.0.1';

/**
 * The most array elements and object keys, counted across all nesting levels, that one tool call's
 * arguments may contain. The SDK rejects a call above it with an error result before validating
 * the arguments against the tool's schema or running the tool. Tool inputs in practice are far
 * smaller.
 */
export const MCP_MAX_TOOL_INPUT_ELEMENTS = 10_000;

export function filterToolsByNamespace(
  tools: InternalToolDefinition[],
  namespaces?: string
): InternalToolDefinition[] {
  if (!namespaces?.trim()) {
    return tools;
  }

  const namespaceSet = new Set(
    namespaces
      .split(',')
      .map((ns) => ns.trim())
      .filter(Boolean)
  );

  if (namespaceSet.size === 0) {
    return tools;
  }

  return tools.filter((tool) => {
    const lastDotIndex = tool.id.lastIndexOf('.');
    if (lastDotIndex <= 0) {
      return false;
    }
    const toolNamespace = tool.id.substring(0, lastDotIndex);
    return namespaceSet.has(toolNamespace);
  });
}

/** Tells whether the body of an MCP request is a call to a tool. */
const isToolCallRequest = (body: unknown): boolean =>
  isJSONRPCRequest(body) && body.method === MCP_TOOL_CALL_METHOD;

/** Name of the tool that a tool call asks for, when it gives one. */
const getRequestedToolName = (body: unknown): string | undefined => {
  const name = isJSONRPCRequest(body) ? body.params?.name : undefined;
  return typeof name === 'string' ? name : undefined;
};

/** Why a tool call failed: the reason for the audit log, and the details recorded on its trace. */
interface ToolCallFailure {
  message: string;
  details: unknown;
}

/** Failure of a tool call that was answered with an error, or undefined when it was answered normally. */
const getResponseFailure = (message: JSONRPCResponse): ToolCallFailure | undefined => {
  if (isJSONRPCErrorResponse(message)) {
    return { message: message.error.message, details: message.error };
  }
  const result = CallToolResultSchema.safeParse(message.result);
  if (!result.success || result.data.isError !== true) {
    return undefined;
  }
  const { content } = result.data;
  const text = content.find((part): part is TextContent => part.type === 'text')?.text;
  return { message: text ?? 'The tool call failed', details: content };
};

/** Outcome of a tool call: `unknown` when its client closed the request before the result. */
const getToolCallOutcome = ({
  failed,
  clientClosedRequest,
}: {
  failed: boolean;
  clientClosedRequest: boolean;
}): AUDIT_OUTCOME => {
  if (failed) {
    return AUDIT_OUTCOME.FAILURE;
  }
  return clientClosedRequest ? AUDIT_OUTCOME.UNKNOWN : AUDIT_OUTCOME.SUCCESS;
};

/** What the trace records for a call whose client closed the request before the result. */
const CLIENT_CLOSED_REQUEST = { error: 'The client closed the request before the result' };

export function registerMCPRoutes({
  router,
  coreSetup,
  getInternalServices,
  logger,
}: RouteDependencies) {
  const wrapHandler = getHandlerWrapper({ logger });

  router.versioned
    .post({
      path: MCP_SERVER_PATH,
      security: {
        authz: { requiredPrivileges: [apiPrivileges.readAgentBuilder] },
      },
      access: 'public',
      summary: 'MCP server',
      description: `> warn
> This endpoint is designed for MCP clients (Claude Desktop, Cursor, VS Code, etc.) and should not be used directly via REST APIs. Use MCP Inspector or native MCP clients instead.
To learn more about the Agent Builder MCP server, refer to the [MCP documentation](https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server).`,
      options: {
        timeout: {
          idleSocket: AGENT_SOCKET_TIMEOUT_MS,
        },
        tags: ['mcp', 'oas-tag:agent builder', 'security:acceptUiamOAuth'],
        xsrfRequired: false,
        availability: {
          since: '9.2.0',
        },
      },
    })
    .addVersion(
      {
        version: '2023-10-31',
        validate: {
          request: {
            body: schema.object(
              {},
              {
                unknowns: 'allow',
                meta: { description: 'JSON-RPC 2.0 request payload for MCP server communication.' },
              }
            ),
            query: schema.object({
              namespace: schema.maybe(
                schema.string({
                  meta: {
                    description:
                      'Comma-separated list of namespaces to filter tools. Only tools matching the specified namespaces will be returned.',
                  },
                })
              ),
            }),
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/mcp_initialize.yaml'),
        },
      },
      wrapHandler(async (ctx, request, response) => {
        let transport: KibanaMcpHttpTransport | undefined;
        let server: McpServer | undefined;

        const { tools: toolService, spaces, auditLogService } = getInternalServices();

        const isToolCall = isToolCallRequest(request.body);
        const startTime = performance.now();
        let toolId: string | undefined;
        // Set when a tool call fails, whether the tool ran or the call was rejected before it.
        let toolCallFailure: ToolCallFailure | undefined;
        let clientClosedRequest = false;

        try {
          transport = new KibanaMcpHttpTransport({
            sessionIdGenerator: undefined,
            logger,
            onResponse: (message) => {
              if (isToolCall) {
                toolCallFailure ??= getResponseFailure(message);
              }
            },
          });

          // Instantiate new MCP server upon every request, no session persistence
          server = new McpServer(
            {
              name: MCP_SERVER_NAME,
              version: MCP_SERVER_VERSION,
            },
            { maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS }
          );

          const registry = await toolService.getRegistry({ request });
          const allTools = await registry.list({});
          const tools = filterToolsByNamespace(allTools, request.query.namespace).filter(
            (tool) => !tool.excludeFromMcp
          );

          const idMapping = createToolIdMappings(tools);
          const toolIdByMcpName = new Map<string, string>();

          // Expose tools scoped to the request
          for (const tool of tools) {
            const toolSchema = await tool.getSchema();
            const mcpName = idMapping.get(tool.id) ?? tool.id;
            toolIdByMcpName.set(mcpName, tool.id);
            server.registerTool(
              mcpName,
              {
                description: tool.description,
                inputSchema: toolSchema.shape,
                annotations: tool.annotations,
              },
              async (args: { [x: string]: any }) => {
                const toolResult = await registry.execute({
                  toolId: tool.id,
                  toolParams: args,
                  source: 'mcp',
                });
                // The client gets these as a regular result, so the call is recorded as failed here.
                const { results } = toolResult;
                if (results?.length && results.every(isErrorResult)) {
                  toolCallFailure = { message: results[0].data.message, details: results };
                }
                return {
                  content: [{ type: 'text' as const, text: JSON.stringify(toolResult) }],
                };
              }
            );
          }

          request.events.aborted$.subscribe(async () => {
            await transport?.close().catch((error) => {
              logger.error('MCP Server: Error closing transport', { error });
            });
            await server?.close().catch((error) => {
              logger.error('MCP Server: Error closing server', { error });
            });
          });

          const mcpServer = server;
          const mcpTransport = transport;
          const handleRequest = async () => {
            await mcpServer.connect(mcpTransport);
            return await mcpTransport.handleRequest(request, response);
          };

          if (!isToolCall) {
            return await handleRequest();
          }

          const requestedToolName = getRequestedToolName(request.body);
          toolId = requestedToolName ? toolIdByMcpName.get(requestedToolName) : undefined;

          const clientClosed = new Promise<void>((resolve) => {
            request.events.aborted$.subscribe(() => {
              clientClosedRequest = true;
              resolve();
            });
          });

          // The transport never answers a request that its client closed, so the call ends there:
          // the tool may still be running, and its result is not known.
          const handleToolCall = async (): Promise<IKibanaResponse> => {
            const mcpResponse = await Promise.race([handleRequest(), clientClosed]);
            if (!mcpResponse) {
              return response.customError({
                statusCode: 499,
                body: { message: 'Client closed request' },
              });
            }
            if (mcpResponse.status >= 400) {
              toolCallFailure ??= {
                message: `The MCP request was rejected with status ${mcpResponse.status}`,
                details: { statusCode: mcpResponse.status },
              };
            }
            return mcpResponse;
          };

          const spaceId = getCurrentSpaceId({ request, spaces });
          const { uiSettings } = await ctx.core;
          const privacySettings = await loadTracingPrivacySettings({
            uiSettingsClient: uiSettings.client,
            logger,
            spaceId,
          });
          if (!privacySettings.enabled) {
            return await handleToolCall();
          }

          return await withMcpToolCallSpan({ toolId, spaceId, privacySettings }, async (span) => {
            if (!span) {
              return await handleToolCall();
            }

            // Resolved while the tool runs, so that tracing does not delay the call.
            const [{ security, elasticsearch, userProfile }] = await coreSetup.getStartServices();
            const caller = loadMcpToolCallCaller({
              request,
              security,
              esClient: elasticsearch.client.asScoped(request).asCurrentUser,
              userProfile,
              privacySettings,
              logger,
            });

            try {
              return await handleToolCall();
            } finally {
              setMcpToolCallCallerAttributes(span, await caller);
              const failure =
                toolCallFailure?.details ??
                (clientClosedRequest ? CLIENT_CLOSED_REQUEST : undefined);
              if (failure !== undefined) {
                markToolSpanAsError(span, { result: failure });
              }
            }
          });
        } catch (error) {
          toolCallFailure ??= { message: asError(error).message, details: error };
          logger.error('MCP Server: Error handling request', { error });
          try {
            await transport?.close();
          } catch (closeError) {
            logger.error('MCP Server: Error closing transport during error handling', {
              error: closeError,
            });
          }
          if (server) {
            try {
              await server.close();
            } catch (closeError) {
              logger.error('MCP Server: Error closing server during error handling', {
                error: closeError,
              });
            }
          }

          logger.error('MCP Server: Error handling request', { error });
          return response.customError({
            statusCode: 500,
            body: {
              message: `Internal server error: ${error}`,
              attributes: {
                code: ErrorCode.InternalError,
              },
            },
          });
        } finally {
          if (isToolCall) {
            auditLogService.logMcpToolCall(request, {
              toolId,
              userAgent: getUserAgent(request),
              durationMs: performance.now() - startTime,
              outcome: getToolCallOutcome({
                failed: Boolean(toolCallFailure),
                clientClosedRequest,
              }),
              errorMessage: toolCallFailure?.message,
            });
          }
        }
      })
    );

  // MCP Streamable HTTP clients open a standalone GET "listening stream" on the MCP
  // endpoint to receive server-initiated messages. Kibana doesn't register a GET here,
  // so the request falls through to the SPA catch-all (`GET /{path*}`), which still
  // authenticates and rejects the UIAM OAuth token with a 401. Clients treat a 401 on
  // that stream as an auth failure and retry the OAuth flow instead of issuing POST
  // requests. A 405, by contrast, is ignored. Shadow the catch-all with an
  // unauthenticated 405 so clients fall back to POST. (Kibana intentionally does not
  // support server-initiated SSE -- see KibanaMcpHttpTransport.)
  //
  // Non-versioned and excluded from the OAS: this is a protocol-level stub, not a
  // documented API.
  router.get(
    {
      path: MCP_SERVER_PATH,
      security: {
        authz: { enabled: false, reason: 'Returns a static 405; nothing to authorize.' },
        authc: { enabled: false, reason: 'Returns a static 405; no identity required.' },
      },
      options: { access: 'public', excludeFromOAS: true },
      validate: false,
    },
    async (ctx, request, response) =>
      response.customError({ statusCode: 405, body: { message: 'Method Not Allowed' } })
  );
}
