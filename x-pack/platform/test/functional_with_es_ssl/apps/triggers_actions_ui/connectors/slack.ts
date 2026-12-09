/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { FtrProviderContext } from '../../../ftr_provider_context';
import { ObjectRemover } from '../../../lib/object_remover';
import { generateUniqueKey } from '../../../lib/get_test_data';
import { createSlackConnectorAndObjectRemover, getConnectorByName } from './utils';

export default ({ getPageObjects, getService }: FtrProviderContext) => {
  const testSubjects = getService('testSubjects');
  const browser = getService('browser');
  const comboBox = getService('comboBox');
  const pageObjects = getPageObjects(['common', 'triggersActionsUI', 'header']);
  const find = getService('find');
  const retry = getService('retry');
  const supertest = getService('supertest');
  const actions = getService('actions');
  const rules = getService('rules');
  const toasts = getService('toasts');
  const channel = { id: 'C0123456789', name: 'general' };
  let objectRemover: ObjectRemover;

  describe('Slack', () => {
    before(async () => {
      objectRemover = await createSlackConnectorAndObjectRemover({ getService });
    });

    after(async () => {
      await objectRemover.removeAll();
    });

    describe('connector page', () => {
      beforeEach(async () => {
        await pageObjects.common.navigateToApp('triggersActionsConnectors');
      });

      it('should only show one slack connector', async () => {
        await testSubjects.click('createConnectorButton');
        await testSubjects.existOrFail('.slack-card');
        const slackApiCardExists = await testSubjects.exists('.slack_api-card');
        expect(slackApiCardExists).to.be(false);
      });

      it('should create the webhook connector', async () => {
        const connectorName = generateUniqueKey();
        await actions.slack.createNewWebhook({
          name: connectorName,
          url: 'https://test.com',
        });

        const toastTitle = await toasts.getTitleAndDismiss();
        expect(toastTitle).to.eql(`Created '${connectorName}'`);

        await pageObjects.triggersActionsUI.searchConnectors(connectorName);

        const searchResults = await pageObjects.triggersActionsUI.getConnectorsList();
        expect(searchResults).to.eql([
          {
            name: connectorName,
            actionType: 'Slack',
          },
        ]);
        const connector = await getConnectorByName(connectorName, supertest);
        objectRemover.add(connector.id, 'action', 'actions');
      });

      it('should create the web api connector', async () => {
        const connectorName = generateUniqueKey();
        await browser.interceptRequest(
          '*_slack_api/channels/_valid',
          (response) =>
            response.fulfill({
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(
                JSON.stringify({ validChannels: [channel], invalidChannels: [] })
              ).toString('base64'),
            }),
          async () => {
            await actions.slack.createNewWebAPI({
              name: connectorName,
              token: 'test-token',
              channel,
            });
          }
        );

        const toastTitle = await toasts.getTitleAndDismiss();
        expect(toastTitle).to.eql(`Created '${connectorName}'`);

        await pageObjects.triggersActionsUI.searchConnectors(connectorName);

        const searchResults = await pageObjects.triggersActionsUI.getConnectorsList();
        expect(searchResults).to.eql([
          {
            name: connectorName,
            actionType: 'Slack API',
          },
        ]);
        const connector = await getConnectorByName(connectorName, supertest);
        objectRemover.add(connector.id, 'action', 'actions');
        expect(connector.config.allowedChannels).to.eql([channel]);
      });
    });

    describe('rule creation', () => {
      const webhookConnectorName = generateUniqueKey();
      const webApiConnectorName = generateUniqueKey();
      let webApiAction: { id: string };
      let webhookAction: { id: string };

      const setupRule = async () => {
        const ruleName = generateUniqueKey();
        await retry.try(async () => {
          await rules.common.defineIndexThresholdAlert(ruleName);
        });
        return ruleName;
      };

      const getRuleIdByName = async (name: string) => {
        const response = await supertest
          .get(`/api/alerts/_find?search=${name}&search_fields=name`)
          .expect(200);
        return response.body.data[0].id;
      };

      const selectSlackConnectorInRuleAction = async ({
        connectorName,
      }: {
        connectorName: string;
      }) => {
        await testSubjects.click('ruleActionsAddActionButton');
        await testSubjects.existOrFail('ruleActionsConnectorsModal');
        await find.clickByButtonText(connectorName);
      };

      before(async () => {
        webApiAction = await actions.api.createConnector({
          name: webApiConnectorName,
          config: { allowedChannels: [channel] },
          secrets: { token: 'test-token' },
          connectorTypeId: '.slack_api',
        });

        webhookAction = await actions.api.createConnector({
          name: webhookConnectorName,
          config: {},
          secrets: { webhookUrl: 'https://test.com' },
          connectorTypeId: '.slack',
        });

        objectRemover.add(webhookAction.id, 'action', 'actions');
        objectRemover.add(webApiAction.id, 'action', 'actions');
        await pageObjects.common.navigateToApp('triggersActions');
      });

      it('should save webhook type slack connectors', async () => {
        const ruleName = await setupRule();

        await selectSlackConnectorInRuleAction({
          connectorName: webhookConnectorName,
        });
        await testSubjects.click('rulePageFooterSaveButton');
        const toastTitle = await toasts.getTitleAndDismiss();
        expect(toastTitle).to.eql(`Created rule "${ruleName}"`);

        await pageObjects.common.navigateToApp('triggersActions');
        await testSubjects.click('rulesTab');
        await pageObjects.triggersActionsUI.searchAlerts(ruleName);

        const ruleId = await getRuleIdByName(ruleName);
        objectRemover.add(ruleId, 'rule', 'alerting');

        const searchResults = await pageObjects.triggersActionsUI.getAlertsList();
        expect(searchResults.map(({ interval, name, tags }) => ({ interval, name, tags }))).to.eql([
          {
            interval: '1 min',
            name: `${ruleName}Index threshold`,
            tags: '',
          },
        ]);
      });

      it('should save a rule with a Slack Web API action', async () => {
        const ruleName = await setupRule();
        await selectSlackConnectorInRuleAction({
          connectorName: webApiConnectorName,
        });

        await comboBox.set('slackChannelsComboBox', `${channel.id} - ${channel.name}`);
        const message = 'Test alert message';
        await testSubjects.setValue('webApiTextTextArea', message);
        await testSubjects.click('rulePageFooterSaveButton');

        const toastTitle = await toasts.getTitleAndDismiss();
        expect(toastTitle).to.eql(`Created rule "${ruleName}"`);

        const ruleId = await getRuleIdByName(ruleName);
        objectRemover.add(ruleId, 'rule', 'alerting');
        const { body: rule } = await supertest.get(`/api/alerting/rule/${ruleId}`).expect(200);
        expect(rule.actions).to.have.length(1);
        expect(rule.actions[0].id).to.eql(webApiAction.id);
        expect(rule.actions[0].params).to.eql({
          subAction: 'postMessage',
          subActionParams: { channels: [], channelIds: [channel.id], text: message },
        });
      });
    });
  });
};
