/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiIndexRecallResult, SessionMemoryRecallResult } from './recall';

export type ForgetItem = Pick<SessionMemoryRecallResult | AiIndexRecallResult, 'source' | 'id'>;

export type ForgetSessionMemoryResult =
  | { id: string; outcome: 'forgotten' | 'already_forgotten' | 'not_found' }
  | { id: string; outcome: 'failed'; error: string };

export type ForgetResult = ForgetItem & ForgetSessionMemoryResult;

export interface ForgetResponse {
  results: ForgetResult[];
}

export interface RememberSessionMemoryResponse {
  id: string;
}

export interface SessionMemoryExistsResponse {
  exists: boolean;
}
