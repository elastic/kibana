/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type { KibanaUrl, ScoutPage } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/ui';
import type { CreateSLOInput, GetSLOResponse } from '@kbn/slo-schema';
import { SLO_DEFINITION_ATTACHMENT_TYPE } from '../../../../common/agent_builder/slo_definition_attachment';
import { test } from '../fixtures';

const CONVERSATIONS_PATH = '/api/agent_builder/conversations';
const HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'scout',
  'elastic-api-version': '2023-10-31',
};

const SLO_DEFINITION: CreateSLOInput = {
  name: `Agent Builder proposed SLO ${Date.now()}`,
  description: 'Proposed in an Agent Builder conversation',
  indicator: {
    type: 'sli.kql.custom',
    params: {
      index: 'kbn-data-forge-fake_stack.admin-console-*',
      filter: '',
      good: 'log.level : "INFO" ',
      total: '',
      timestampField: '@timestamp',
    },
  },
  budgetingMethod: 'occurrences',
  timeWindow: { duration: '30d', type: 'rolling' },
  objective: { target: 0.99 },
  tags: ['agent-builder'],
  settings: { preventInitialBackfill: true },
};

/*
 * Conversations are private to their author, so the conversation and its attachment are created
 * with the browser session. The attachment is added with `render_inline`, which draws the same
 * card as an agent response referencing it, without scripting a model.
 */
const proposeSloInConversation = async (page: ScoutPage, kbnUrl: KibanaUrl): Promise<string> => {
  const conversationResponse = await page.request.post(kbnUrl.get(CONVERSATIONS_PATH), {
    headers: HEADERS,
    data: { title: SLO_DEFINITION.name },
  });
  expect(conversationResponse.status()).toBe(200);
  const { id }: { id: string } = await conversationResponse.json();

  const attachmentResponse = await page.request.post(
    kbnUrl.get(`${CONVERSATIONS_PATH}/${id}/attachments`),
    {
      headers: HEADERS,
      data: {
        type: SLO_DEFINITION_ATTACHMENT_TYPE,
        data: { definition: SLO_DEFINITION },
        render_inline: true,
      },
    }
  );
  expect(attachmentResponse.status()).toBe(200);

  return id;
};

const getAttachmentOrigin = async (
  page: ScoutPage,
  kbnUrl: KibanaUrl,
  conversationId: string
): Promise<string | undefined> => {
  const response = await page.request.get(
    kbnUrl.get(`${CONVERSATIONS_PATH}/${conversationId}/attachments`),
    { headers: HEADERS }
  );
  const { results }: { results: VersionedAttachment[] } = await response.json();
  return results.find(({ type }) => type === SLO_DEFINITION_ATTACHMENT_TYPE)?.origin;
};

test.describe(
  'SLO definition attachment in Agent Builder',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let connectorId: string | undefined;
    let conversationId: string | undefined;
    let sloId: string | undefined;

    // Agent Builder only opens a conversation once a model is connected. No model is ever called.
    test.beforeAll(async ({ kbnClient }) => {
      const { data } = await kbnClient.request<{ id: string }>({
        method: 'POST',
        path: '/api/actions/connector',
        body: {
          name: 'slo-definition-attachment-spec',
          connector_type_id: '.gen-ai',
          config: {
            apiProvider: 'OpenAI',
            apiUrl: 'https://llm.invalid/v1/chat/completions',
            defaultModel: 'gpt-4',
          },
          secrets: { apiKey: 'unused' },
        },
      });
      connectorId = data.id;
    });

    test.beforeEach(async ({ browserAuth, page, kbnUrl, pageObjects }) => {
      // Saving the proposed SLO needs the SLO write privilege on top of Agent Builder access.
      await browserAuth.loginAsAdmin();
      conversationId = await proposeSloInConversation(page, kbnUrl);
      await pageObjects.agentChat.gotoConversation(conversationId);
    });

    test.afterEach(async ({ page, kbnUrl, kbnClient }) => {
      if (conversationId !== undefined) {
        await page.request.delete(kbnUrl.get(`${CONVERSATIONS_PATH}/${conversationId}`), {
          headers: HEADERS,
        });
      }
      if (sloId !== undefined) {
        await kbnClient.request({
          method: 'DELETE',
          path: `/api/observability/slos/${sloId}`,
          ignoreErrors: [404],
        });
      }
    });

    test.afterAll(async ({ kbnClient }) => {
      if (connectorId !== undefined) {
        await kbnClient.request({
          method: 'DELETE',
          path: `/api/actions/connector/${connectorId}`,
          ignoreErrors: [404],
        });
      }
    });

    test('creates the proposed SLO from its card', async ({
      page,
      kbnUrl,
      kbnClient,
      pageObjects,
    }) => {
      const { agentChat } = pageObjects;

      await test.step('the card shows the proposed SLO', async () => {
        await expect(agentChat.attachmentCard).toContainText(SLO_DEFINITION.name);
        await expect(agentChat.attachmentCard).toContainText('Not saved');
        await expect(agentChat.cardSection('sloDefinitionSummary')).toContainText('99%');
        await expect(agentChat.cardSection('sloDefinitionPreviewChart')).toBeVisible();
        await expect(agentChat.primaryAction).toHaveText('Create SLO');
      });

      await test.step('the user creates the SLO', async () => {
        await agentChat.primaryAction.click();
        await expect(agentChat.primaryAction).toHaveText('Update SLO');
        await expect(agentChat.attachmentCard).not.toContainText('Not saved');
      });

      await test.step('the attachment is linked to the created SLO', async () => {
        await expect
          .poll(() => getAttachmentOrigin(page, kbnUrl, conversationId ?? ''))
          .toBeDefined();
        sloId = await getAttachmentOrigin(page, kbnUrl, conversationId ?? '');

        const { data: slo } = await kbnClient.request<GetSLOResponse>({
          method: 'GET',
          path: `/api/observability/slos/${sloId}`,
        });
        expect(slo.name).toBe(SLO_DEFINITION.name);

        const viewSlo = await agentChat.openMoreAction('View SLO');
        await expect(viewSlo).toHaveAttribute('href', new RegExp(`/app/slos/${sloId}`));
      });
    });
  }
);
