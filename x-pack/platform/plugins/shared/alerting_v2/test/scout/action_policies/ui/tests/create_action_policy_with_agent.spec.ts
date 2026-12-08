/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { agentChatTest as test, mockAgentAnswer, mockTitleGeneration } from '../fixtures';

// A fragment of `CREATE_ACTION_POLICY_WITH_AGENT_INITIAL_PROMPT`, after the skill badge the chat
// renders as a chip.
const INITIAL_PROMPT_FRAGMENT = 'Ask me how I want to match, group, and notify';

/*
 * The "With AI Agent" option of the action policies empty state opens a new Agent Builder side
 * chat conversation and sends the initial prompt on its own. The model is scripted through the
 * LLM proxy, the rest is real. The empty state only shows while there are no policies.
 */
test.describe(
  'Action policies empty state - create with agent',
  // Local-only: the LLM proxy binds to the runner's loopback, unreachable from a Cloud Kibana.
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'observability_complete', 'local'),
    ],
  },
  () => {
    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsAdmin();
      await pageObjects.actionPoliciesList.goto();
      await expect(pageObjects.actionPoliciesList.createWithAgentCard).toBeVisible();
    });

    test('opens the side chat and sends the initial prompt', async ({ llmProxy, pageObjects }) => {
      const { actionPoliciesList, agentChat } = pageObjects;

      // Each interceptor expires 30s after it is registered, so register after the app loads.
      mockTitleGeneration(llmProxy, 'Create an action policy');
      mockAgentAnswer(llmProxy, 'Sure, how do you want to be notified?');

      await actionPoliciesList.createWithAgentCard.click();
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

      // The conversation opens in the side chat, beside the action policies list.
      await expect(agentChat.chatSidebar).toBeVisible();
      await expect(agentChat.sidebarUserMessageContaining(INITIAL_PROMPT_FRAGMENT)).toBeVisible();
      await expect(actionPoliciesList.createWithAgentCard).toBeVisible();
    });
  }
);
