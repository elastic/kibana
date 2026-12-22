/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ScoutPage } from '@kbn/scout';
import { tags } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';
import {
  test,
  CONNECTORS_APP_PATH,
  CONNECTORS_LIST_SELECTORS,
  defineIndexThresholdRule,
  THRESHOLD_TEST_INDEX,
  findRuleIdByName,
  deleteRuleById,
  deleteRulesByPrefix,
  getMonacoValue,
} from '../fixtures';

const RULES_LIST_SUBJ = 'rulesList';

const BLOCK_KIT_MESSAGE = JSON.stringify({
  blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'scout block kit message' } }],
});

const selectConnectorInRuleAction = async (page: ScoutPage, connectorName: string) => {
  await page.testSubj.click('ruleActionsAddActionButton');
  await expect(page.testSubj.locator('ruleActionsConnectorsModal')).toBeVisible();
  // Connector cards inside the modal carry their name as visible text on a
  // clickable button. Use a role+name match so we don't depend on dynamic ids.
  await page.testSubj
    .locator('ruleActionsConnectorsModal')
    .getByRole('button', { name: connectorName })
    .click();
};

test.describe('Slack connector', { tag: tags.stateful.classic }, () => {
  const createdConnectorIds: string[] = [];
  const createdRuleNames: string[] = [];

  test.beforeAll(async ({ esClient, kbnClient }) => {
    await deleteRulesByPrefix(kbnClient, 'scout-slack-');
    await esClient.indices.create(
      {
        index: THRESHOLD_TEST_INDEX,
        mappings: { properties: { '@timestamp': { type: 'date' } } },
      },
      { ignore: [400] }
    );
    // Index a document so the terms-agg in /internal/triggers_actions_ui/data/_indices
    // returns this index. An empty index has no _index values to aggregate on.
    await esClient.index({
      index: THRESHOLD_TEST_INDEX,
      document: { '@timestamp': new Date().toISOString() },
    });
    await esClient.indices.refresh({ index: THRESHOLD_TEST_INDEX });
  });

  test.beforeEach(async ({ browserAuth }) => {
    await browserAuth.loginAsAdmin();
  });

  test.afterEach(async ({ kbnClient }) => {
    for (const name of createdRuleNames) {
      const id = await findRuleIdByName(kbnClient, name);
      if (id) {
        await deleteRuleById(kbnClient, id);
      }
    }
    createdRuleNames.length = 0;
  });

  test.afterAll(async ({ apiServices, esClient }) => {
    await Promise.allSettled(
      createdConnectorIds.map((id) => apiServices.alerting.connectors.delete(id))
    );
    createdConnectorIds.length = 0;
    await esClient.indices.delete({ index: THRESHOLD_TEST_INDEX }, { ignore: [404] });
  });

  test('shows the Slack connectors that can be created', async ({ page, kbnUrl }) => {
    await page.goto(kbnUrl.get(CONNECTORS_APP_PATH));

    await page.testSubj.click('createConnectorButton');

    await expect(page.testSubj.locator('.slack2-card')).toBeVisible();
    await expect(page.testSubj.locator('.slack-card')).toBeVisible();
    await expect(page.testSubj.locator('.slack_api-card')).toBeHidden();
  });

  test('creates a Slack connector with an incoming webhook', async ({
    page,
    apiServices,
    kbnUrl,
  }) => {
    const connectorName = `scout-slack2-${Date.now()}`;
    await page.goto(kbnUrl.get(CONNECTORS_APP_PATH));

    await page.testSubj.click('createConnectorButton');
    await page.testSubj.click('.slack2-card');

    const nameInput = page.testSubj.locator('nameInput');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill(connectorName);
    await page.testSubj.locator('form-generator-field-secrets-webhook').click();
    await page.testSubj
      .locator('generator-field-secrets-webhookUrl')
      .fill('https://hooks.slack.com/services/test');

    await page.testSubj.click('create-connector-flyout-save-btn');
    await expect(page.testSubj.locator('euiToastHeader__title')).toContainText(
      `Created '${connectorName}'`
    );

    const allConnectors = (await apiServices.alerting.connectors.getAll()) as Array<{
      id: string;
      name: string;
    }>;
    const created = allConnectors.find(({ name }) => name === connectorName);
    expect(created).toBeDefined();
    createdConnectorIds.push(created!.id);
  });

  test('creates a webhook Slack connector via the UI', async ({ page, apiServices, kbnUrl }) => {
    const connectorName = `scout-slack-${Date.now()}`;
    await page.goto(kbnUrl.get(CONNECTORS_APP_PATH));

    await page.testSubj.click('createConnectorButton');
    await page.testSubj.locator('.slack-card').waitFor({ state: 'visible' });
    await page.testSubj.click('.index-card');
    const backBtn = page.testSubj.locator('create-connector-flyout-back-btn');
    await backBtn.waitFor({ state: 'visible' });
    await backBtn.click();
    await page.testSubj.click('.slack-card');

    // The connector form renders only after the action-type model resolves and
    // ConnectorForm lazy-loads its field chunk via Suspense. On a cold CI cache
    // that can exceed the default 10s fill timeout, so wait for nameInput first.
    const nameInput = page.testSubj.locator('nameInput');
    await nameInput.waitFor({ state: 'visible' });
    await nameInput.fill(connectorName);
    await page.testSubj.locator('slackWebhookUrlInput').fill('https://test.com');

    const saveButton = page.testSubj.locator('create-connector-flyout-save-btn');
    await expect(saveButton).toBeEnabled();
    await saveButton.click();

    await expect(page.testSubj.locator('euiToastHeader__title')).toContainText(
      `Created '${connectorName}'`
    );

    // Verify the connector appears in the list with type 'Slack'.
    await page.locator(CONNECTORS_LIST_SELECTORS.TABLE_LOADED).waitFor();
    const searchBox = page.locator(CONNECTORS_LIST_SELECTORS.SEARCH_INPUT);
    await searchBox.fill(connectorName);
    await searchBox.press('Enter');
    await page.locator(CONNECTORS_LIST_SELECTORS.TABLE_LOADED).waitFor();

    const rows = page.testSubj.locator('connectors-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.getByTestId('connectorsTableCell-name')).toContainText(connectorName);
    await expect(rows.getByTestId('connectorsTableCell-actionType')).toContainText('Slack');

    // Track the connector for cleanup.
    const allConnectors = (await apiServices.alerting.connectors.getAll()) as Array<{
      id: string;
      name: string;
    }>;
    const created = allConnectors.find((c) => c.name === connectorName);
    expect(created).toBeDefined();
    createdConnectorIds.push(created!.id);
  });

  test('saves a rule with a webhook Slack connector as its action', async ({
    page,
    apiServices,
  }) => {
    const connectorName = `scout-slack-rule-${Date.now()}`;
    const created = await apiServices.alerting.connectors.create({
      name: connectorName,
      connectorTypeId: '.slack',
      config: {},
      secrets: { webhookUrl: 'https://test.com' },
    });
    createdConnectorIds.push(created.id);

    const ruleName = `scout-slack-rule-${Date.now()}`;
    createdRuleNames.push(ruleName);

    await page.gotoApp('rules');

    await defineIndexThresholdRule(page, ruleName);
    await selectConnectorInRuleAction(page, connectorName);

    await page.testSubj.click('rulePageFooterSaveButton');

    const confirmButton = page.testSubj.locator('confirmModalConfirmButton');
    await confirmButton.click({ timeout: 3000 }).catch(() => {});

    await expect(page.testSubj.locator('euiToastHeader__title')).toContainText(
      `Created rule "${ruleName}"`
    );

    await page.gotoApp('rules');
    await page.testSubj.click('rulesTab');
    await expect(page.testSubj.locator(RULES_LIST_SUBJ)).toBeVisible();
    await page.testSubj.locator('ruleSearchField').fill(ruleName);
    await expect(page.testSubj.locator('rulesTableCell-name')).toHaveCount(1);
    await expect(page.testSubj.locator('rulesTableCell-name')).toContainText(ruleName);
    await expect(page.testSubj.locator('rulesTableCell-name')).toContainText('Index threshold');
    await expect(page.testSubj.locator('rulesTableCell-interval')).toContainText('1 min');
  });

  test('saves a rule with a Slack API connector as its action', async ({ page, apiServices }) => {
    const connectorName = `scout-slack-api-rule-${Date.now()}`;
    const created = await apiServices.alerting.connectors.create({
      name: connectorName,
      connectorTypeId: '.slack_api',
      config: { allowedChannels: [{ name: '#general' }] },
      secrets: { token: 'fake-token' },
    });
    createdConnectorIds.push(created.id);

    const ruleName = `scout-slack-api-rule-${Date.now()}`;
    createdRuleNames.push(ruleName);

    await page.gotoApp('rules');
    await defineIndexThresholdRule(page, ruleName);
    await selectConnectorInRuleAction(page, connectorName);

    // The Slack API action params render a channel combobox (options come from
    // the connector's allowedChannels config) and a message text area.
    const channelCombo = page.testSubj.locator('slackChannelsComboBox');
    await expect(channelCombo).toBeVisible();
    await channelCombo.click();
    await page.getByRole('option', { name: '#general' }).click();

    await page.testSubj.locator('webApiTextTextArea').fill('test alert message');

    await page.testSubj.click('rulePageFooterSaveButton');
    const confirmButton = page.testSubj.locator('confirmModalConfirmButton');
    await confirmButton.click({ timeout: 3000 }).catch(() => {});

    await expect(page.testSubj.locator('euiToastHeader__title')).toContainText(
      `Created rule "${ruleName}"`
    );

    await page.gotoApp('rules');
    await page.testSubj.click('rulesTab');
    await expect(page.testSubj.locator(RULES_LIST_SUBJ)).toBeVisible();
    await page.testSubj.locator('ruleSearchField').fill(ruleName);
    await expect(page.testSubj.locator('rulesTableCell-name')).toHaveCount(1);
    await expect(page.testSubj.locator('rulesTableCell-name')).toContainText(ruleName);
    await expect(page.testSubj.locator('rulesTableCell-name')).toContainText('Index threshold');
    await expect(page.testSubj.locator('rulesTableCell-interval')).toContainText('1 min');
  });

  test('keeps a saved Block Kit action when the rule is edited and saved', async ({
    page,
    pageObjects,
    apiServices,
    kbnUrl,
  }) => {
    const connector = await apiServices.alerting.connectors.create({
      name: `scout-slack-api-blockkit-${Date.now()}`,
      connectorTypeId: '.slack_api',
      config: { allowedChannels: [{ name: '#general' }] },
      secrets: { token: 'fake-token' },
    });
    createdConnectorIds.push(connector.id);

    const ruleName = `scout-slack-api-blockkit-${Date.now()}`;
    const updatedRuleName = `${ruleName}-updated`;
    createdRuleNames.push(ruleName, updatedRuleName);

    const { data: rule } = await apiServices.alerting.rules.create({
      name: ruleName,
      ruleTypeId: '.index-threshold',
      consumer: 'stackAlerts',
      enabled: false,
      schedule: { interval: '1m' },
      notifyWhen: 'onActionGroupChange',
      params: {
        aggType: 'count',
        termSize: 5,
        thresholdComparator: '>',
        timeWindowSize: 5,
        timeWindowUnit: 'm',
        groupBy: 'all',
        threshold: [1000],
        index: [THRESHOLD_TEST_INDEX],
        timeField: '@timestamp',
      },
      actions: [
        {
          id: connector.id,
          group: 'threshold met',
          params: {
            subAction: 'postBlockkit',
            subActionParams: { channelNames: ['#general'], text: BLOCK_KIT_MESSAGE },
          },
        },
      ],
    });

    await pageObjects.classicRulesPage.goto(kbnUrl, `/edit/${rule.id}`);
    await expect(page.testSubj.locator('ruleForm')).toBeVisible();

    await test.step('shows the saved Block Kit message', async () => {
      await expect(
        page.testSubj.locator('slackMessageTypeChangeButton').getByTestId('blockkit')
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(page.testSubj.locator('webApiBlock')).toBeVisible();
      await expect.poll(() => getMonacoValue(page)).toBe(BLOCK_KIT_MESSAGE);
    });

    await test.step('saves after renaming the rule without touching the action', async () => {
      await page.testSubj.locator('ruleDetailsNameInput').fill(updatedRuleName);
      await page.testSubj.click('rulePageFooterSaveButton');
      await expect(page.testSubj.locator('euiToastHeader__title')).toContainText(
        `Updated "${updatedRuleName}"`
      );
    });

    await test.step('persists postBlockkit and the original JSON', async () => {
      const { data: saved } = await apiServices.alerting.rules.get(rule.id);
      expect(saved.name).toBe(updatedRuleName);
      expect(saved.actions).toHaveLength(1);
      expect(saved.actions[0].params).toMatchObject({
        subAction: 'postBlockkit',
        subActionParams: { channelNames: ['#general'], text: BLOCK_KIT_MESSAGE },
      });
    });
  });

  // TODO: Add a test that creates a Slack API connector via the UI:
  //   - click the Slack API card
  //   - fill `secrets.token-input`
  //   - save and assert toast + list entry with type 'Slack API'
});
