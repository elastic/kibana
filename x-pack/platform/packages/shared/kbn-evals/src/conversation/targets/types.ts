/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunKey, TranscriptTurnStatus } from '@kbn/evals-common';

/**
 * How earlier turns are shown to the target. `live` uses the agent's own replies.
 * `fixed_history` uses each earlier turn's reference reply, so a per-turn expected answer
 * stays valid when the agent's earlier replies vary.
 */
export type ConversationMode = 'live' | 'fixed_history';

/** A question the agent asked the user, such as a confirmation or an `ask_user_question`. */
export interface AgentPrompt {
  id: string;
  type: 'confirmation' | 'authorization' | 'ask_user_question' | (string & {});
  questions?: Array<{ question?: string; options?: Array<{ label?: string }> }>;
  [key: string]: unknown;
}

/** An earlier turn of the same conversation. */
export interface ConversationHistoryTurn {
  turnId: string;
  message: string;
  /** The agent's reply. */
  reply?: string;
  /** The dataset's reference reply, used in fixed-history mode. */
  referenceReply?: string;
}

export interface ConversationTurnRequest {
  turnId: string;
  /** The user message. Also the answer text when the turn answers the agent's prompts. */
  message: string;
  /** Answers to the prompts the agent asked in the previous turn, keyed by prompt id. */
  promptResponses?: Record<string, unknown>;
  /** Earlier turns of this conversation, in order. */
  history: ConversationHistoryTurn[];
  /** Aborted when the turn passes its deadline. */
  signal: AbortSignal;
}

export interface ConversationTurnUsage {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

export interface ConversationTurnResult {
  status: TranscriptTurnStatus;
  reply?: string;
  steps: Array<Record<string, unknown>>;
  /** Traces recorded for the turn, in order. */
  traceIds: string[];
  /** Prompts the agent is waiting on; the next scripted message answers them. */
  prompts: AgentPrompt[];
  usage?: ConversationTurnUsage;
  /** Why the turn failed or was aborted. */
  error?: string;
  metadata?: Record<string, unknown>;
}

/** One conversation with the target. */
export interface ConversationSession {
  /** The id the target gave the conversation, such as an Agent Builder conversation id. */
  readonly targetConversationId?: string;
  sendTurn(request: ConversationTurnRequest): Promise<ConversationTurnResult>;
}

export interface StartConversationParams {
  runKey: RunKey;
  /** The example's conversation id. */
  conversationId: string;
}

/** The system under evaluation, such as an Agent Builder agent or a model connector. */
export interface ConversationTarget {
  readonly name: string;
  readonly mode: ConversationMode;
  startConversation(params: StartConversationParams): Promise<ConversationSession>;
}
