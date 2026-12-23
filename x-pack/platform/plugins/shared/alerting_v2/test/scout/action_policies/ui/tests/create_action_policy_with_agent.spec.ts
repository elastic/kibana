/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  agentChatTest as test,
  buildCreateActionPolicyData,
  mockAgentAnswer,
  mockTitleGeneration,
} from '../fixtures';

// A fragment of `CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT`, after the skill badge the chat
// renders as a chip.
const INITIAL_PROMPT_FRAGMENT = 'Ask me how I want to match, group, and notify';
const POLICY_NAME = `scout-create-with-agent-policy-${Date.now()}`;

/*
 * The "Create with agent" item of the action policies header opens a new Agent Builder side chat
 * conversation and sends the initial prompt on its own. The model is scripted through the LLM
 * proxy, the rest is real. The header options only render once the list has policies, so the
 * suite seeds its own and does not depend on the state of the shared space.
 */
test.describe(
  'Action policies header - create with agent',
  // Local-only: the LLM proxy binds to the runner's loopback, unreachable from a Cloud Kibana.
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'observability_complete', 'local'),
    ],
  },
  () => {
    let policyId: string;

    test.beforeAll(async ({ apiServices }) => {
      const policy = await apiServices.alertingV2.actionPolicies.create(
        buildCreateActionPolicyData({ name: POLICY_NAME })
      );
      policyId = policy.id;
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsAdmin();
      await pageObjects.actionPoliciesList.goto();
      await pageObjects.actionPoliciesList.search(POLICY_NAME);
      await expect(pageObjects.actionPoliciesList.detailsLink(POLICY_NAME)).toBeVisible();
    });

    test.afterAll(async ({ apiServices }) => {
      await apiServices.alertingV2.actionPolicies.delete(policyId);
    });

    test('opens the side chat and sends the initial prompt', async ({ llmProxy, pageObjects }) => {
      const { actionPoliciesList, agentChat } = pageObjects;

      // Each interceptor expires 30s after it is registered, so register after the app loads.
      mockTitleGeneration(llmProxy, 'Create an action policy');
      mockAgentAnswer(llmProxy, 'Sure, how do you want to be notified?');

      await actionPoliciesList.createMoreOptionsButton.click();
      await actionPoliciesList.createWithAgentButton.click();
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

      // The conversation opens in the side chat, beside the action policies list.
      await expect(agentChat.chatSidebar).toBeVisible();
      await expect(agentChat.sidebarUserMessageContaining(INITIAL_PROMPT_FRAGMENT)).toBeVisible();
      await expect(actionPoliciesList.detailsLink(POLICY_NAME)).toBeVisible();
    });
  }
);
