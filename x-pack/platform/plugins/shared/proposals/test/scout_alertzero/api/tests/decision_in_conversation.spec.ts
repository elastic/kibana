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
  dismissProposal,
  getConversation,
  PROPOSALS_IN_CHAT_ROLE,
  reopenProposal,
  seedProposal,
} from '../fixtures';

interface StoredEvent {
  type: string;
  actor: { username?: string };
  data: Record<string, unknown>;
}

const decidedEvents = (conversation: { events?: StoredEvent[] }): StoredEvent[] =>
  (conversation.events ?? []).filter(({ type }) => type === PROPOSAL_DECIDED_EVENT_TYPE);

apiTest.describe(
  'A decision on a proposed action is noted in its conversation',
  // Same server config as the rest of this suite.
  { tag: ['@local-stateful-classic'] },
  () => {
    const conversationIds: string[] = [];
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser(PROPOSALS_IN_CHAT_ROLE));
    });

    // Deleting a conversation deletes its proposals with it.
    apiTest.afterAll(async ({ apiClient }) => {
      for (const conversationId of conversationIds) {
        await deleteConversation(apiClient, cookieHeader, conversationId);
      }
    });

    const seedTodoInConversation = async (
      apiClient: Parameters<typeof createConversation>[0],
      esClient: Parameters<typeof seedProposal>[0],
      title: string,
      origin: 'nightshift' | 'alertzero' = 'nightshift'
    ): Promise<{ conversationId: string; proposalId: string }> => {
      const conversationId = randomUUID();
      const created = await createConversation(apiClient, cookieHeader, conversationId);
      expect(created).toHaveStatusCode(200);
      conversationIds.push(conversationId);
      const { id: proposalId } = await seedProposal(esClient, {
        existingConversationId: conversationId,
        todo: true,
        title,
        origin,
      });
      return { conversationId, proposalId };
    };

    apiTest(
      'marking a to-do as applied notes it, attributed to who applied it',
      async ({ apiClient, esClient }) => {
        const { conversationId, proposalId } = await seedTodoInConversation(
          apiClient,
          esClient,
          'Roll back edge-proxy'
        );

        expect(await approveProposal(apiClient, cookieHeader, proposalId)).toHaveStatusCode(200);

        const conversation = await getConversation(apiClient, cookieHeader, conversationId);
        expect(conversation).toHaveStatusCode(200);
        const events = decidedEvents(conversation.body);
        expect(events).toHaveLength(1);
        const [{ actor, data }] = events;
        expect(data).toMatchObject({
          proposalId,
          title: 'Roll back edge-proxy',
          outcome: 'applied',
          decisionMode: 'manual',
        });
        // The decider is stored in the payload, and here is also the event's author.
        expect((data.decidedBy as { username?: string }).username).toBe(actor.username);
      }
    );

    apiTest('declining notes it with the reason and rationale', async ({ apiClient, esClient }) => {
      const { conversationId, proposalId } = await seedTodoInConversation(
        apiClient,
        esClient,
        'Raise the memory limit'
      );

      expect(
        await dismissProposal(apiClient, cookieHeader, proposalId, {
          dismissReason: 'handled_elsewhere',
          rationale: 'The platform team is resizing it',
        })
      ).toHaveStatusCode(200);

      const conversation = await getConversation(apiClient, cookieHeader, conversationId);
      const [{ data }] = decidedEvents(conversation.body);
      expect(data).toMatchObject({
        proposalId,
        outcome: 'declined',
        dismissReason: 'handled_elsewhere',
        rationale: 'The platform team is resizing it',
      });
    });

    // `reopen` writes its note itself, not through the decision write the other paths share.
    apiTest(
      'marking an applied to-do as not applied notes it after the applied note',
      async ({ apiClient, esClient }) => {
        const { conversationId, proposalId } = await seedTodoInConversation(
          apiClient,
          esClient,
          'Restart the cache pool'
        );
        expect(await approveProposal(apiClient, cookieHeader, proposalId)).toHaveStatusCode(200);

        const reopened = await reopenProposal(apiClient, cookieHeader, proposalId);
        expect(reopened).toHaveStatusCode(200);
        expect(reopened.body.conversationId).toBe(conversationId);

        const conversation = await getConversation(apiClient, cookieHeader, conversationId);
        const events = decidedEvents(conversation.body);
        expect(events.map(({ data }) => data.outcome)).toStrictEqual(['applied', 'reopened']);
        expect(events[1].data).toMatchObject({ proposalId, title: 'Restart the cache pool' });
      }
    );

    // Only a solution that opts in gets the note: Nightshift does, AlertZero does not.
    apiTest(
      'applying a to-do of an origin that did not opt in notes nothing',
      async ({ apiClient, esClient }) => {
        const { conversationId, proposalId } = await seedTodoInConversation(
          apiClient,
          esClient,
          'Tune the noisy rule',
          'alertzero'
        );

        expect(await approveProposal(apiClient, cookieHeader, proposalId)).toHaveStatusCode(200);

        const conversation = await getConversation(apiClient, cookieHeader, conversationId);
        expect(decidedEvents(conversation.body)).toHaveLength(0);
      }
    );
  }
);
