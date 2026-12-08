/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CreateAgentlessPolicyRequest } from '@kbn/fleet-plugin/common/types/rest_spec/agentless_policy';
import { spaceTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/ui';
import { createMockAgentlessPolicyResponse, mockPackagePoliciesEmpty } from '../../fixtures/mocks';

type AgentlessPolicyRequestBody = CreateAgentlessPolicyRequest['body'];

const policyId = 'cspm-agentless-policy-1';
const existingConnectorId = 'existing-aws-connector-id';
const existingConnectorName = 'My Existing AWS Connector';
const AWS_CLOUD_CONNECTOR_SUPER_SELECT = 'aws-cloud-connector-super-select';
// Rendered only by Fleet's shared AWS Identity Federation setup, which CSPM must not get.
const SHARED_IDENTITY_FEDERATION_SETUP = 'awsIdentityFederationSetup-existingIdentity';
// The create page enables Save once the connector is selected; the save request follows the click.
const SAVE_ENABLED_TIMEOUT_MS = 10_000;
const SAVE_REQUEST_TIMEOUT_MS = 30_000;

const existingAwsConnector = {
  id: existingConnectorId,
  name: existingConnectorName,
  cloudProvider: 'aws',
  accountType: 'organization-account',
  packagePolicyCount: 1,
  created_at: '2026-11-26T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
  namespace: 'default',
  vars: {
    role_arn: { type: 'text', value: 'arn:aws:iam::123456789012:role/ExistingRole' },
    external_id: {
      type: 'password',
      value: { isSecretRef: true, id: 'secret-ref-id' },
      frozen: true,
    },
  },
};

/**
 * The edit page for a CSPM agentless policy saved with a cloud connector keeps CSPM's own cloud
 * connector form. The saved policy is the request the create page sends when reusing a connector,
 * served back by the mocked managed integrations API, so its shape is the one CSPM really saves.
 */
spaceTest.describe(
  'Cloud Connectors - Edit a policy saved with a connector',
  { tag: [...tags.stateful.classic, ...tags.serverless.security.complete] },
  () => {
    spaceTest.beforeEach(async ({ browserAuth }) => {
      await browserAuth.loginAsAdmin();
    });

    spaceTest(
      'AWS CSPM - the edit page shows the saved connector in the CSPM form',
      async ({ pageObjects, page }) => {
        let savedPolicy: Record<string, unknown> | undefined;

        await mockPackagePoliciesEmpty(page);
        await page.route(/\/api\/fleet\/cloud_connectors/, async (route, request) => {
          if (request.method() !== 'GET') {
            await route.continue();
            return;
          }
          if (request.url().includes('/usage')) {
            await route.fulfill({
              json: {
                items: [
                  {
                    id: 'policy-1',
                    name: 'cspm-policy',
                    package: { name: 'cloud_security_posture', title: 'CSPM' },
                  },
                ],
              },
            });
            return;
          }
          await route.fulfill({ json: { items: [existingAwsConnector] } });
        });
        await page.route(/\/api\/fleet\/managed_integrations/, async (route, request) => {
          if (request.method() === 'POST') {
            const body = request.postDataJSON() as AgentlessPolicyRequestBody;
            const { item } = createMockAgentlessPolicyResponse(body, existingConnectorId);
            savedPolicy = { ...item, id: policyId };
            await route.fulfill({ json: { item: savedPolicy } });
            return;
          }
          if (request.method() === 'GET' && savedPolicy) {
            await route.fulfill({ json: { item: savedPolicy } });
            return;
          }
          await route.continue();
        });

        await pageObjects.cspmIntegrationPage.navigate();
        await pageObjects.cspmIntegrationPage.selectProvider('aws');
        await pageObjects.cspmIntegrationPage.selectAccountType('aws', 'organization');
        await pageObjects.cspmIntegrationPage.selectSetupTechnology('agentless');
        await page.getByTestId('createPackagePolicySaveButton').waitFor({ state: 'visible' });
        await pageObjects.cspmIntegrationPage.selectExistingCloudConnector(
          'aws',
          existingConnectorName
        );
        await pageObjects.cspmIntegrationPage.fillIntegrationName(`aws-cspm-edit-${Date.now()}`);
        await expect(page.getByTestId('createPackagePolicySaveButton')).toBeEnabled({
          timeout: SAVE_ENABLED_TIMEOUT_MS,
        });
        await pageObjects.cspmIntegrationPage.saveIntegration();
        await expect.poll(() => savedPolicy, { timeout: SAVE_REQUEST_TIMEOUT_MS }).toBeDefined();

        await page.gotoApp(`integrations/edit-integration/${policyId}?isAgentless=true`);

        await expect(page.getByTestId(AWS_CLOUD_CONNECTOR_SUPER_SELECT)).toContainText(
          existingConnectorName
        );
        await expect(page.getByTestId(SHARED_IDENTITY_FEDERATION_SETUP)).toHaveCount(0);
      }
    );
  }
);
