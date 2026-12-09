/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiJsonValue } from './ki_json';

export type RecallFormat = 'json' | 'yaml';

export type RecallSessionStore = 'session_events' | 'session_memory';

export type RecallIncludeEntry = RecallSessionStore | `ai_index:${string}`;

export interface RecallRequest {
  query: string;
  /** The user to recall for. Defaults to the caller. */
  user_id?: string;
  include: RecallIncludeEntry[];
  session_ids?: string[];
  token_budget?: number;
  format?: RecallFormat;
}

export interface AiIndexRecallResult {
  id: string;
  source: `ai_index:${string}`;
  date?: string;
  content: string;
  attributes?: Record<string, KiJsonValue>;
}

export interface SessionMemoryRecallResult {
  id: string;
  session_id: string;
  source: 'session_memory';
  date: string;
  content: string;
  attributes?: Record<string, string>;
}

export type SessionEventRole = 'user' | 'assistant';

export interface SessionEventRecallResult {
  id: string;
  session_id: string;
  source: 'session_events';
  date: string;
  role: SessionEventRole;
  content: string;
}

export type RecallResult =
  | AiIndexRecallResult
  | SessionMemoryRecallResult
  | SessionEventRecallResult;

export interface RecallJsonResponse {
  results: RecallResult[];
  took_ms: number;
}

export interface RecallYamlResponse {
  context: string;
  took_ms: number;
}

export type RecallResponse = RecallJsonResponse | RecallYamlResponse;
