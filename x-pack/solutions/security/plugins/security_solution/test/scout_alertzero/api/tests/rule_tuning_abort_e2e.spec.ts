/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout-security/api';
import type { LlmProxy } from '@kbn/ftr-llm-proxy';
import { SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID } from '@kbn/alertzero-common';
import { PROPOSALS_INTERNAL_URL, type Proposal } from '@kbn/proposals-common';
import { createDetectionsApi } from '@kbn/security-solution-test-api-clients/scout';
import {
  apiTest,
  cancelReviews,
  createWorkerServiceAccount,
  deleteServiceAccount,
  deleteSpaceAlertsIndex,
  enableAlertZeroInSpace,
  getPlaywrightTagsFor,
  INTERNAL_V1_HEADERS,
  OVERBROAD_QUERY,
  pinModelToProxy,
  pollFor,
  QUERY_PROPOSAL,
  RULE_TUNING_REVIEW_WORKFLOW_ID,
  RULE_TUNING_SWEEP_WORKFLOW_ID,
  runCleanupSteps,
  runWorkflow,
  seedRuleWithFalsePositives,
  setWorker,
  spaceUrl,
  startReviewHarness,
  startScriptedModel,
  STEP_TIMEOUT_MS,
  TEST_TIMEOUT_MS,
  TUNING_ENTRY_PROPOSAL_TITLE,
  tuningCleanUpSteps,
  waitForGateProposal,
  waitForInvestigation,
  waitForReviewExecution,
  type ScriptedModel,
} from '../fixtures';

const WORKER_ID = SYSTEM_SECURITY_WORKER_DETECTION_RULE_TUNING_ID;
const PUBLIC_HEADERS = { 'kbn-xsrf': 'true', 'elastic-api-version': '2023-10-31' };

interface ConversationEvent {
  type: string;
  data?: { message?: string };
}

/**
 * A tuning proposal waits for an analyst while someone edits its rule. The worker's next run must
 * abort the proposal with the reason, and say so in the investigation, so nobody approves a change
 * written for a rule that is no longer there.
 */
