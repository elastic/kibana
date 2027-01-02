/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@kbn/scout-oblt/api';
import { tags } from '@kbn/scout-oblt';
import type { ApiServicesFixture } from '@kbn/scout-oblt';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import {
  apiTest,
  createInvestigationConversation,
  decideProposal,
  deleteConversation,
  deleteProposalsOfConversations,
  getConversationOwner,
  getProposalRecord,
  PROPOSAL_DECIDER_ROLE,
  proposeTodo,
  reopenProposal,
  waitForDecidedEvents,
} from '../fixtures';

const setNightshiftEnabled = (apiServices: ApiServicesFixture, enabled: boolean | null) =>
  apiServices.core.settings({ 'feature_flags.overrides': { [NIGHTSHIFT_ENABLED_FLAG]: enabled } });

/**
 * A decision on a proposed action in a Nightshift investigation is noted in its chat, because
 * Nightshift opts its investigation agent's conversations in. The proposals are created and
 * decided through the gate workflow, as the investigator's are; no agent runs.
 */
apiTest.describe(
  'Proposed action decisions in a Nightshift investigation chat',
  // Investigations need the agentic investigations plugin, which is not enabled on serverless yet.
  { tag: tags.stateful.classic },
  () => {
    const conversationIds: string[] = [];
    let cookieHeader: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth, apiServices, config }) => {
      // The investigation agent is available only with `nightshift.enabled` on. The config set
      // turns it on, but suites that toggle it at runtime reset the override.
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, true);
      }
      ({ cookieHeader } = await samlAuth.asInteractiveUser(PROPOSAL_DECIDER_ROLE));
    });

    // Deleting a conversation keeps its decided proposals as history, so they are deleted too.
    apiTest.afterAll(async ({ apiClient, apiServices, config, esClient }) => {
      for (const conversationId of conversationIds) {
        await deleteConversation(apiClient, cookieHeader, conversationId);
      }
      await deleteProposalsOfConversations(esClient, conversationIds);
      if (!config.isCloud) {
        await setNightshiftEnabled(apiServices, null);
      }
    });

    const newInvestigation = async (
      apiClient: Parameters<typeof createInvestigationConversation>[0]
    ): Promise<string> => {
      const conversationId = randomUUID();
      const created = await createInvestigationConversation(
        apiClient,
        cookieHeader,
        conversationId
      );
      expect(created).toHaveStatusCode(200);
      conversationIds.push(conversationId);
      return conversationId;
    };

    // The note follows the conversation's agent, so the origin the agent gave it does not matter.
    apiTest(
      'applying a to-do notes it, attributed to who applied it, whatever its origin',
      async ({ apiClient }) => {
        const conversationId = await newInvestigation(apiClient);
        const proposalId = await proposeTodo(apiClient, cookieHeader, conversationId, {
          title: 'Check flagd config history',
          origin: 'agent_builder',
        });

        await decideProposal(apiClient, cookieHeader, conversationId, proposalId, {
          approve: true,
        });

        const [entry] = await waitForDecidedEvents(apiClient, cookieHeader, conversationId, 1);
        // Only what the conversation already shows: who decided and why stay on the proposal.
        expect(entry.data).toStrictEqual({
          proposalId,
          title: 'Check flagd config history',
          outcome: 'applied',
        });
      }
    );

    // The gate resolves an answer in a child run as whoever answered, so that person writes the
    // note, in a public investigation they did not start.
    apiTest(
      "notes a decision made by someone other than the investigation's owner, as that person",
      async ({ apiClient, samlAuth }) => {
        const conversationId = await newInvestigation(apiClient);
        const proposalId = await proposeTodo(apiClient, cookieHeader, conversationId, {
          title: 'Page the database on-call on every failover',
          origin: 'nightshift',
        });
        const other = await samlAuth.asInteractiveUser('admin');

        await decideProposal(apiClient, other.cookieHeader, conversationId, proposalId, {
          approve: true,
        });

        const [entry] = await waitForDecidedEvents(apiClient, cookieHeader, conversationId, 1);
        const owner = await getConversationOwner(apiClient, cookieHeader, conversationId);
        expect(entry.data).toMatchObject({ proposalId, outcome: 'applied' });
        expect(entry.actor.username).toBeDefined();
        expect(entry.actor.username).not.toBe(owner);
      }
    );

    apiTest('declining notes it, leaving the reason on the proposal', async ({ apiClient }) => {
      const conversationId = await newInvestigation(apiClient);
      const proposalId = await proposeTodo(apiClient, cookieHeader, conversationId, {
        title: 'Raise the memory limit',
        origin: 'nightshift',
      });

      await decideProposal(apiClient, cookieHeader, conversationId, proposalId, {
        approve: false,
        dismissReason: 'handled_elsewhere',
        rationale: 'The platform team is resizing it',
      });

      const [entry] = await waitForDecidedEvents(apiClient, cookieHeader, conversationId, 1);
      expect(entry.data).toStrictEqual({
        proposalId,
        title: 'Raise the memory limit',
        outcome: 'declined',
      });
      // The chat and the agent read the reason from here, behind the proposal read check.
      expect(await getProposalRecord(apiClient, cookieHeader, proposalId)).toMatchObject({
        decision: 'dismissed',
        dismissReason: 'handled_elsewhere',
        rationale: 'The platform team is resizing it',
      });
    });

    // `reopen` writes its note itself, not through the decision write the other paths share.
    apiTest(
      'marking an applied to-do as not applied notes it after the applied note',
      async ({ apiClient }) => {
        const conversationId = await newInvestigation(apiClient);
        const proposalId = await proposeTodo(apiClient, cookieHeader, conversationId, {
          title: 'Restart the cache pool',
          origin: 'nightshift',
        });
        await decideProposal(apiClient, cookieHeader, conversationId, proposalId, {
          approve: true,
        });

        const reopened = await reopenProposal(apiClient, cookieHeader, proposalId);
        expect(reopened).toHaveStatusCode(200);

        const entries = await waitForDecidedEvents(apiClient, cookieHeader, conversationId, 2);
        expect(entries.map(({ data }) => data.outcome)).toStrictEqual(['applied', 'reopened']);
        expect(entries[1].data).toMatchObject({ proposalId, title: 'Restart the cache pool' });
      }
    );
  }
);
