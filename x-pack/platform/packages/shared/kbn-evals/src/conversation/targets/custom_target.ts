/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  ConversationMode,
  ConversationTarget,
  ConversationTurnRequest,
  ConversationTurnResult,
  StartConversationParams,
} from './types';

/** A turn's reply, or the failure that left it without one. */
export type CustomTurnResult = Partial<ConversationTurnResult> &
  ({ reply: string } | { status: 'failed' | 'aborted'; error: string });

export interface CustomTargetOptions {
  name: string;
  /** Defaults to `live`. In `fixed_history` mode, `sendTurn` must answer against the reference replies in `history`. */
  mode?: ConversationMode;
  /** Called once per conversation; the returned id is recorded in the transcript. */
  start?: (params: StartConversationParams) => Promise<{ targetConversationId?: string } | void>;
  sendTurn: (
    request: ConversationTurnRequest & StartConversationParams & { targetConversationId?: string }
  ) => Promise<CustomTurnResult>;
}

/** Wraps an external agent, or any system the built-in targets don't cover, as a target. */
export const customTarget = ({
  name,
  mode = 'live',
  start,
  sendTurn,
}: CustomTargetOptions): ConversationTarget => ({
  name,
  mode,
  startConversation: async (params) => {
    const started = await start?.(params);
    const targetConversationId = started ? started.targetConversationId : undefined;
    return {
      targetConversationId,
      sendTurn: async (request) => {
        const result = await sendTurn({ ...request, ...params, targetConversationId });
        return {
          status: 'completed',
          steps: [],
          traceIds: [],
          prompts: [],
          ...result,
        };
      },
    };
  },
});
