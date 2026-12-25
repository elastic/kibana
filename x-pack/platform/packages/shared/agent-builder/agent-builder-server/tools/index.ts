/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  BuiltinToolDefinition,
  DynamicSchemaBuiltinToolDefinition,
  StaticToolRegistration,
  StaticEsqlTool,
  StaticWorkflowTool,
  StaticIndexSearchTool,
  ToolAvailabilityContext,
  ToolAvailabilityHandler,
  ToolAvailabilityResult,
  ToolAvailabilityConfig,
  ToolSchemaContext,
  ToolReturnSummarizerFn,
  BuiltInToolConfirmationPolicy,
  BuiltInToolConfirmationContext,
  McpToolAnnotations,
  InternalBuiltinToolDefinition,
} from './builtin';
export {
  type ToolHandlerFn,
  type ToolHandlerReturn,
  type ToolHandlerContext,
  type ToolHandlerCallContext,
  type ToolHandlerResult,
  type ToolHandlerPromptReturn,
  type ToolHandlerStandardReturn,
  isToolHandlerInterruptReturn,
  isToolHandlerStandardReturn,
} from './handler';
export {
  getToolResultId,
  createErrorResult,
  createNonInteractiveDeclinedResult,
  createOtherResult,
  createTextResult,
  isToolResultId,
} from './utils';
export { describeSchema, formatSchemaForLlm } from './schema_utils';
export { getToolRunContext } from './tool_run_context';
export type {
  InternalToolDefinition,
  InternalToolAvailabilityHandler,
  ToolTimeoutOverride,
  ToolTimeoutOverrideHandler,
} from './internal';
export type { ToolRegistry, ToolListParams, ToolCreateParams, ToolUpdateParams } from './registry';
