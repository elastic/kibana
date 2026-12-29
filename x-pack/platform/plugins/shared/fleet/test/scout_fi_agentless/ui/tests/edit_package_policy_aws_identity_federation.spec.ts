/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPlaywrightTagsFor, test } from '@kbn/scout';
import type { ScoutPage } from '@kbn/scout';
import { expect } from '@kbn/scout/ui';

import { AWS_IDENTITY_FEDERATION_ENABLED_FLAG } from '../../../../common';
import { ENABLE_IAC_PROVISIONER_FLAG } from '../../../../common/constants';
import { mockPackagePoliciesEmpty } from '../../../scout/ui/fixtures/mocks';
import { AWS_PACKAGE_READY_TIMEOUT_MS, waitForAwsPackage } from '../fixtures/aws_package';
import {
  callbackAvailabilityRoute,
  callbackToken,
  callbackUrlFor,
  mockCallbackAvailable,
  mockCallbackRecord,
  type CallbackRecordMock,
} from '../fixtures/callback_record';

const policyId = 'agentless-policy-1';
const editPath = `integrations/edit-integration/${policyId}?isAgentless=true`;
const credentialSelector = 'varGroupSelector-credential_type';
const identitySelect = 'aws-cloud-connector-super-select';
const callout = 'cloudConnectorIacCheckCallout';
const updateStackButton = 'cloudConnectorIacCheckUpdateStackButton';
const waitingForReport = 'cloudConnectorIacCheckWaitingForReport';
const stopWaitingButton = 'cloudConnectorIacCheckStopWaitingButton';
const updatedCallout = 'cloudConnectorIacCheckUpdatedCallout';
const templateErrorCallout = 'cloudConnectorIacCheckTemplateErrorCallout';
const inputLockedCallout = 'inputToggleLockedCallout';
// The page polls the callback record every 3 seconds.
const CALLBACK_POLL_TIMEOUT_MS = 20_000;
const saveButton = 'saveIntegration';
// Only the shared setup renders this; the older form shows the same tabs and picker.
const sharedExistingIdentity = 'awsIdentityFederationSetup-existingIdentity';
const wideningInputSwitch = { name: 'Collect billing metrics' };
const awsConsole = /console\.aws\.amazon\.com/;
const renderTemplateRoute = '**/internal/fleet/iac_provisioner/render_template';
const identitiesRoute = /\/api\/fleet\/cloud_connectors(\?.*)?$/;
const identityRoute = /\/api\/fleet\/cloud_connectors\/[^/?]+(\?.*)?$/;
const verifyIacKeyRoute = /\/internal\/fleet\/cloud_connectors\/([^/]+)\/verify_iac_key/;
const agentlessPolicyRoute = new RegExp(`/api/fleet/managed_integrations/${policyId}(\\?.*)?$`);

const roleArn = 'arn:aws:iam::123456789012:role/ElasticFederatedIdentity';
const stackArnA =
  'arn:aws:cloudformation:us-east-1:123456789012:stack/elastic-federated-identity-a/1a2b3c4d';
const stackArnB =
  'arn:aws:cloudformation:us-east-1:123456789012:stack/elastic-federated-identity-b/5e6f7a8b';

const storedIdentity = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  cloudProvider: 'aws',
  accountType: 'single-account',
  vars: { role_arn: { type: 'text', value: roleArn } },
  packagePolicyCount: 1,
  created_at: '2026-11-26T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
  ...extra,
});

/** What the verify route reports for an identity: its stack, and whether it covers more than GuardDuty. */
interface IdentityCoverage {
  deploymentId?: string;
  coversWidened: boolean;
  noKey?: boolean;
  /** The saved policy collects CloudWatch logs and metrics, and the stack grants both. */
  deployedForCloudwatchLogsAndMetrics?: boolean;
  /**
   * Another policy on the identity collects CloudTrail; its stack grants GuardDuty and CloudTrail.
   * The server merges that policy's inputs with the ones sent for the edited policy.
   */
  sharedWithCloudtrailPolicy?: boolean;
}

