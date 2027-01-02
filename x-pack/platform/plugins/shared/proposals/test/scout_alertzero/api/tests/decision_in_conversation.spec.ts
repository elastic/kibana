/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';

import { expect } from '@kbn/scout/api';
import { PROPOSAL_DECIDED_EVENT_TYPE } from '@kbn/proposals-common';
import {
  apiTest,
  approveProposal,
  createConversation,
  deleteConversation,
  deleteProposalsOfConversations,
  getConversation,
  PROPOSALS_IN_CHAT_ROLE,
  seedProposal,
} from '../fixtures';

/**
 * A decision is noted only in the conversations of an agent that opted in, which only Nightshift's
 * investigation agent does. Nightshift's own Scout suite covers the notes it gets; this one checks
 * that a conversation on any other agent gets none.
 */
apiTest.describe(
  'A decision on a proposed action is noted only where the conversation agent opted in',
  // Same server config as the rest of this suite.
  { tag: ['@local-stateful-classic'] },
  () => {
    const conversationIds: string[] = [];
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser(PROPOSALS_IN_CHAT_ROLE));
    });

    // Deleting a conversation keeps its decided proposals as history, so they are deleted too.
    apiTest.afterAll(async ({ apiClient, esClient }) => {
      for (const conversationId of conversationIds) {
        await deleteConversation(apiClient, cookieHeader, conversationId);
      }
      await deleteProposalsOfConversations(esClient, conversationIds);
    });

    apiTest(
      'applying a to-do in a conversation whose agent did not opt in notes nothing, even for a nightshift proposal',
      async ({ apiClient, esClient }) => {
        // On Agent Builder's default agent.
        const conversationId = randomUUID();
        expect(await createConversation(apiClient, cookieHeader, conversationId)).toHaveStatusCode(
          200
        );
        conversationIds.push(conversationId);
        const { id: proposalId } = await seedProposal(esClient, {
          existingConversationId: conversationId,
          todo: true,
          title: 'Tune the noisy rule',
          origin: 'nightshift',
        });

        expect(await approveProposal(apiClient, cookieHeader, proposalId)).toHaveStatusCode(200);

        const conversation = await getConversation(apiClient, cookieHeader, conversationId);
        expect(conversation).toHaveStatusCode(200);
        const events: Array<{ type: string }> = conversation.body.events ?? [];
        expect(events.filter(({ type }) => type === PROPOSAL_DECIDED_EVENT_TYPE)).toHaveLength(0);
      }
    );
  }
);