apiTest.describe(
  'Rule Tuning sweep - aborting stale proposals - end to end',
  // Local only: the scripted model listens on the loopback of the test runner, which a Kibana on
  // Elastic Cloud cannot reach.
  { tag: [...getPlaywrightTagsFor('stateful', 'classic', 'local')] },
  () => {
    let adminHeaders: Record<string, string>;
    let llmProxy: LlmProxy | undefined;
    let stopHarness: (() => void) | undefined;

    /** The proxy `beforeAll` started. A failed `beforeAll` fails the tests before this runs. */
    const startedProxy = (): LlmProxy => {
      if (!llmProxy) {
        throw new Error('The LLM proxy did not start');
      }
      return llmProxy;
    };

    apiTest.beforeAll(async ({ samlAuth, log }) => {
      const harness = await startReviewHarness({ samlAuth, log });
      adminHeaders = harness.adminHeaders;
      llmProxy = harness.proxy;
      stopHarness = harness.stop;
    });

    apiTest.afterAll(() => {
      stopHarness?.();
    });

    apiTest(
      'aborts a pending tuning proposal once its rule changes, and says why in the investigation',
      async ({ apiClient, apiServices, esClient, log }) => {
        apiTest.setTimeout(TEST_TIMEOUT_MS);
        const proxy = startedProxy();
        const spaceId = `scout-tuning-abort-${Date.now()}`;
        const space = { apiClient, headers: adminHeaders, spaceId };
        const ruleName = `${spaceId}-rule`;
        let model: ScriptedModel | undefined;
        let serviceAccountId: string | undefined;
        const executionIds: string[] = [];

        try {
          await apiServices.spaces.create({ id: spaceId, name: spaceId });
          await enableAlertZeroInSpace(space);
          await pinModelToProxy({ ...space, proxyPort: proxy.getPort() });
          // The tuning schema has no root type, so Agent Builder expects the answer under `response`.
          model = startScriptedModel({
            proxy,
            log,
            pickStructuredAnswer: () => ({ response: QUERY_PROPOSAL }),
          });
          serviceAccountId = await createWorkerServiceAccount({ ...space, workerId: WORKER_ID });
          const rule = await seedRuleWithFalsePositives({
            ...space,
            esClient,
            name: ruleName,
            query: OVERBROAD_QUERY,
          });

          // Assisted: no entry gate, so the review goes straight to its tuning proposal.
          await setWorker({
            ...space,
            workerId: WORKER_ID,
            enabled: true,
            settings: { serviceAccountId, autonomy: 'assisted' },
          });
          const executionId = await waitForReviewExecution({
            ...space,
            workflowId: RULE_TUNING_REVIEW_WORKFLOW_ID,
            sweepWorkflowId: RULE_TUNING_SWEEP_WORKFLOW_ID,
            timeoutMs: STEP_TIMEOUT_MS,
          });
          executionIds.push(executionId);
          const conversationId = await waitForInvestigation({
            ...space,
            executionId,
            timeoutMs: STEP_TIMEOUT_MS,
          });
          const { id: proposalId } = await waitForGateProposal({
            ...space,
            executionId,
            conversationId,
            gate: 'tuning_proposal',
            entryProposalTitle: TUNING_ENTRY_PROPOSAL_TITLE,
            timeoutMs: STEP_TIMEOUT_MS,
          });

          const patched = await createDetectionsApi(apiClient).patchRule(
            { body: { id: rule.id, description: 'Edited while a tuning proposal waits' } },
            { headers: adminHeaders, kibanaSpace: spaceId }
          );
          expect(patched.statusCode).toBe(200);

          // The worker runs as its service account, which the abort run inherits.
          await runWorkflow(apiClient, adminHeaders, `${WORKER_ID}-${spaceId}`, {}, spaceId);

          const aborted = await pollFor(
            `proposal ${proposalId} to be aborted`,
            async () => {
              const response = await apiClient.get<Proposal>(
                spaceUrl(`${PROPOSALS_INTERNAL_URL}/${encodeURIComponent(proposalId)}`, spaceId),
                { headers: { ...adminHeaders, ...INTERNAL_V1_HEADERS }, responseType: 'json' }
              );
              return response.statusCode === 200 && response.body.status === 'aborted'
                ? response.body
                : undefined;
            },
            { timeoutMs: STEP_TIMEOUT_MS }
          );
          expect(aborted.rationale).toMatch(
            /^The rule was changed by ".+" after this proposal was created, so this tuning can't be applied\.$/
          );

          // Aborting also cancels the gate, so the review stops waiting on it.
          await pollFor(
            'the gate of the aborted proposal to be cancelled',
            async () => {
              const response = await apiClient.get<{ status?: string }>(
                spaceUrl(`api/workflows/executions/${aborted.workflowExecutionId}`, spaceId),
                { headers: { ...adminHeaders, ...PUBLIC_HEADERS }, responseType: 'json' }
              );
              return response.statusCode === 200 && response.body.status === 'cancelled'
                ? true
                : undefined;
            },
            { timeoutMs: STEP_TIMEOUT_MS }
          );

          const note = await pollFor(
            'the abort note in the investigation',
            async () => {
              const response = await apiClient.get<{ events?: ConversationEvent[] }>(
                spaceUrl(`api/agent_builder/conversations/${conversationId}`, spaceId),
                { headers: { ...adminHeaders, ...PUBLIC_HEADERS }, responseType: 'json' }
              );
              if (response.statusCode !== 200) {
                return undefined;
              }
              return (response.body.events ?? [])
                .map(({ type, data }) => (type === 'user_message' ? data?.message : undefined))
                .find((message) => message?.startsWith('**Proposal aborted.**'));
            },
            { timeoutMs: STEP_TIMEOUT_MS }
          );
          expect(note).toBe(
            `**Proposal aborted.** ${aborted.rationale}\n\nRule Tuning reviews this rule again if the changed version still produces enough false positives.`
          );
        } finally {
          model?.stop();
          await runCleanupSteps([
            {
              name: 'cancel the reviews',
              run: () =>
                cancelReviews({
                  ...space,
                  workflowId: RULE_TUNING_REVIEW_WORKFLOW_ID,
                  executionIds,
                }),
            },
            {
              name: 'disable the worker',
              run: () => setWorker({ ...space, workerId: WORKER_ID, enabled: false }),
            },
            ...tuningCleanUpSteps({ ...space, esClient, ruleName }),
            {
              name: 'delete the worker service account',
              run: async () => {
                if (serviceAccountId) {
                  await deleteServiceAccount({
                    apiClient,
                    headers: adminHeaders,
                    serviceAccountId,
                  });
                }
              },
            },
            { name: `delete space ${spaceId}`, run: () => apiServices.spaces.delete(spaceId) },
            {
              name: 'delete the space alerts indices',
              run: () => deleteSpaceAlertsIndex(esClient, spaceId),
            },
          ]);
        }
      }
    );
  }
);