const cloudtrailPolicySet = {
  name: 'aws',
  policyTemplates: [{ name: 'cloudtrail', enabledInputs: ['aws-s3'] }],
};

async function mockIdentityStore(
  page: ScoutPage,
  identities: Array<Record<string, unknown>>,
  // Left out of the list (a later page, or filtered out) but still readable by id.
  { unlisted = [] }: { unlisted?: string[] } = {}
) {
  const updates: Array<{ id: string; body: Record<string, unknown> }> = [];
  await page.route(identitiesRoute, async (route, request) => {
    if (request.method() !== 'GET') {
      await route.continue();
      return;
    }
    const listed = identities.filter(({ id }) => !unlisted.includes(id as string));
    await route.fulfill({
      json: { items: listed, total: identities.length, page: 1, perPage: 20 },
    });
  });
  await page.route(identityRoute, async (route, request) => {
    const id = new URL(request.url()).pathname.split('/').pop() ?? '';
    const item = identities.find((i) => i.id === id) ?? { id };
    if (request.method() === 'PUT') {
      const body = request.postDataJSON() as Record<string, unknown>;
      updates.push({ id, body });
      // Stored as the server would, so the next read and check see the change.
      Object.assign(item, body);
    }
    await route.fulfill({ json: { item } });
  });
  // The identity details flyout lists the policies that use the identity.
  await page.route(/\/api\/fleet\/cloud_connectors\/[^/]+\/usage(\?.*)?$/, (route) =>
    route.fulfill({ json: { items: [], total: 0, page: 1, perPage: 10 } })
  );
  return { updates };
}

const guarddutySavedSet = {
  name: 'aws',
  policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }],
};
const cloudwatchSavedSet = {
  name: 'aws',
  policyTemplates: [{ name: 'cloudwatch', enabledInputs: ['aws-cloudwatch', 'aws/metrics'] }],
};

/**
 * Answers the template check as the server does: it merges the identity's saved policies (this
 * policy's saved inputs included, until the edit is saved) with the inputs the page sends, and
 * compares the template for that set with the deployed one. The answer carries the merged set,
 * which a stack update renders.
 */
async function mockVerify(page: ScoutPage, coverage: Record<string, IdentityCoverage>) {
  const requests: Array<Record<string, any>> = [];
  await page.route(verifyIacKeyRoute, async (route, request) => {
    requests.push((request.postDataJSON() as Record<string, any>) ?? {});
    const [, connectorId] = new URL(request.url()).pathname.match(verifyIacKeyRoute) ?? [];
    const identity = coverage[connectorId];
    const sent = ((request.postDataJSON() as Record<string, any>)?.integrations ?? []) as Array<{
      policyTemplates?: Array<{ name: string }>;
    }>;
    const saved = identity?.deployedForCloudwatchLogsAndMetrics
      ? cloudwatchSavedSet
      : guarddutySavedSet;
    const merged = [
      ...(identity?.sharedWithCloudtrailPolicy ? [cloudtrailPolicySet] : []),
      saved,
      ...sent,
    ];
    // The deployed stack grants the saved set (and CloudTrail when shared): anything else widens.
    const grantedTemplates = new Set([
      ...saved.policyTemplates.map(({ name }) => name),
      ...(identity?.sharedWithCloudtrailPolicy ? ['cloudtrail'] : []),
    ]);
    const isWidened = sent.some((integration) =>
      (integration.policyTemplates ?? []).some((template) => !grantedTemplates.has(template.name))
    );
    const base = {
      region: 'us-east-1',
      integrations: merged,
      deploymentId: identity?.deploymentId,
    };
    if (identity?.noKey) {
      await route.fulfill({
        json: { ...base, matches: false, reason: 'no_key', outcome: 'no_key' },
      });
      return;
    }
    if (isWidened && !identity?.coversWidened) {
      await route.fulfill({
        json: { ...base, matches: false, reason: 'key_mismatch', outcome: 'key_mismatch' },
      });
      return;
    }
    await route.fulfill({ json: { ...base, matches: true, outcome: 'matches' } });
  });
  return requests;
}

