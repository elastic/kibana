/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Span } from '@opentelemetry/api';
import { SpanKind } from '@opentelemetry/api';
import { GenAISemanticConventions, withActiveInferenceSpan } from '@kbn/inference-tracing';
import { withAgentBuilderContext } from './agent_builder_context';
import { MCP_METHOD_NAME_ATTR, MCP_TOOL_CALL_METHOD } from './attributes';
import type { TracingPrivacySettings } from './privacy_settings';

interface WithMcpToolCallSpanOptions {
  /** ID of the called tool, left out when the call names a tool the server does not expose. */
  toolId: string | undefined;
  spaceId: string;
  privacySettings: TracingPrivacySettings;
}

/**
 * Runs an MCP `tools/call` request inside the root span of its own Agent Builder trace.
 *
 * The span carries no GenAI operation name, so readers that select agent runs or tool executions
 * by operation do not pick it up; the `execute_tool` span of the call is its child.
 */
export const withMcpToolCallSpan = <T>(
  { toolId, spaceId, privacySettings }: WithMcpToolCallSpanOptions,
  cb: (span?: Span) => Promise<T>
): Promise<T> =>
  withAgentBuilderContext(
    () =>
      withActiveInferenceSpan(
        toolId ? `${MCP_TOOL_CALL_METHOD} ${toolId}` : MCP_TOOL_CALL_METHOD,
        {
          kind: SpanKind.SERVER,
          attributes: {
            [MCP_METHOD_NAME_ATTR]: MCP_TOOL_CALL_METHOD,
            [GenAISemanticConventions.GenAIToolName]: toolId,
          },
        },
        cb
      ),
    { spaceId, privacySettings }
  );
