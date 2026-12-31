/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor, type KibanaRole } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import { test } from '../fixtures';
import {
  mockFinalAnswer,
  mockTemplateGeneration,
  mockTitleGeneration,
} from '../../common/llm_mocks';
import { mockEditPanelToolCall } from '../fixtures/llm_mocks';

const DASHBOARD_ARCHIVE =
  'src/platform/test/functional/fixtures/kbn_archiver/dashboard/current/kibana';

const GREETING_TEMPLATE = '<p id="greeting">{{ rows[0]["greeting"].value }}</p>';

const addToChatRole: KibanaRole = {
  elasticsearch: {
    cluster: ['monitor'],
    indices: [{ names: ['*'], privileges: ['read'] }],
  },
  kibana: [
    {
      base: [],
      feature: {
        agentBuilder: ['all'],
        dashboard_v2: ['all'],
        actions: ['all'],
      },
      spaces: ['*'],
    },
  ],
};

// Local-only: the LLM proxy binds to the runner's loopback, unreachable from a Cloud Kibana.
test.describe(
  'Custom content panel Add to chat',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    test.beforeAll(async ({ kbnClient }) => {
      await kbnClient.importExport.load(DASHBOARD_ARCHIVE);
    });

    test.beforeEach(async ({ browserAuth, pageObjects }) => {
      await browserAuth.loginWithCustomRole(addToChatRole);
      await pageObjects.dashboard.openNewDashboard();
    });

    test.afterAll(async ({ kbnClient }) => {
      await kbnClient.importExport.unload(DASHBOARD_ARCHIVE);
    });

    test('edits the panel from the flyout draft', async ({ pageObjects, llmProxy }) => {
      const { dashboard, customContentPanel } = pageObjects;

      await dashboard.openAddPanelFlyout();
      await customContentPanel.openFromAddPanelFlyout();
      await customContentPanel.setTemplate(GREETING_TEMPLATE);
      await customContentPanel.setEsqlQuery('ROW greeting = "hello"');
      await customContentPanel.applyAndClose();

      const iframe = customContentPanel.getPanelIframe();
      await expect(iframe.getByText('hello', { exact: true })).toBeVisible();

      mockTitleGeneration(llmProxy, 'Refine custom panel');
      mockEditPanelToolCall(llmProxy, { query: 'Make the greeting bold' });
      mockTemplateGeneration(
        llmProxy,
        '<p id="greeting"><b>{{ rows[0]["greeting"].value }}</b></p>'
      );
      mockFinalAnswer(llmProxy, 'I updated the panel.');

      await dashboard.openEditPanel();
      await customContentPanel.setEsqlQuery('ROW greeting = "draft"');
      await customContentPanel.refineWithChatButton.click();
      await customContentPanel.sendChatMessage('Make the greeting bold');

      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      await expect(iframe.locator('b').getByText('draft', { exact: true })).toBeVisible();
    });

    test('fills a new empty panel', async ({ pageObjects, llmProxy }) => {
      const { dashboard, customContentPanel } = pageObjects;

      mockTitleGeneration(llmProxy, 'Fill custom panel');
      mockEditPanelToolCall(llmProxy, {
        query: 'Show the greeting',
        dataQueries: [{ esql: 'ROW greeting = "generated"' }],
      });
      mockTemplateGeneration(llmProxy, GREETING_TEMPLATE);
      mockFinalAnswer(llmProxy, 'I filled the panel.');

      await dashboard.openAddPanelFlyout();
      await customContentPanel.openFromAddPanelFlyout();
      await customContentPanel.generateWithChatButton.click();
      await customContentPanel.sendChatMessage('Show a greeting');

      await llmProxy.waitForAllInterceptorsToHaveBeenCalled();
      await expect(
        customContentPanel.getPanelIframe().getByText('generated', { exact: true })
      ).toBeVisible();
    });
  }
);