/** Serves the saved agentless policy and captures what the page saves back. */
async function mockAgentlessPolicy(
  page: ScoutPage,
  packageVersion: string,
  connectorId: string,
  { cloudwatch = false }: { cloudwatch?: boolean } = {}
) {
  const saved: Array<Record<string, any>> = [];
  const guarddutyInputs = {
    'guardduty-httpjson': {
      enabled: true,
      streams: {
        'aws.guardduty': {
          enabled: true,
          vars: { detector_id: '12abc34d567e8fa901bc2d34', aws_region: 'us-east-1' },
        },
      },
    },
    'guardduty-aws-s3': {
      enabled: false,
      streams: { 'aws.guardduty': { enabled: false } },
    },
  };
  // Agentless saves one policy template; this one has two inputs, so one can be turned off.
  const cloudwatchInputs = {
    'cloudwatch-aws-cloudwatch': {
      enabled: true,
      streams: {
        'aws.cloudwatch_logs': {
          enabled: true,
          vars: {
            log_group_arn: 'arn:aws:logs:us-east-1:123456789012:log-group:test:*',
            tags: ['forwarded'],
            preserve_original_event: false,
            'data_stream.dataset': 'aws.cloudwatch_logs',
          },
        },
      },
    },
    'cloudwatch-aws/metrics': {
      enabled: true,
      streams: {
        'aws.cloudwatch_metrics': {
          enabled: true,
          vars: {
            period: '300s',
            metrics:
              '- namespace: AWS/EC2\n  resource_type: ec2:instance\n  name:\n    - CPUUtilization',
          },
        },
      },
    },
  };
  const policy = {
    id: policyId,
    name: 'aws-guardduty-1',
    namespace: 'default',
    description: '',
    package: { name: 'aws', title: 'AWS', version: packageVersion },
    vars: { role_arn: roleArn, supports_identity_federation: true },
    var_group_selections: { credential_type: 'identity_federation' },
    inputs: cloudwatch ? cloudwatchInputs : guarddutyInputs,
    cloud_connector: { enabled: true, cloud_connector_id: connectorId },
    created_at: '2026-11-26T10:00:00.000Z',
    created_by: 'elastic',
    updated_at: '2026-11-26T10:00:00.000Z',
    updated_by: 'elastic',
  };
  await page.route(agentlessPolicyRoute, async (route, request) => {
    if (request.method() === 'GET') {
      await route.fulfill({ json: { item: policy } });
      return;
    }
    if (request.method() === 'PUT') {
      const body = request.postDataJSON() as Record<string, any>;
      saved.push(body);
      await route.fulfill({ json: { item: { ...policy, ...body, id: policyId } } });
      return;
    }
    await route.continue();
  });
  return saved;
}

/**
 * Answers the stack-update launch: the render requests, which carry the set the template grants,
 * and the record the updated stack reports to. The report is for `reportFor`'s stack.
 */
async function mockUpdateLaunch(
  page: ScoutPage,
  {
    reportFor = { connectorId: 'connector-a', stackArn: stackArnA },
    onReceived,
  }: { reportFor?: { connectorId: string; stackArn: string }; onReceived?: () => void } = {}
) {
  const renders: Array<Record<string, any>> = [];
  await mockCallbackAvailable(page);
  const record = await mockCallbackRecord(page, {
    report: {
      cloud_connector_id: reportFor.connectorId,
      role_arn: roleArn,
      stack_arn: reportFor.stackArn,
    },
    onReceived,
  });
  await page.route(renderTemplateRoute, (route, request) => {
    renders.push((request.postDataJSON() as Record<string, any>) ?? {});
    return route.fulfill({
      json: {
        render: true,
        templateSha: 'sha256:test-template',
        artifactUrl: 'https://rendered-templates.example.com/identity-federation.yml?sig=test',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        blueprint: { id: 'aws/workload_identity_federation', version: '1.4.0' },
      },
    });
  });
  await page
    .context()
    .route(awsConsole, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html><body>AWS console</body></html>' })
    );
  return { renders, record };
}

