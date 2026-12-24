/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import { setupAgentDirectAnswer } from '../../../../scout_agent_builder_shared/lib/proxy_scenario';
import { test } from '../fixtures';

const PARENT_TITLE = 'Disk space on host-1';
const PARENT_MESSAGE = 'Why is host-1 running out of disk?';
const PARENT_RESPONSE = 'The log directory on host-1 is full';
const THREAD_TITLE = 'Log rotation plan';
const THREAD_MESSAGE = 'How should we rotate the logs on host-1?';
const THREAD_RESPONSE = 'Rotate the logs daily and retain seven days of archives';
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

    const threadId =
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
        await expect(
          page.locator(
            '[data-test-subj="agentBuilderThreadParentMessage"], [data-test-subj="agentBuilderThreadStartedDivider"]'
          )
        ).toHaveText([
          new RegExp(PARENT_RESPONSE),
          new RegExp(`New thread started from ${PARENT_TITLE}`),
        ]);
        await expect(page.testSubj.locator('responseCopyButton')).toHaveCount(0);
        await expect(page.testSubj.locator('agentBuilderCreateThreadButton')).toHaveCount(0);
        await expect(page.testSubj.locator('executionMetadataPopoverTrigger')).toHaveCount(0);
        await expect(page.testSubj.locator('roundFeedbackThumb-up')).toHaveCount(0);
        await expect(editor).toBeFocused();
        return pageObjects.agentBuilder.getCurrentConversationIdFromUrl();
      });

    await test.step('the header leads back to the parent', async () => {
      await expect(backToParent).toHaveAccessibleName(`Back to ${PARENT_TITLE}`);
      await backToParent.click();
      await expect(page).toHaveURL(conversationUrl(parentId), { timeout: RUN_TIMEOUT_MS });
      await expect(
        page.testSubj.locator('agentBuilderResponseMessage', { hasText: PARENT_RESPONSE })
      ).toBeVisible({ timeout: RUN_TIMEOUT_MS });
    });

    await test.step('the parent shows an empty thread card that leads to the thread', async () => {
      const card = page.testSubj.locator('agentBuilderThreadCreatedEvent');
      await expect(card).toHaveCount(1, { timeout: RUN_TIMEOUT_MS });
      await expect(card.getByTestId('agentBuilderThreadCreatedLink')).toHaveText('Empty', {
        timeout: RUN_TIMEOUT_MS,
      });
      await expect(card.getByTestId('agentBuilderThreadCreatedParticipants')).toHaveCount(0);
      await expect(card.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveText(
        '0 messages'
      );

      await card.getByTestId('agentBuilderThreadCreatedLink').click();
      await expect(page).toHaveURL(conversationUrl(threadId), { timeout: RUN_TIMEOUT_MS });
      await expect(marker).toContainText(`New thread started from ${PARENT_TITLE}`);
    });

    await test.step('sending a message in the thread updates the parent thread card metadata', async () => {
      await setupAgentDirectAnswer({
        proxy: llmProxy,
        title: THREAD_TITLE,
        response: THREAD_RESPONSE,
      });
      await pageObjects.agentBuilder.typeMessage(THREAD_MESSAGE);
      await pageObjects.agentBuilder.sendMessage();

      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      await expect(
        page.testSubj.locator('agentBuilderResponseMessage', { hasText: THREAD_RESPONSE })
      ).toBeVisible({ timeout: RUN_TIMEOUT_MS });
      await expect(page.testSubj.locator('appHeaderTitle')).toHaveText(THREAD_TITLE, {
        timeout: RUN_TIMEOUT_MS,
      });

      await backToParent.click();
      await expect(page).toHaveURL(conversationUrl(parentId), { timeout: RUN_TIMEOUT_MS });

      const card = page.testSubj.locator('agentBuilderThreadCreatedEvent');
      await expect(card.getByTestId('agentBuilderThreadCreatedLink')).toHaveText(THREAD_TITLE, {
        timeout: RUN_TIMEOUT_MS,
      });
      await expect(card.getByTestId('agentBuilderThreadCreatedPreview')).toContainText(
        THREAD_MESSAGE
      );
      await expect(card.getByTestId('agentBuilderThreadCreatedParticipants')).toHaveCount(0);
      await expect(card.getByTestId('agentBuilderThreadCreatedMessageCount')).toHaveText(
        '2 messages'
      );

      await card.getByTestId('agentBuilderThreadCreatedLink').click();
      await expect(page).toHaveURL(conversationUrl(threadId), { timeout: RUN_TIMEOUT_MS });
    });
  });
});
