/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { test } from '../fixtures';

const PARENT_TITLE = 'Disk space on host-1';
const PARENT_MESSAGE = 'Why is host-1 running out of disk?';
const PARENT_RESPONSE = 'The log directory on host-1 is full';
const TEST_TIMEOUT_MS = 180_000;
const RUN_TIMEOUT_MS = 60_000;

test.describe('Agent Builder — threads', { tag: [...tags.stateful.classic] }, () => {
  test.beforeAll(async ({ kbnClient }) => {
    await kbnClient.uiSettings.update({ [AGENT_BUILDER_THREADS_SETTING_ID]: true });
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  test.afterAll(async ({ kbnClient }) => {
    await kbnClient.uiSettings.unset(AGENT_BUILDER_THREADS_SETTING_ID);
  });

  test('starts a thread from an agent response and links back to the parent', async ({
    page,
    pageObjects,
    llmProxy,
  }) => {
    test.setTimeout(TEST_TIMEOUT_MS);

    const marker = page.testSubj.locator('agentBuilderThreadStartedDivider');
    const backToParent = page.testSubj.locator('appHeaderBack');
    const editor = page.testSubj.locator('agentBuilderConversationInputEditor');
    const conversationUrl = (id: string) => new RegExp(`/conversations/${id}(?:[/?#]|$)`);

    const parentId = await test.step('seed the parent conversation', async () => {
      const id = await pageObjects.agentBuilder.createConversationViaUI(
        PARENT_TITLE,
        PARENT_MESSAGE,
        PARENT_RESPONSE,
        llmProxy
      );
      await expect(page.testSubj.locator('appHeaderTitle')).toHaveText(PARENT_TITLE, {
        timeout: RUN_TIMEOUT_MS,
      });
      return id;
    });

    await test.step('user messages do not offer the open-thread action', async () => {
      const userMessage = page.testSubj.locator('agentBuilderUserMessageLayout', {
        hasText: PARENT_MESSAGE,
      });
      await userMessage.hover();
      await expect(userMessage.getByTestId('agentBuilderCreateThreadButton')).toHaveCount(0);
    });

    await test.step('a thread from an agent response opens idle and ready to type', async () => {
      await page.testSubj
        .locator('agentBuilderResponseMessage', { hasText: PARENT_RESPONSE })
        .getByTestId('agentBuilderCreateThreadButton')
        .click();

      await expect(page).not.toHaveURL(conversationUrl(parentId), { timeout: RUN_TIMEOUT_MS });
      await expect(marker).toContainText(`New thread started from ${PARENT_TITLE}`, {
        timeout: RUN_TIMEOUT_MS,
      });
      await expect(page.testSubj.locator('agentBuilderUserMessageLayout')).toHaveCount(0);
      await expect(page.testSubj.locator('agentBuilderResponseMessage')).toHaveCount(0);
      await expect(page.testSubj.locator('agentBuilderCreateThreadButton')).toHaveCount(0);
      await expect(editor).toBeFocused();
    });

    await test.step('the header leads back to the parent', async () => {
      await expect(backToParent).toHaveAccessibleName(`Back to ${PARENT_TITLE}`);
      await backToParent.click();
      await expect(page).toHaveURL(conversationUrl(parentId), { timeout: RUN_TIMEOUT_MS });
      await expect(
        page.testSubj.locator('agentBuilderResponseMessage', { hasText: PARENT_RESPONSE })
      ).toBeVisible({ timeout: RUN_TIMEOUT_MS });
    });
  });
});
