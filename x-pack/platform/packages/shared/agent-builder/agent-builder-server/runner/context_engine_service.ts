/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ForgetSessionMemoryResult,
  RecallResult,
  RememberSessionMemoryResponse,
} from '@kbn/context-engine-common';

/**
 * Runtime service to reach Context Engine during agent execution, as the current user.
 */
export interface ContextEngineService {
  /**
   * Whether the Context Engine plugin is installed. When false, the other methods throw.
   */
  isAvailable(): boolean;
  /**
   * Searches the given AI Indices and the current user's saved memories for context that answers
   * the query. AI Index results come first, then memories, each most relevant first.
   * Rejects with an error whose message is safe to show to the model.
   */
  recall(params: { query: string; aiIndexIds: string[] }): Promise<RecallResult[]>;
  /** Saves a memory for the session and AI Indices, or replaces the one with the given `id`. */
  remember(params: {
    sessionId: string;
    content: string;
    aiIndexIds: string[];
    id?: string;
  }): Promise<RememberSessionMemoryResponse>;
  /** Forgets the memories with the given ids. */
  forget(params: { ids: string[] }): Promise<ForgetSessionMemoryResult[]>;
}
