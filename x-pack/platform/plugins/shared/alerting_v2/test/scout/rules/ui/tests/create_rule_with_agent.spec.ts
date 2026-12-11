/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { getPlaywrightTagsFor } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  agentChatTest as test,
  buildCreateRuleData,
  mockAgentAnswer,
  mockTitleGeneration,
} from '../fixtures';

// A fragment of `CREATE_WITH_AGENT_INITIAL_PROMPT`, after the skill badge the chat renders as a chip.
const INITIAL_PROMPT_FRAGMENT = 'Ask me what I want to monitor';
// The header "Create rule" button only renders once the list has rules: the empty state shows the
// create options inline instead of in the flyout.
const existingRuleId = randomUUID();

/*
 * The "With AI Agent" option of the create rule flyout opens a new Agent Builder side chat
 * conversation and sends the initial prompt on its own. The model is scripted through the LLM
 * proxy, the rest is real.
 */
test.describe(
  'Create rule flyout - create with agent',
  {
    tag: [
      ...getPlaywrightTagsFor('stateful', 'classic', 'local'),
      ...getPlaywrightTagsFor('serverless', 'observability_complete', 'local'),
    ],
  },
  () => {
    test.beforeAll(async ({ apiServices }) => {
      const { items, errors } = await apiServices.alertingV2.rules.bulkCreate({
        items: [
          buildCreateRuleData({
            id: existingRuleId,
            enabled: false,
            metadata: { name: `Create with agent rule ${existingRuleId}` },
          }),
        ],
      });
      expect(errors).toStrictEqual([]);
      expect(items).toHaveLength(1);
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginAsAdmin();
      await pageObjects.rulesList.goto();
      await expect(pageObjects.rulesList.createRuleButton).toBeVisible();
    });

    test.afterAll(async ({ apiServices }) => {
      const { errors } = await apiServices.alertingV2.rules.bulkDelete({ ids: [existingRuleId] });
      expect(errors.filter(({ error }) => error.code !== 'RULE_NOT_FOUND')).toStrictEqual([]);
    });

    test('opens the side chat and sends the initial prompt', async ({ llmProxy, pageObjects }) => {
      const { rulesList, agentChat } = pageObjects;
      await rulesList.createRuleButton.click();
      await expect(rulesList.createWithAgentCard).toBeVisible();

      mockTitleGeneration(llmProxy, 'Create a rule');
      mockAgentAnswer(llmProxy, 'Sure, what do you want to monitor?');

      await rulesList.createWithAgentCard.click();
      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();

      // The flyout closes and the conversation opens in the side chat, beside the rules list.
      await expect(rulesList.createOptionsFlyout).toBeHidden();
      await expect(agentChat.chatSidebar).toBeVisible();
      await expect(agentChat.sidebarUserMessageContaining(INITIAL_PROMPT_FRAGMENT)).toBeVisible();
      await expect(rulesList.rulesListTable).toBeVisible();
    });
  }
);
