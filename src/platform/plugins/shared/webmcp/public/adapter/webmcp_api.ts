/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Local types for the browser's imperative WebMCP API, as exercised in the P0
 * probe on Chrome 156. Kept local on purpose: the API is an origin-trial draft
 * and no global augmentation should leak into other plugins.
 */

export interface WebmcpToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  untrustedContentHint?: boolean;
  debugging?: boolean;
}

export interface WebmcpExecuteOptions {
  signal: AbortSignal;
}

export interface WebmcpToolRegistration {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebmcpToolAnnotations;
  execute: (input: unknown, options: WebmcpExecuteOptions) => unknown | Promise<unknown>;
}

export interface WebmcpRegisterOptions {
  signal?: AbortSignal;
}

export interface WebmcpToolInfo {
  name: string;
  description?: string;
  annotations?: WebmcpToolAnnotations;
}

export interface ModelContext {
  registerTool: (tool: WebmcpToolRegistration, options?: WebmcpRegisterOptions) => Promise<void>;
  getTools: () => Promise<WebmcpToolInfo[]>;
  /**
   * Takes the tool object from `getTools()`, not its name: passing a string
   * throws "The provided value is not of type 'RegisteredTool'".
   */
  executeTool: (
    tool: WebmcpToolInfo,
    input: unknown,
    options?: WebmcpExecuteOptions
  ) => Promise<unknown>;
}

/** Feature detection. Returns `undefined` on browsers without the API. */
export const detectModelContext = (
  doc: unknown = globalThis.document
): ModelContext | undefined => {
  const candidate = (doc as { modelContext?: Partial<ModelContext> } | undefined)?.modelContext;
  if (
    candidate &&
    typeof candidate.registerTool === 'function' &&
    typeof candidate.getTools === 'function'
  ) {
    return candidate as ModelContext;
  }
  return undefined;
};
