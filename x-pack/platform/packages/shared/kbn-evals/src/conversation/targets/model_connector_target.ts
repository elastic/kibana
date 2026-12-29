/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MessageRole, type BoundInferenceClient, type Message } from '@kbn/inference-common';
import { getCurrentTraceId } from '../../utils/tracing';
import type {
  ConversationHistoryTurn,
  ConversationMode,
  ConversationSession,
  ConversationTarget,
  ConversationTurnRequest,
  ConversationTurnResult,
} from './types';

export interface ModelConnectorTargetOptions {
  inferenceClient: BoundInferenceClient;
  /** Defaults to `live`. */
  mode?: ConversationMode;
  system?: string;
}

const getHistoryReply = (turn: ConversationHistoryTurn, mode: ConversationMode): string => {
  if (mode === 'live') {
    return turn.reply ?? '';
  }
  if (turn.referenceReply === undefined) {
    throw new Error(`Fixed-history mode needs a reference_reply for turn "${turn.turnId}"`);
  }
  return turn.referenceReply;
};

/**
 * Runs conversations against a model connector. The framework owns the message history, so
 * both `live` and `fixed_history` modes are available.
 */
export const modelConnectorTarget = ({
  inferenceClient,
  mode = 'live',
  system,
}: ModelConnectorTargetOptions): ConversationTarget => {
  const sendTurn = async ({
    message,
    history,
    signal,
  }: ConversationTurnRequest): Promise<ConversationTurnResult> => {
    const messages: Message[] = [
      ...history.flatMap((turn): Message[] => [
        { role: MessageRole.User, content: turn.message },
        { role: MessageRole.Assistant, content: getHistoryReply(turn, mode) },
      ]),
      { role: MessageRole.User, content: message },
    ];

    const traceId = getCurrentTraceId();
    const turn = { steps: [], traceIds: traceId ? [traceId] : [], prompts: [] };

    let response;
    try {
      response = await inferenceClient.chatComplete({
        ...(system ? { system } : {}),
        messages,
        abortSignal: signal,
      });
    } catch (error) {
      // Returned rather than thrown, so the turn keeps the trace of the failed call.
      return {
        ...turn,
        status: signal.aborted ? 'aborted' : 'failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }

    return {
      ...turn,
      status: 'completed',
      reply: response.content,
      ...(response.tokens
        ? {
            usage: {
              inputTokens: response.tokens.prompt,
              outputTokens: response.tokens.completion,
              cachedInputTokens: response.tokens.cached,
            },
          }
        : {}),
    };
  };

  return {
    name: 'model-connector',
    mode,
    startConversation: async (): Promise<ConversationSession> => ({ sendTurn }),
  };
};
