/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export { AgentBuilderSpanProcessor } from './agent_builder_span_processor';
export { withAgentSpan } from './with_agent_span';
export { withConverseSpan } from './with_converse_span';
export { withMcpToolCallSpan } from './with_mcp_tool_call_span';
export { loadMcpToolCallCaller, setMcpToolCallCallerAttributes } from './mcp_tool_call_caller';
export type { McpToolCallCaller } from './mcp_tool_call_caller';
export { withAgentBuilderContext, SPACE_ID_BAGGAGE_KEY } from './agent_builder_context';
export { loadTracingPrivacySettings } from './privacy_settings';
export type { TracingPrivacySettings } from './privacy_settings';
export { loadTracedUserProfile } from './traced_user_profile';
export type { TracedUserProfile } from './traced_user_profile';
export { getCurrentTraceId } from './get_current_trace_id';
export { OpikDistributedTracingSpanProcessor } from './opik_distributed_tracing';