async function openEdit(page: ScoutPage) {
  await page.gotoApp(editPath);
  await expect(page.getByTestId(identitySelect)).toBeVisible();
}

async function selectIdentity(page: ScoutPage, name: RegExp) {
  await page.getByTestId(identitySelect).click();
  await page.getByRole('option', { name }).click();
}

async function enableWideningInput(page: ScoutPage) {
  await page.getByRole('switch', wideningInputSwitch).click();
}

/** The edit page enables Save only once something changed. */
async function editDescription(page: ScoutPage) {
  await page.getByTestId('packagePolicyDescriptionInput').fill('Edited in Scout');
}

async function saveAndCapture(page: ScoutPage, saved: Array<Record<string, any>>) {
  await page.getByTestId(saveButton).click();
  await expect.poll(() => saved.length).toBe(1);
  return saved[0];
}

/**
 * Launches the stack update and checks the console opened on the identity's stack, told to
 * report to a record made for that identity.
 */
async function launchUpdate(
  page: ScoutPage,
  {
    record,
    connectorId,
    stackArn,
  }: { record: CallbackRecordMock; connectorId: string; stackArn: string }
) {
  const recordsBefore = record.created.length;
  const popupPromise = page.waitForEvent('popup');
  await page.getByTestId(updateStackButton).click();
  const popup = await popupPromise;
  await popup.waitForURL(awsConsole);
  expect(popup.url()).toContain('stacks/update');
  expect(decodeURIComponent(popup.url())).toContain(stackArn);
  expect(record.created).toHaveLength(recordsBefore + 1);
  expect(record.created.at(-1)).toMatchObject({ cloud_connector_id: connectorId });
  const stackParams = new URLSearchParams(new URL(popup.url()).hash.split('?')[1]);
  expect(stackParams.getAll('param_ElasticCallbackUrl')).toStrictEqual([
    callbackUrlFor(record.latestId()),
  ]);
  expect(stackParams.getAll('param_ElasticCallbackToken')).toStrictEqual([callbackToken]);
}

