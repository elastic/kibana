/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable } from 'rxjs';
import { filter, map, Subscription, switchMap, take } from 'rxjs';
import type { ActiveConversation, BrowserChatEvent } from '@kbn/agent-builder-browser';
import { isRoundCompleteEvent, isToolUiEvent } from '@kbn/agent-builder-common';
import { WORKFLOW_YAML_CHANGED_EVENT } from '@kbn/workflows/common/constants';

/**
 * How an agent round ended: with a proposed workflow change, without one, or without a
 * word from the agent (the chat was closed, its stream failed or it took too long).
 */
export type AgentRoundOutcome = 'proposal' | 'completed' | 'ended';

/** Gives up waiting, so a round that never reports back cannot leave a progress bar running. */
const ROUND_TIMEOUT_MS = 5 * 60 * 1000;

export interface WatchAgentRoundParams {
  activeConversation$: Observable<ActiveConversation | null>;
  getChatEvents$: (conversationId: string) => Observable<BrowserChatEvent>;
  /**
   * The conversation that was open when the round was asked for. The binding still holds it
   * until the new conversation takes over, and its events are not this round's.
   */
  previousConversationId: string | undefined;
  /** Called once, with the first outcome. */
  onSettled: (outcome: AgentRoundOutcome) => void;
}

/**
 * Reports when the agent round asked for in a new conversation settles. Follows the first
 * conversation that is not `previousConversationId`.
 */
export const watchAgentRound = ({
  activeConversation$,
  getChatEvents$,
  previousConversationId,
  onSettled,
}: WatchAgentRoundParams): { end: () => void } => {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const subscription = new Subscription();

  const settle = (outcome: AgentRoundOutcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    subscription.unsubscribe();
    onSettled(outcome);
  };

  // Adding to a subscription that settling already closed unsubscribes it at once.
  subscription.add(
    activeConversation$
      .pipe(
        map((conversation) => conversation?.id),
        filter((id): id is string => id !== undefined && id !== previousConversationId),
        take(1),
        switchMap((id) => getChatEvents$(id))
      )
      .subscribe({
        next: (event) => {
          if (isToolUiEvent(event, WORKFLOW_YAML_CHANGED_EVENT)) settle('proposal');
          else if (isRoundCompleteEvent(event)) settle('completed');
        },
        error: () => settle('ended'),
        complete: () => settle('ended'),
      })
  );
  if (!settled) timer = setTimeout(() => settle('ended'), ROUND_TIMEOUT_MS);

  return { end: () => settle('ended') };
};
