/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ZodObject } from '@kbn/zod/v4';
import type { RunToolReturn } from './runner';

export interface ToolScopeExecuteParams {
  /** Internal id of the tool to run (see {@link ToolScope.resolveToolId}). */
  toolId: string;
  /** Params of the tool call, validated against the tool's schema before the tool runs. */
  toolParams: Record<string, unknown>;
}

/**
 * The tools of the current agent run that a tool implementation can call itself ("sub tool
 * calls"), e.g. a shell running a script that calls back into Agent Builder tools.
 *
 * The scope holds exactly the tools the agent can call in this run (native and dynamic), minus
 * internal tools. A call goes through the same tool pipeline as a call made by the model: hooks,
 * confirmation prompts, telemetry and the result store.
 */
export interface ToolScope {
  /**
   * Maps the name a tool is exposed under to the model to its internal id. Returns the input
   * unchanged when it is not a known tool name (e.g. when it already is an internal id).
   */
  resolveToolId(toolName: string): string;
  /**
   * Returns the params schema of a tool in the scope.
   * Throws when the tool is not part of the scope.
   */
  getSchema(toolId: string): Promise<ZodObject<any>>;
  /**
   * Runs a tool of the scope.
   * Throws when the tool is not part of the scope.
   */
  execute(params: ToolScopeExecuteParams): Promise<RunToolReturn>;
}