test.describe(
  'AWS Identity Federation on the edit package policy page',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    let packageVersion: string;

    test.beforeAll(async ({ kbnClient }) => {
      test.setTimeout(AWS_PACKAGE_READY_TIMEOUT_MS);
      packageVersion = await waitForAwsPackage(kbnClient);
    });

    test.beforeEach(async ({ browserAuth, page }) => {
      await browserAuth.loginAsAdmin();
      await mockPackagePoliciesEmpty(page);
    });

    test.afterEach(async ({ apiServices }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: null,
          [ENABLE_IAC_PROVISIONER_FLAG]: null,
        },
      });
    });

    const setFlags = async (
      apiServices: { core: { settings: (s: Record<string, unknown>) => Promise<unknown> } },
      { release = true, provisioner = true } = {}
    ) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: release,
          [ENABLE_IAC_PROVISIONER_FLAG]: provisioner,
        },
      });
    };

    const identityA = storedIdentity('connector-a', 'First', {
      iac_deployment_id: stackArnA,
      iac_key: 'sha256:a-template',
    });
    const identityB = storedIdentity('connector-b', 'Second', {
      iac_deployment_id: stackArnB,
      iac_key: 'sha256:b-template',
    });

    test('opens with the saved identity locked to Existing Identity and saves it', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);

      await expect(page.getByTestId(sharedExistingIdentity)).toBeVisible();
      // The first verdict has landed: Save is no longer held by the pending check.
      await expect(page.getByTestId(sharedExistingIdentity)).toHaveAttribute(
        'data-iac-check-verdict',
        'valid'
      );
      await expect(page.getByTestId(identitySelect)).toContainText('First');
      await expect(page.getByTestId(credentialSelector)).toBeDisabled();
      await expect(page.getByRole('tab', { name: 'New Identity' })).toBeDisabled();
      await expect(page.getByTestId(callout)).toHaveCount(0);
      // Opening the page re-attaches the same identity; that alone must not count as an edit.
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await editDescription(page);
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({
        enabled: true,
        cloud_connector_id: 'connector-a',
      });
    });

    test('saves a rename for a policy saved by the older form, with the update callout as a notice', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [
        storedIdentity('connector-a', 'First', { iac_deployment_id: stackArnA }),
      ]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: false, noKey: true },
      });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await expect(page.getByTestId(identitySelect)).toContainText('First');
      // Nothing the identity grants changes, so the out-of-date template does not hold Save, and
      // the callout says the update is available rather than required.
      await expect(page.getByTestId(callout)).toContainText(
        'CloudFormation stack update available'
      );
      await expect(page.getByTestId(callout)).toContainText('You can save.');

      await editDescription(page);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('holds Save for a policy saved by the older form once its inputs change, until its stack is updated', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [
        storedIdentity('connector-a', 'First', { iac_deployment_id: stackArnA }),
      ]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: false, noKey: true },
      });
      const { record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      // As saved, the out-of-date template does not hold Save.
      await expect(page.getByTestId(callout)).toContainText(
        'CloudFormation stack update available'
      );

      // Changing the inputs does: the update is now required.
      await enableWideningInput(page);
      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('saves an input turned off without a stack update', async ({ apiServices, page }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, {
        'connector-a': {
          deploymentId: stackArnA,
          coversWidened: false,
          deployedForCloudwatchLogsAndMetrics: true,
        },
      });
      const { renders } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a', {
        cloudwatch: true,
      });

      await openEdit(page);
      await expect(page.getByTestId(sharedExistingIdentity)).toHaveAttribute(
        'data-iac-check-verdict',
        'valid'
      );

      await page.getByRole('switch', { name: 'Collect metrics from CloudWatch' }).click();

      // Until the edit is saved the policy still collects metrics, so the stack keeps granting
      // them: no update is asked for before Save.
      await expect(page.getByTestId(sharedExistingIdentity)).toHaveAttribute(
        'data-iac-check-verdict',
        'valid'
      );
      await expect(page.getByTestId(callout)).toHaveCount(0);
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
      // The identity now grants more than its policies need; the daily IaC check records that.
      expect(renders).toHaveLength(0);
    });

    test('holds Save when an enabled input widens the saved identity, until its stack update is launched', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      const store = await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const { record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);

      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      expect(store.updates).toHaveLength(0);

      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
      // The launch made a record, so the stack's report is what records the template, not the save.
      await expect(page.getByTestId('globalToastList')).toContainText('Successfully updated');
      expect(store.updates).toHaveLength(0);
    });

    test('points to the identity details when a widened identity has no stack ARN', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [
        storedIdentity('connector-a', 'First', { iac_key: 'sha256:a-template' }),
      ]);
      await mockVerify(page, { 'connector-a': { coversWidened: false } });
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);

      await expect(page.getByTestId(callout)).toContainText(
        "The stack ARN for this identity isn't recorded"
      );
      await expect(page.getByTestId(updateStackButton)).toHaveCount(0);
      await editDescription(page);
      await expect(page.getByTestId(saveButton)).toBeDisabled();
    });

    test('saves a switch to another identity that covers the inputs', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: false },
        'connector-b': { deploymentId: stackArnB, coversWidened: true },
      });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await selectIdentity(page, /Second/);

      await expect(page.getByTestId(callout)).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({
        enabled: true,
        cloud_connector_id: 'connector-b',
      });
    });

    test('holds Save after switching to an identity whose template does not cover the inputs', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: true },
        'connector-b': { deploymentId: stackArnB, coversWidened: false },
      });
      const { record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await expect(page.getByTestId(callout)).toHaveCount(0);

      await selectIdentity(page, /Second/);

      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await launchUpdate(page, { record, connectorId: 'connector-b', stackArn: stackArnB });
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-b' });
    });

    test('holds Save when an input widens a switched-to identity', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: false },
        'connector-b': { deploymentId: stackArnB, coversWidened: false },
      });
      const { record } = await mockUpdateLaunch(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await selectIdentity(page, /Second/);
      await expect(page.getByTestId(saveButton)).toBeEnabled();

      await enableWideningInput(page);

      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId(saveButton)).toBeDisabled();
      await launchUpdate(page, { record, connectorId: 'connector-b', stackArn: stackArnB });
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('shows the shared setup without a template check when the provisioner flag is off', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices, { provisioner: false });
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);

      await expect(page.getByTestId(sharedExistingIdentity)).toBeVisible();
      await expect(page.getByTestId(identitySelect)).toContainText('First');
      await expect(page.getByTestId(callout)).toHaveCount(0);
      await editDescription(page);
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('keeps a saved identity editable when the release flag is off', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices, { release: false });
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);

      await expect(page.getByTestId(sharedExistingIdentity)).toBeVisible();
      await expect(page.getByTestId(identitySelect)).toContainText('First');
      await editDescription(page);
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('saves an edit with every input off, offering no stack update, when another policy uses the identity', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      const verifyRequests = await mockVerify(page, {
        'connector-a': {
          deploymentId: stackArnA,
          coversWidened: true,
          sharedWithCloudtrailPolicy: true,
        },
      });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      // The first verdict has landed: Save is no longer held by the pending check.
      await expect(page.getByTestId(sharedExistingIdentity)).toHaveAttribute(
        'data-iac-check-verdict',
        'valid'
      );

      await page.getByRole('switch', { name: 'Collect Amazon GuardDuty logs via API' }).click();

      // Saving pauses collection; no update is offered before Save, so the stack keeps granting
      // what the saved GuardDuty input uses until the edit is saved.
      await expect(page.getByTestId('identityFederationNoInputsCallout')).toContainText(
        'Saving pauses collection'
      );
      await expect(page.getByTestId(callout)).toHaveCount(0);
      await expect(page.getByTestId(updateStackButton)).toHaveCount(0);
      expect(verifyRequests.filter((request) => request.integrations?.length === 0)).toHaveLength(
        0
      );
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('grants both inputs when one is swapped for another, until the swap is saved', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const { renders, record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await page.getByRole('switch', { name: 'Collect Amazon GuardDuty logs via API' }).click();

      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      // The saved policy still collects GuardDuty until the swap is saved, so the update keeps it.
      const rendered = JSON.stringify(renders.at(-1)?.integrations);
      expect(rendered).toContain('billing');
      expect(rendered).toContain('guardduty');
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('offers the stack update once the stack ARN is added in the identity details, without a reload', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [storedIdentity('connector-a', 'First')]);
      const coverage: Record<string, IdentityCoverage> = {
        'connector-a': { coversWidened: false, noKey: true },
      };
      await mockVerify(page, coverage);
      const { record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await expect(page.getByTestId(callout)).toContainText(
        'CloudFormation stack update available'
      );
      await expect(page.getByTestId(updateStackButton)).toHaveCount(0);

      // The identity's stack ARN is recorded from its details, as the callout says.
      coverage['connector-a'].deploymentId = stackArnA;
      await page.getByTestId('cloudConnectorEditIcon-connector-a').click();
      await page.getByTestId('cloudConnectorIacDeploymentIdInput').fill(stackArnA);
      await page.getByTestId('cloudConnectorFooterSaveButton').click();
      await page.getByTestId('cloudConnectorPoliciesFlyoutCloseButton').click();

      await expect(page.getByTestId(updateStackButton)).toBeVisible();
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      // Nothing else is edited, and the launch made a record for the stack's report to write the
      // identity: the page has nothing to save.
      await expect(page.getByTestId(waitingForReport)).toBeVisible();
      await expect(page.getByTestId(saveButton)).toBeDisabled();
      expect(saved).toHaveLength(0);
    });

    /**
     * The update as the stack reports it: the record is received, and the server has recorded the
     * template on the identity, so the next check finds it covers the widened set.
     */
    const mockReportedUpdate = async (page: ScoutPage) => {
      const coverage: Record<string, IdentityCoverage> = {
        'connector-a': { deploymentId: stackArnA, coversWidened: false },
      };
      await mockVerify(page, coverage);
      return mockUpdateLaunch(page, {
        onReceived: () => {
          coverage['connector-a'].coversWidened = true;
        },
      });
    };

    test('waits for the updated stack to report, then says it did, without writing the identity itself', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      const store = await mockIdentityStore(page, [identityA]);
      const { record } = await mockReportedUpdate(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });

      await expect(page.getByTestId(waitingForReport)).toContainText(
        'Waiting for CloudFormation to report the updated stack'
      );
      await expect(page.getByTestId(saveButton)).toBeEnabled();

      record.status = 'received';

      await expect(page.getByTestId(updatedCallout)).toContainText('CloudFormation stack updated', {
        timeout: CALLBACK_POLL_TIMEOUT_MS,
      });
      await expect(page.getByTestId(callout)).toHaveCount(0);
      await expect(page.getByTestId('globalToastList')).toContainText(
        'CloudFormation stack updated'
      );
      // The server recorded the template from the report; the page has nothing to write.
      expect(store.updates).toHaveLength(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('launches without callback parameters, and waits for nothing, when Kibana cannot receive the report', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      const store = await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const { record } = await mockUpdateLaunch(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');
      // Registered last, so it answers instead of the launch mock's availability.
      await page.route(callbackAvailabilityRoute, (route) =>
        route.fulfill({
          json: {
            available: false,
            reason: 'Kibana has no public URL: server.publicBaseUrl is not set.',
          },
        })
      );

      await openEdit(page);
      await enableWideningInput(page);
      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(updateStackButton).click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);

      expect(popup.url()).toContain('stacks/update');
      expect(popup.url()).not.toContain('param_ElasticCallbackUrl');
      expect(popup.url()).not.toContain('param_ElasticCallbackToken');
      expect(record.created).toHaveLength(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);

      // No stack can report to this Kibana, so the save is the one writer of the launched template.
      await saveAndCapture(page, saved);
      await expect
        .poll(() => store.updates)
        .toStrictEqual([
          { id: 'connector-a', body: expect.objectContaining({ iac_key: 'sha256:test-template' }) },
        ]);
    });

    test('closes the console tab and shows the error when the record cannot be created', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      await mockUpdateLaunch(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');
      // Registered last, so it answers the record request instead of the launch mock.
      await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-a', role_arn: roleArn, stack_arn: stackArnA },
        createStatus: 500,
      });

      await openEdit(page);
      await enableWideningInput(page);
      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(updateStackButton).click();
      const popup = await popupPromise;

      // The tab is opened on the click and closed once the launch fails, before any console URL.
      // The launch may have failed, and closed the tab, before the click even resolved.
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expect(page.getByTestId(templateErrorCallout)).toBeVisible();
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);
      // Nothing was launched: Save stays held on the update.
      await expect(page.getByTestId(saveButton)).toBeDisabled();
    });

    test("drops the wait when another identity is selected, and never shows the first one's report on it", async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB]);
      await mockVerify(page, {
        'connector-a': { deploymentId: stackArnA, coversWidened: false },
        'connector-b': { deploymentId: stackArnB, coversWidened: true },
      });
      const { record } = await mockUpdateLaunch(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      await expect(page.getByTestId(waitingForReport)).toBeVisible();
      await expect
        .poll(() => record.polls, { timeout: CALLBACK_POLL_TIMEOUT_MS })
        .toBeGreaterThan(0);

      await selectIdentity(page, /Second/);

      // The second identity covers the inputs: no callout, no wait, and no more polling.
      await expect(page.getByTestId(callout)).toHaveCount(0);
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);
      const pollsAtSwitch = record.polls;
      record.status = 'received';
      await page.waitForTimeout(7_000);
      expect(record.polls).toBe(pollsAtSwitch);
      await expect(page.getByTestId(updatedCallout)).toHaveCount(0);
      await expect(page.getByTestId('globalToastList')).not.toContainText(
        'CloudFormation stack updated'
      );
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('locks the inputs while the update waits to be reported, and unlocks them when the wait is stopped', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const { record } = await mockUpdateLaunch(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');
      const wideningSwitch = page.getByRole('switch', wideningInputSwitch);

      await openEdit(page);
      await enableWideningInput(page);
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });

      // The launched template grants the inputs enabled at launch, so they cannot change meanwhile.
      await expect(page.getByTestId(inputLockedCallout)).toBeVisible();
      await expect(wideningSwitch).toBeDisabled();

      await page.getByTestId(stopWaitingButton).click();

      await expect(page.getByTestId(inputLockedCallout)).toHaveCount(0);
      await expect(wideningSwitch).toBeEnabled();
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);
      expect(record.cancelled).toStrictEqual([record.latestId()]);
      // The launch still counts: the user may finish in the console on their own.
      await expect(page.getByTestId(callout)).toContainText('CloudFormation stack update opened');
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('leaves the identity as the report recorded it when the edit is cancelled', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      const store = await mockIdentityStore(page, [identityA]);
      const { record } = await mockReportedUpdate(page);
      await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      record.status = 'received';
      await expect(page.getByTestId(updatedCallout)).toBeVisible({
        timeout: CALLBACK_POLL_TIMEOUT_MS,
      });

      // The bottom bar's Cancel; the header has a Cancel link of its own, back to the policies.
      await page
        .getByRole('region', { name: 'Page level controls' })
        .getByRole('link', { name: 'Cancel' })
        .click();
      // The edited inputs are unsaved, so leaving asks to discard them.
      await page.getByRole('button', { name: 'Confirm' }).click();

      await expect(page.getByTestId(saveButton)).toHaveCount(0);
      // The identity keeps what the stack reported: the page neither wrote nor reverted it.
      expect(store.updates).toHaveLength(0);
    });

    test('saves after the stack reported without writing the template again', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      const store = await mockIdentityStore(page, [identityA]);
      const { record } = await mockReportedUpdate(page);
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await enableWideningInput(page);
      await launchUpdate(page, { record, connectorId: 'connector-a', stackArn: stackArnA });
      record.status = 'received';
      await expect(page.getByTestId(updatedCallout)).toBeVisible({
        timeout: CALLBACK_POLL_TIMEOUT_MS,
      });

      const body = await saveAndCapture(page, saved);

      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
      // The report recorded the template; the save has nothing to write.
      await expect(page.getByTestId('globalToastList')).toContainText('Successfully updated');
      expect(store.updates).toHaveLength(0);
      await expect(page.getByTestId('globalToastList')).not.toContainText(/could not|failed/i);
    });

    test('keeps a saved identity that the identity list leaves out', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA, identityB], { unlisted: ['connector-a'] });
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);

      // The first verdict has landed: Save is no longer held by the pending check.
      await expect(page.getByTestId(sharedExistingIdentity)).toHaveAttribute(
        'data-iac-check-verdict',
        'valid'
      );
      await expect(page.getByTestId(identitySelect)).toContainText('First');
      await expect(page.getByTestId(callout)).toHaveCount(0);
      // Opening the page must not detach it: nothing changed yet.
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await editDescription(page);
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
    });

    test('saves an edit with every input off on the only policy using the identity, pausing collection', async ({
      apiServices,
      page,
    }) => {
      await setFlags(apiServices);
      await mockIdentityStore(page, [identityA]);
      await mockVerify(page, { 'connector-a': { deploymentId: stackArnA, coversWidened: false } });
      const saved = await mockAgentlessPolicy(page, packageVersion, 'connector-a');

      await openEdit(page);
      await page.getByRole('switch', { name: 'Collect Amazon GuardDuty logs via API' }).click();

      await expect(page.getByTestId('identityFederationNoInputsCallout')).toContainText(
        'Saving pauses collection'
      );
      const body = await saveAndCapture(page, saved);
      expect(body.cloud_connector).toMatchObject({ cloud_connector_id: 'connector-a' });
      // The managed integrations API takes inputs keyed by id, as the saved policy was served.
      expect(body.inputs?.['guardduty-httpjson']?.enabled).toBe(false);
    });
  }
);
