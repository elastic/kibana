/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentPrompt } from './targets/types';

export interface PromptPolicy {
  /** Approve confirmation and authorization prompts without a scripted message. Defaults to true. */
  autoConfirm?: boolean;
  /**
   * Builds the answers to the agent's prompts. `message` is the next user message when the
   * prompts include a question, else undefined. Defaults to {@link buildPromptResponses}.
   */
  answer?: (prompts: AgentPrompt[], message: string | undefined) => Record<string, unknown>;
}

const isQuestion = (prompt: AgentPrompt) => prompt.type === 'ask_user_question';

/** Whether answering the prompts needs a user message, because one of them asks a question. */
export const needsUserMessage = (prompts: AgentPrompt[]): boolean => prompts.some(isQuestion);

/**
 * Answers the agent's prompts the way a cooperative user would: questions get the user's
 * message as a free-text answer, and confirmations and authorizations are approved.
 */
export const buildPromptResponses = (
  prompts: AgentPrompt[],
  message: string | undefined
): Record<string, unknown> => {
  const responses: Record<string, unknown> = {};
  for (const prompt of prompts) {
    if (isQuestion(prompt)) {
      responses[prompt.id] = {
        answers: (prompt.questions ?? [{}]).map(() =>
          message === undefined ? { skipped: true } : { custom: message }
        ),
      };
    } else if (prompt.type === 'confirmation') {
      responses[prompt.id] = { allow: true };
    } else if (prompt.type === 'authorization') {
      responses[prompt.id] = { authorized: true };
    }
  }
  return responses;
};
