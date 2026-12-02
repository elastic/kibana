/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * One piece of context recalled from an AI Index.
 */
export interface ContextEngineRecallResult {
  id: string;
  /** Where the result came from, as `ai_index:<ai_index_id>`. */
  source: string;
  date?: string;
  content: string;
  attributes?: Record<string, unknown>;
}

/**
 * Runtime service to reach Context Engine during agent execution, as the current user.
 */
export interface ContextEngineService {
  /**
   * Whether the Context Engine plugin is installed. When false, the other methods throw.
   */
  isAvailable(): boolean;
  /**
   * Searches the given AI Indices for context that answers the query, most relevant first.
   * Rejects with an error whose message is safe to show to the model.
   */
  recall(params: { query: string; aiIndexIds: string[] }): Promise<ContextEngineRecallResult[]>;
}
