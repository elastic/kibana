/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { isConversationNotFoundError } from '@kbn/agent-builder-common';
import type {
  ConversationPublicClient,
  CycleHookDefinition,
  CycleHookExecutionContext,
} from '@kbn/agent-builder-server';
import type { SubjectsService } from './subjects_service';

export const UNAVAILABLE_INVESTIGATION_NOTICE_HOOK_ID =
  'nightshift.investigation-unavailable-notice';

export const UNAVAILABLE_INVESTIGATION_NOTICE =
  'This Slack thread was linked to an investigation that was deleted or is not available to this ' +
  'user. Start your reply by briefly telling the user that, then help with their message using ' +
  "the thread's context.";

/**
 * Tells the agent, on the first turn of a conversation opened from a Slack thread whose
 * investigation the caller cannot continue (deleted, not shared, or its agent unavailable), to say
 * so before answering. Agent Builder opens that conversation when it skips the thread's claim. Only
 * runs for `boundAgents`, the agents that answer Slack turns.
 */
export const createUnavailableInvestigationNotice = ({
  boundAgents,
  getSubjectsService,
  getConversationClient,
}: {
  boundAgents: readonly string[];
  getSubjectsService: () => SubjectsService;
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
}): CycleHookDefinition => ({
  id: UNAVAILABLE_INVESTIGATION_NOTICE_HOOK_ID,
  when: 'first',
  boundAgents,
  getHandler: async (execution) => {
    if (!isFirstSlackTurn(execution)) {
      return undefined;
    }

    try {
      const unavailable = await isClaimedByUnavailableInvestigation({
        execution,
        getSubjectsService,
        getConversationClient,
      });
      if (!unavailable) {
        return undefined;
      }
    } catch (error) {
      // The notice is best effort: the turn still answers without it.
      execution.services.logger.warn(
        `Could not check the investigation claiming the thread of conversation [${
          execution.conversation.id
        }]: ${error instanceof Error ? error.message : String(error)}`
      );
      return undefined;
    }

    return (_cycle, api) => {
      api.append({ text: UNAVAILABLE_INVESTIGATION_NOTICE });
    };
  },
});

// The origin goes first: reading `executions` copies the conversation's history.
const isFirstSlackTurn = ({ conversation, execution }: CycleHookExecutionContext): boolean =>
  conversation.origin !== undefined &&
  conversation.id !== undefined &&
  conversation.access === 'readWrite' &&
  !execution.resumed &&
  conversation.executions.length === 0;

const isClaimedByUnavailableInvestigation = async ({
  execution: { conversation, request, spaceId },
  getSubjectsService,
  getConversationClient,
}: {
  execution: CycleHookExecutionContext;
  getSubjectsService: () => SubjectsService;
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
}): Promise<boolean> => {
  const { id: conversationId, origin } = conversation;
  if (!conversationId || !origin) {
    return false;
  }

  const holder = await getSubjectsService().findClaimHolder(
    { type: 'slack_thread', id: origin.external_conversation_id },
    spaceId
  );
  if (!holder || holder === conversationId) {
    return false;
  }

  try {
    await (await getConversationClient(request)).get(holder);
    return false;
  } catch (error) {
    if (isConversationNotFoundError(error)) {
      return true;
    }
    throw error;
  }
};
