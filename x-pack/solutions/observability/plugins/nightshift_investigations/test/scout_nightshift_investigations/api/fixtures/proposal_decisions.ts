/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture, ApiClientResponse, EsClient, KibanaRole } from '@kbn/scout-oblt';
import { INVESTIGATION_TEMPLATE_ID } from '@kbn/agentic-investigations-plugin/common';
import { NIGHTSHIFT_FEATURE_ID } from '@kbn/nightshift-shared';
import {
  PROPOSAL_CATEGORY_TODO,
  PROPOSAL_DECIDED_EVENT_TYPE,
  PROPOSALS_API_VERSION,
  PROPOSALS_INDEX_NAME,
  PROPOSALS_INTERNAL_URL,
  type ProposalOrigin,
} from '@kbn/proposals-common';
import { NIGHTSHIFT_INVESTIGATION_AGENT_ID } from '../../../../common';
import { COMMON_HEADERS } from './constants';
import { pollUntil, WORKFLOWS_HEADERS, WORKFLOWS_PATH } from './write_path';

/** Decides proposed actions in an investigation and reads its chat. */
export const PROPOSAL_DECIDER_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: {
        [NIGHTSHIFT_FEATURE_ID]: ['all'],
        agentBuilder: ['all'],
        // Proposals are created through the gate workflow, as the investigator's tools do.
        workflowsManagement: ['all'],
        proposals: ['all'],
      },
      spaces: ['*'],
    },
  ],
};

/** The gate workflow `proposals.create` runs (`CREATE_PROPOSAL_WORKFLOW_ID`). */
const CREATE_PROPOSAL_WORKFLOW_ID = 'system-create-proposal';
const CONVERSATIONS_PATH = 'api/agent_builder/conversations';
const AGENT_BUILDER_HEADERS = { ...COMMON_HEADERS, 'elastic-api-version': '2023-10-31' };
const PROPOSALS_HEADERS = { ...COMMON_HEADERS, 'elastic-api-version': PROPOSALS_API_VERSION };
const PROPOSALS_PATH = PROPOSALS_INTERNAL_URL.replace(/^\//, '');

export interface DecidedEvent {
  actor: { username?: string };
  data: Record<string, unknown>;
}

interface ListedProposal {
  id: string;
  title: string;
  decision?: string;
}

/**
 * Creates an investigation conversation on Nightshift's investigation agent, public like the
 * investigation workflow creates them, without running the agent.
 */
export const createInvestigationConversation = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string
): Promise<ApiClientResponse> =>
  apiClient.post(CONVERSATIONS_PATH, {
    headers: { ...AGENT_BUILDER_HEADERS, ...cookieHeader },
    body: {
      conversation_id: conversationId,
      agent_id: NIGHTSHIFT_INVESTIGATION_AGENT_ID,
      template_id: INVESTIGATION_TEMPLATE_ID,
      access_control: { access_mode: 'public' },
    },
    responseType: 'json',
  });

