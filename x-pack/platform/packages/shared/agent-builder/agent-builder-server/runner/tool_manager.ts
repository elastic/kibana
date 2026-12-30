/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StructuredTool } from '@langchain/core/tools';
import type { BrowserApiToolMetadata, ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import type { Logger } from '@kbn/logging';
import type { ToolReturnSummarizerFn } from '../tools/builtin';
import type { AgentEventEmitterFn, ExecutableTool } from '..';

export type ToolName = string;

export type ExecutableToolWithOrigin = ExecutableTool & { origin: ToolOrigin };
export type BrowserToolWithOrigin = BrowserApiToolMetadata & { origin: ToolOrigin };

export enum ToolManagerToolType {
  executable = 'executable',
  browser = 'browser',
}

export interface ExecutableToolInput {
  type: ToolManagerToolType.executable;
  tools: ExecutableToolWithOrigin | ExecutableToolWithOrigin[];
  logger: Logger;
}

export interface BrowserToolInput {
  type: ToolManagerToolType.browser;
  tools: BrowserToolWithOrigin | BrowserToolWithOrigin[];
}

/** What provides a dynamic tool: the active attachments, or the skills the agent loaded. */
export type DynamicToolSource = 'attachments' | 'skills';

/** A registered dynamic tool, with the source that provides it. */
export type DynamicTool = ExecutableToolWithOrigin & { source?: DynamicToolSource };

/**
 * The dynamic tools a source provides now, replacing the ones it provided before. Dynamic tools
 * are reachable only through the `execute_dynamic_tool` meta-tool. They are not bound to the
 * model, so `list()` does not include them; their definitions are written into the transcript
 * instead.
 */
export interface SyncDynamicToolsInput {
  source: DynamicToolSource;
  tools: ExecutableToolWithOrigin[];
  logger?: Logger;
}

export type AddToolInput = ExecutableToolInput | BrowserToolInput;

/**
 * Interface for managing tools in the agent system.
 * Natively bound tools are fixed for the run; dynamic tools are reachable only through the
 * `execute_dynamic_tool` meta-tool, so adding one leaves the bound tool list unchanged.
 */
export interface ToolManager {
  /**
   * Sets the event emitter to use for all tools added to this manager.
   * Should be called once per run before adding tools.
   */
  setEventEmitter(eventEmitter: AgentEventEmitterFn): void;

  /**
   * Sets the token budget used by the tool-result length guardrail for tools that
   * don't define their own `maxResultTokens` override.
   * Should be called once per run before adding tools (else will use default value);
   */
  setMaxToolResultTokens(maxTokens: number): void;

  /**
   * Adds tools to the tool manager, bound natively to the model.
   * Supports executable tools and browser API tools. Dynamic tools are registered with
   * `syncDynamicTools`.
   * @param input - The tool input configuration (executable or browser)
   */
  addTools(input: AddToolInput): Promise<void>;

  /**
   * Lists the tools bound to the model (not the dynamic tools).
   * @returns an array of the natively bound tools
   */
  list(): StructuredTool[];

  /**
   * Gets the tool id mapping.
   * Maps LangChain tool names to internal tool IDs.
   * @returns the tool id mapping
   */
  getToolIdMapping(): Map<string, string>;

  /**
   * The internal id behind a model-facing tool name: the natively bound tool mapped to it, else
   * the dynamic tool whose sanitized id is the name, else the name as given (an internal id).
   */
  resolveToolId(toolName: string): string;

  getToolMeta(toolId: string): { origin: ToolOrigin | undefined; type: ToolType | undefined };

  /**
   * Returns the resolved executable tool for the given internal id, or `undefined`
   * if no such tool was registered for this run. Use with `Runner.runInternalTool`
   * to dispatch a tool from outside the LangChain graph (e.g. `exec_tool` in bash)
   * while still going through the standard hooks/telemetry pipeline.
   * Resolves natively bound tools first, then dynamic tools.
   */
  getExecutable(toolId: string): ExecutableTool | undefined;

  /**
   * Whether a tool was added under the given internal id with an `executable` input, so is bound
   * natively: the model calls it directly. False for dynamic tools and unknown ids.
   */
  hasExecutableTool(toolId: string): boolean;

  /**
   * Returns the dynamic tool registered under the given internal id, or `undefined` for natively
   * bound and unknown ids. For an id two sources provide, the tool of the source that synced it
   * last.
   */
  getDynamicTool(toolId: string): DynamicTool | undefined;

  /**
   * Whether a dynamic tool is registered under the given internal id. False for natively bound
   * and unknown ids.
   */
  hasDynamicTool(toolId: string): boolean;

  /**
   * Lists the dynamic tools, one per id.
   */
  listDynamicTools(): DynamicTool[];

  /**
   * Makes the dynamic tools of a source the given ones: registers them, and removes the ones the
   * source registered before and no longer provides. Ids already bound natively are skipped, as
   * the model calls those directly. Tools of other sources stay: an id another source provides
   * too stays registered, with the tool of the source that synced it last.
   */
  syncDynamicTools(input: SyncDynamicToolsInput): void;

  /**
   * Gets the summarizer function for a tool by its internal tool ID.
   * Returns undefined if the tool is not found or has no summarizer.
   */
  getSummarizer(toolId: string): ToolReturnSummarizerFn | undefined;
}
