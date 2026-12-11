/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ModelContext, WebmcpToolRegistration } from './webmcp_api';

/**
 * The injectable boundary between the registry and the browser. The native
 * adapter is a thin pass-through; tests use `createFakeAdapter`.
 */
export interface ModelContextAdapter {
  registerTool: (tool: WebmcpToolRegistration, options: { signal: AbortSignal }) => Promise<void>;
  /** Names the browser currently lists; used by the divergence check. */
  listToolNames: () => Promise<string[]>;
}

export const createNativeAdapter = (context: ModelContext): ModelContextAdapter => ({
  registerTool: (tool, options) => context.registerTool(tool, options),
  listToolNames: async () => (await context.getTools()).map((tool) => tool.name),
});

export interface FakeAdapter extends ModelContextAdapter {
  /** Tools the fake believes are live, in registration order. */
  live: () => WebmcpToolRegistration[];
  /** Every registration attempt, including ones that were rejected. */
  attempts: () => string[];
  /** Invoke a live tool the way the browser would. */
  execute: (name: string, input: unknown, signal?: AbortSignal) => Promise<unknown>;
}

export interface FakeAdapterOptions {
  /** Reject registration of these names, to test batch rollback. */
  rejectNames?: string[];
  /** Resolve each registration on the next macrotask, to test disposal before resolution. */
  async?: boolean;
}

export const createFakeAdapter = (options: FakeAdapterOptions = {}): FakeAdapter => {
  const live = new Map<string, WebmcpToolRegistration>();
  const attempts: string[] = [];

  return {
    async registerTool(tool, { signal }) {
      attempts.push(tool.name);
      if (options.async) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (options.rejectNames?.includes(tool.name)) {
        throw new Error(`fake adapter rejected ${tool.name}`);
      }
      if (signal.aborted) {
        return;
      }
      live.set(tool.name, tool);
      signal.addEventListener(
        'abort',
        () => {
          if (live.get(tool.name) === tool) {
            live.delete(tool.name);
          }
        },
        { once: true }
      );
    },
    listToolNames: async () => [...live.keys()],
    live: () => [...live.values()],
    attempts: () => [...attempts],
    execute: (name, input, signal = new AbortController().signal) => {
      const tool = live.get(name);
      if (!tool) {
        return Promise.reject(new Error(`no live tool named ${name}`));
      }
      return Promise.resolve(tool.execute(input, { signal }));
    },
  };
};