/** Deletes a conversation; the proposals plugin deletes its proposals with it. */
export const deleteConversation = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string
): Promise<ApiClientResponse> =>
  apiClient.delete(`${CONVERSATIONS_PATH}/${conversationId}`, {
    headers: { ...AGENT_BUILDER_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

/**
 * Deletes every proposal of the given conversations. Deleting a conversation keeps its decided
 * proposals as history, so the spec removes the ones it decided with this.
 */
export const deleteProposalsOfConversations = async (
  esClient: EsClient,
  conversationIds: readonly string[]
): Promise<void> => {
  if (conversationIds.length === 0) {
    return;
  }
  await esClient.deleteByQuery({
    index: PROPOSALS_INDEX_NAME,
    refresh: true,
    conflicts: 'proceed',
    ignore_unavailable: true,
    query: { terms: { conversationId: [...conversationIds] } },
  });
};

/** The username of the user who created a conversation. */
export const getConversationOwner = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string
): Promise<string | undefined> => {
  const response = await apiClient.get(`${CONVERSATIONS_PATH}/${conversationId}`, {
    headers: { ...AGENT_BUILDER_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  return response.body.user?.username;
};

/** The decision entries of a conversation, oldest first. */
export const getDecidedEvents = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string
): Promise<DecidedEvent[]> => {
  const response = await apiClient.get(`${CONVERSATIONS_PATH}/${conversationId}`, {
    headers: { ...AGENT_BUILDER_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  const events: Array<DecidedEvent & { type: string }> = response.body.events ?? [];
  return events.filter(({ type }) => type === PROPOSAL_DECIDED_EVENT_TYPE);
};

const listProposals = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string
): Promise<ListedProposal[]> => {
  const response = await apiClient.get(
    `${PROPOSALS_PATH}?conversationId=${conversationId}&size=100`,
    { headers: { ...PROPOSALS_HEADERS, ...cookieHeader }, responseType: 'json' }
  );
  return response.body.proposals ?? [];
};

const findProposal = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string,
  id: string
): Promise<ListedProposal | undefined> =>
  (await listProposals(apiClient, cookieHeader, conversationId)).find(
    (proposal) => proposal.id === id
  );

/**
 * Proposes a to-do in the conversation through the gate workflow, as Nightshift's investigator
 * does, and returns its id once it is listed.
 */
export const proposeTodo = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string,
  { title, origin }: { title: string; origin: ProposalOrigin }
): Promise<string> => {
  const run = await apiClient.post(
    `${WORKFLOWS_PATH.replace(/^\//, '')}/workflow/${CREATE_PROPOSAL_WORKFLOW_ID}/run`,
    {
      headers: { ...WORKFLOWS_HEADERS, ...cookieHeader },
      body: {
        inputs: {
          conversationId,
          title,
          comment: `Seeded by the decisions in chat Scout suite: ${title}`,
          origin,
          confidence: 'medium',
          category: PROPOSAL_CATEGORY_TODO,
        },
      },
      responseType: 'json',
    }
  );
  if (run.statusCode !== 200) {
    throw new Error(`Starting the gate workflow failed: ${JSON.stringify(run.body)}`);
  }
  const listed = await pollUntil(
    `proposal "${title}" in ${conversationId}`,
    () => listProposals(apiClient, cookieHeader, conversationId),
    (proposals) => proposals.some((proposal) => proposal.title === title)
  );
  const proposal = listed.find((candidate) => candidate.title === title);
  if (!proposal) {
    throw new Error(`Proposal "${title}" was listed and then went missing`);
  }
  return proposal.id;
};

/**
 * Applies or declines a proposal through its route, then waits for the gate workflow to record
 * the decision, which is when its entry is written.
 */
export const decideProposal = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string,
  id: string,
  decision: { approve: true } | { approve: false; dismissReason: string; rationale?: string }
): Promise<void> => {
  const { approve, ...dismissal } = decision;
  const decide = () =>
    apiClient.post(`${PROPOSALS_PATH}/${id}/${approve ? 'approve' : 'dismiss'}`, {
      headers: { ...PROPOSALS_HEADERS, ...cookieHeader },
      body: approve ? {} : dismissal,
      responseType: 'json',
    });
  // The gate workflow lists the proposal before it parks on the answer, and a decision before
  // then is refused as a conflict, so it is retried until the gate waits.
  const response = await pollUntil(
    `the gate of proposal ${id} to wait for a decision`,
    decide,
    ({ statusCode, body }) =>
      !(statusCode === 409 && String(body?.message).includes('not waiting for input'))
  );
  if (response.statusCode !== 200) {
    throw new Error(`Deciding proposal ${id} failed: ${JSON.stringify(response.body)}`);
  }
  await pollUntil(
    `the decision on proposal ${id}`,
    () => findProposal(apiClient, cookieHeader, conversationId, id),
    (proposal) => proposal?.decision !== undefined
  );
};

/** Reads one proposal as the user, through the route that checks their proposal privilege. */
export const getProposalRecord = async (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  id: string
): Promise<Record<string, unknown>> => {
  const response = await apiClient.get(`${PROPOSALS_PATH}/${id}`, {
    headers: { ...PROPOSALS_HEADERS, ...cookieHeader },
    responseType: 'json',
  });
  return response.body;
};

/** Marks a to-do that was marked as applied as not applied. */
export const reopenProposal = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  id: string
): Promise<ApiClientResponse> =>
  apiClient.post(`${PROPOSALS_PATH}/${id}/reopen`, {
    headers: { ...PROPOSALS_HEADERS, ...cookieHeader },
    responseType: 'json',
  });

/** Waits until the conversation holds `count` decision entries, and returns them. */
export const waitForDecidedEvents = (
  apiClient: ApiClientFixture,
  cookieHeader: Record<string, string>,
  conversationId: string,
  count: number
): Promise<DecidedEvent[]> =>
  pollUntil(
    `${count} decision entries in ${conversationId}`,
    () => getDecidedEvents(apiClient, cookieHeader, conversationId),
    (events) => events.length >= count
  );
