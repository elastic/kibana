/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TranscriptTurn } from '@kbn/evals-common';

export interface TranscriptMessage {
  role: 'user' | 'assistant';
  message: string;
}

/** The user messages and agent replies of transcript turns, in order. */
export const toMessages = (
  turns: ReadonlyArray<Pick<TranscriptTurn, 'message' | 'reply'>>
): TranscriptMessage[] =>
  turns.flatMap(({ message, reply }): TranscriptMessage[] => [
    { role: 'user', message },
    ...(reply !== undefined ? [{ role: 'assistant' as const, message: reply }] : []),
  ]);
