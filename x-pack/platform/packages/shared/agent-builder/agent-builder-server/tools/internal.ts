/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MaybePromise } from '@kbn/utility-types';
import type { z, ZodObject } from '@kbn/zod/v4';
import type { ToolDefinition, ToolType } from '@kbn/agent-builder-common';
import type { ToolHandlerFn } from './handler';
import type {
  ToolAvailabilityContext,
  ToolAvailabilityResult,
  ToolReturnSummarizerFn,
  BuiltInToolConfirmationPolicy,
  McpToolAnnotations,
} from './builtin';
import type { LlmDescriptionHandler } from '../runner';

/**
 * Internal generic representation for a tool definition
 */
export interface InternalToolDefinition<
  TType extends ToolType = ToolType,
  TConfig extends object = {},
  TSchema extends ZodObject<any> = ZodObject<any>,
> extends ToolDefinition<TType, TConfig> {
  /**
   * When true, this tool is only available when experimental features are enabled.
   */
  experimental: boolean;
  /**
   * Check if the tool is available for the current context.
   */
  isAvailable: InternalToolAvailabilityHandler;
  /**
   * Generates the schema attached to this tool.
   */
  getSchema: () => MaybePromise<TSchema>;
  /**
   * Get the handler which can be used to execute the tool.
   */
  getHandler: () => MaybePromise<ToolHandlerFn<z.infer<TSchema>>>;
  /**
   * Optional handled to add additional instructions to the LLM
   * when specified, this will fully replace the description when converting to LLM tools.
   */
  getLlmDescription?: LlmDescriptionHandler<TConfig>;
  /**
   * Optional per-tool replacement for the `agentBuilder:toolTimeout` limit. Only consulted while
   * that limit is on; return undefined to keep the space default.
   */
  getTimeoutOverride?: ToolTimeoutOverrideHandler;
  /**
   * Optional function to summarize a tool return for conversation history.
   * When provided, this function will be called when processing conversation history
   * to replace large tool results with compact summaries.
   */
  summarizeToolReturn?: ToolReturnSummarizerFn;
  /**
   * Per-tool override of the tool-result length guardrail's token budget.
   * When set, replaces the ToolManager-wide default for this tool specifically.
   * Set to `Infinity` to fully exempt this tool's results from truncation.
   */
  maxResultTokens?: number;
  /**
   * Tool call policy to control tool call confirmation behavior
   */
  confirmation?: BuiltInToolConfirmationPolicy;
  /**
   * MCP annotations surfaced to MCP clients. Propagated from BuiltinToolDefinition.
   */
  annotations?: McpToolAnnotations;
  /**
   * When true, this tool is excluded from the MCP server's tool list but
   * remains available to 1P Agent Builder chat via the builtin tool registry.
   */
  excludeFromMcp?: boolean;
}

/** A tool-specific execution time limit and a label that names where it came from. */
export interface ToolTimeoutOverride {
  timeoutMs: number;
  label: string;
}

export type ToolTimeoutOverrideHandler = (context: {
  defaultTimeoutMs: number;
}) => MaybePromise<ToolTimeoutOverride | undefined>;

export type InternalToolAvailabilityHandler = (
  context: ToolAvailabilityContext
) => MaybePromise<ToolAvailabilityResult>;
