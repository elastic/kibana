/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunKey, TranscriptTurn } from '@kbn/evals-common';
import type { AgentPrompt } from './targets/types';

/** The next user message and its stable turn id. */
export interface UserTurn {
  id: string;
  message: string;
}

/**
 * What a user policy sees. It never includes expected answers or reference replies, so a
 * reactive policy can't steer the agent towards the answer.
 */
export interface UserPolicyContext {
  runKey: RunKey;
  conversationId: string;
  /** Turns already sent in this conversation, with what the agent did. */
  history: TranscriptTurn[];
  /** Prompts the agent is waiting on after the last turn. */
  pendingPrompts: AgentPrompt[];
  /** The conversation's scripted messages from the example, without reference replies. */
  scriptedTurns: UserTurn[];
}

export interface UserPolicy {
  readonly name: string;
  /** Returns the next user turn, or undefined to end the conversation. */
  nextTurn(context: UserPolicyContext): Promise<UserTurn | undefined> | UserTurn | undefined;
}

/** Sends the example's scripted messages in order. */
export const scripted = (): UserPolicy => ({
  name: 'scripted',
  nextTurn: ({ history, scriptedTurns }) => scriptedTurns[history.length],
});

/**
 * Chooses the next message from what the agent did, and can look at the agent's state
 * through the suite's own clients. The returned turn ids must be stable across runs, since
 * scores are keyed by them.
 */
export const reactive = (
  nextTurn: UserPolicy['nextTurn'],
  { name = 'reactive' }: { name?: string } = {}
): UserPolicy => ({ name, nextTurn });
