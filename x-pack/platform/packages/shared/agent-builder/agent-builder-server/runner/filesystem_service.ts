/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IFileSystem } from 'just-bash';

export interface ExternalWorkspaceEntry {
  name: string;
  type: 'file' | 'directory';
  children?: ExternalWorkspaceEntry[];
}

/**
 * External filesystem backing an agent's workspace (e.g. a remote sandbox pod).
 * When provided by an agent type, Agent Builder skips mounting its built-in ES
 * `/workspace` volume and routes non-store paths (anything outside `/tool_calls`
 * and `/skills`) directly to this backend.
 */
export interface ExternalWorkspaceFs {
  readFile(path: string, opts?: { toolCallId?: string }): Promise<string>;
  listFiles(
    path: string,
    depth: number,
    opts?: { toolCallId?: string }
  ): Promise<ExternalWorkspaceEntry[]>;
}

/**
 * Public contract for the agent's unified virtual filesystem service.
 */
export interface IFilesystemService {
  /**
   * Returns the unified `IFileSystem` shared between `read_file` and `bash`.
   * The contract is just-bash's `IFileSystem` — POSIX-like, byte-level.
   */
  getFilesystem(): IFileSystem;

  /**
   * Optional external workspace filesystem when the agent runs against a remote
   * sandbox rather than Agent Builder's built-in ES-backed `/workspace`.
   */
  getExternalWorkspaceFs?(): ExternalWorkspaceFs | undefined;

  /**
   * Persist any filesystem state that needs to survive across rounds (today:
   * the `/workspace` mount to ES). No-op when nothing changed. Called at the
   * end of each agent round.
   */
  flush(): Promise<void>;
}
