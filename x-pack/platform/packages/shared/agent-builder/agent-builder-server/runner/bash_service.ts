/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolScope } from './tool_scope';

export interface BashExecResult {
  stdout: string;
  stderr: string;
  exit_code: number;
  truncated?: boolean;
}

export interface BashExecOptions {
  toolScope: ToolScope;
}

/**
 * Public contract for the bash runtime.
 */
export interface IBashService {
  /**
   * Runs a command. `exec_tool` calls in the command run the tools of `toolScope`, the scope of
   * the tool call running the command.
   */
  exec(command: string, options: BashExecOptions): Promise<BashExecResult>;
  getOrCreateWorkspaceId(): string;
  getWorkspaceId(): string | undefined;
}
