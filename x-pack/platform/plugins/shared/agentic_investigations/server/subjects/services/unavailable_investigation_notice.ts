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
  'agentic-investigations-unavailable-investigation-notice';

export const UNAVAILABLE_INVESTIGATION_NOTICE =
  'This Slack thread was linked to an investigation that was deleted or is not available to this ' +
  'user. Start your reply by briefly telling the user that, then help with their message using ' +
  "the thread's context.";

/**
 * Tells the agent, on the first turn of a conversation opened from a Slack thread whose
 * investigation the caller cannot continue (deleted, not shared, or its agent unavailable), to say
 * so before answering. Agent Builder opens that conversation when it skips the thread's claim.
 */
export const createUnavailableInvestigationNotice = ({
  getSubjectsService,
  getConversationClient,
}: {
  getSubjectsService: () => SubjectsService;
  getConversationClient: (request: KibanaRequest) => Promise<ConversationPublicClient>;
}): CycleHookDefinition => ({
  id: UNAVAILABLE_INVESTIGATION_NOTICE_HOOK_ID,
  when: 'first',
  getHandler: async (execution) => {
    if (!isFirstTurn(execution)) {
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

const isFirstTurn = ({ conversation, execution }: CycleHookExecutionContext): boolean =>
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
  const conversationId = conversation.id;
  if (!conversationId) {
    return false;
  }

  const conversationClient = await getConversationClient(request);
  // A get, not a search: the conversation was only just created.
  const { origin } = await conversationClient.get(conversationId);
  if (!origin) {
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
    await conversationClient.get(holder);
    return false;
  } catch (error) {
    if (isConversationNotFoundError(error)) {
      return true;
    }
    throw error;
  }
};
