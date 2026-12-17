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
import {
  mockCloudConnectorsEmpty,
  mockPackagePoliciesEmpty,
} from '../../../scout/ui/fixtures/mocks';
import { AWS_PACKAGE_READY_TIMEOUT_MS, waitForAwsPackage } from '../fixtures/aws_package';
import {
  callbackAvailabilityRoute,
  callbackToken,
  callbackUrlFor,
  mockCallbackAvailable,
  mockCallbackRecord,
} from '../fixtures/callback_record';

const credentialSelector = 'varGroupSelector-credential_type';
const launchButton = 'awsIdentityFederationSetup-launchCloudFormation';
const saveButton = 'createPackagePolicySaveButton';
const updateStackButton = 'cloudConnectorIacCheckUpdateStackButton';
const waitingForReport = 'cloudConnectorIacCheckWaitingForReport';
const stopWaitingButton = 'cloudConnectorIacCheckStopWaitingButton';
const updatedCallout = 'cloudConnectorIacCheckUpdatedCallout';
const templateErrorCallout = 'cloudConnectorIacCheckTemplateErrorCallout';
const inputLockedCallout = 'inputToggleLockedCallout';
const packageInfoRoute = /\/api\/fleet\/epm\/packages\/aws(\/[^/?]+)?(\?.*)?$/;
const awsConsole = /console\.aws\.amazon\.com/;
const renderTemplateRoute = '**/internal/fleet/iac_provisioner/render_template';
const renderedTemplateUrl =
  'https://rendered-templates.example.com/identity-federation.yml?sig=test';
const staticTemplate =
  'https://elastic-cspm-cft.s3.eu-central-1.amazonaws.com/cloudformation-federated-identity-wii-aws-9.6.0.yml';
// What newer package versions declare as the option's `iac_template_url`: a console quick-create
// link that carries the template.
const staticQuickCreateUrl = `https://console.aws.amazon.com/cloudformation/home#/stacks/quickcreate?templateURL=${encodeURIComponent(
  staticTemplate
)}`;

const roleArn = 'arn:aws:iam::123456789012:role/ElasticFederatedIdentity';
const stackArn =
  'arn:aws:cloudformation:us-east-1:123456789012:stack/elastic-federated-identity/1a2b3c4d';
const guardDutyIntegrations = [
  { name: 'aws', policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }] },
];
const identitiesRoute = /\/api\/fleet\/cloud_connectors(\?.*)?$/;
const identityRoute = /\/api\/fleet\/cloud_connectors\/[^/?]+(\?.*)?$/;
const verifyIacKeyRoute = '**/internal/fleet/cloud_connectors/*/verify_iac_key';
// The page creates agentless policies through the managed integrations API.
const agentlessPoliciesRoute = /\/api\/fleet\/managed_integrations(\?.*)?$/;
// The page polls the callback record every 3 seconds; three stages fit well inside this.
const CALLBACK_STAGES_TIMEOUT_MS = 20_000;

const storedIdentity = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  cloudProvider: 'aws',
  accountType: 'single-account',
  vars: { role_arn: { type: 'text', value: roleArn } },
  packagePolicyCount: 0,
  created_at: '2026-11-26T10:00:00.000Z',
  updated_at: '2026-11-26T10:00:00.000Z',
  ...extra,
});

/** Identities the page lists and creates, kept in the browser for this page only. */
async function mockIdentityStore(page: ScoutPage, initial: Array<Record<string, unknown>> = []) {
  const identities = [...initial];
  const created: Array<Record<string, unknown>> = [];
  const updates: Array<{ id: string; body: Record<string, unknown> }> = [];
  await page.route(identitiesRoute, async (route, request) => {
    if (request.method() === 'GET') {
      await route.fulfill({
        json: { items: identities, total: identities.length, page: 1, perPage: 100 },
      });
      return;
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      created.push(body);
      const item = storedIdentity('connector-manual', String(body.name ?? 'Manual identity'));
      identities.push(item);
      await route.fulfill({ json: { item } });
      return;
    }
    await route.continue();
  });
  await page.route(identityRoute, async (route, request) => {
    const id = new URL(request.url()).pathname.split('/').pop() ?? '';
    if (request.method() === 'PUT') {
      updates.push({ id, body: request.postDataJSON() as Record<string, unknown> });
      await route.fulfill({ json: { item: identities.find((i) => i.id === id) ?? { id } } });
      return;
    }
    if (request.method() === 'GET') {
      await route.fulfill({ json: { item: identities.find((i) => i.id === id) ?? { id } } });
      return;
    }
    await route.continue();
  });
  return { identities, created, updates };
}

/** Captures the agentless policy the page saves and answers as the server would. */
async function captureAgentlessPolicySave(page: ScoutPage) {
  const saved: Array<Record<string, any>> = [];
  await page.route(agentlessPoliciesRoute, async (route, request) => {
    if (request.method() !== 'POST') {
      await route.continue();
      return;
    }
    const body = request.postDataJSON() as Record<string, any>;
    saved.push(body);
    await route.fulfill({
      json: {
        item: {
          id: 'agentless-policy-1',
          name: body.name,
          namespace: 'default',
          package: body.package,
          cloud_connector: { cloud_connector_id: body.cloud_connector?.cloud_connector_id },
        },
      },
    });
  });
  return saved;
}

/** Answers template renders; returns the render requests, which carry the set the template grants. */
async function mockRenderedTemplate(page: ScoutPage) {
  const renders: Array<Record<string, any>> = [];
  await page.route(renderTemplateRoute, (route, request) => {
    renders.push((request.postDataJSON() as Record<string, any>) ?? {});
    return route.fulfill({
      json: {
        render: true,
        templateSha: 'sha256:test-template',
        artifactUrl: renderedTemplateUrl,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        blueprint: { id: 'aws/workload_identity_federation', version: '1.4.0' },
      },
    });
  });
  return renders;
}

async function stubAwsConsole(page: ScoutPage) {
  await page
    .context()
    .route(awsConsole, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<html><body>AWS console</body></html>' })
    );
}

async function fillGuardDutyFields(page: ScoutPage) {
  await page.getByRole('textbox', { name: 'Detector ID' }).fill('12abc34d567e8fa901bc2d34');
  await page.getByRole('textbox', { name: 'AWS Region' }).fill('us-east-1');
}

async function saveAndCapture(page: ScoutPage, saved: Array<Record<string, any>>) {
  // Agentless saves go straight to the request; there is no deploy confirmation to accept.
  await page.getByTestId(saveButton).click();
  await expect.poll(() => saved.length).toBe(1);
  return saved[0];
}

/** The saved policy carries the identity and its role ARN, and never an external ID (#284522). */
function expectIdentityOnSavedPolicy(saved: Record<string, any>, connectorId: string) {
  expect(saved.var_group_selections).toMatchObject({ credential_type: 'identity_federation' });
  expect(saved.cloud_connector).toMatchObject({ enabled: true, cloud_connector_id: connectorId });
  expect(JSON.stringify(saved.vars)).toContain(roleArn);
  expect(JSON.stringify(saved)).not.toContain('external_id');
}

/**
 * Budget for the add-integration page to render its Setup Access selector. The page waits for the
 * aws package info and the Fleet status, both of which read Elasticsearch; in CI those reads stay
 * slow for minutes after the preconfigured aws install, and the selector rendered just past the
 * 10s assertion timeout. One readiness gate covers navigation and first render.
 */
const CREATE_FORM_READY_TIMEOUT_MS = 60_000;

/** Opens an add-integration page and waits until its Setup Access selector has rendered. */
async function gotoAddIntegration(page: ScoutPage, path: string) {
  await page.gotoApp(path, {
    readyWhen: page.getByTestId(credentialSelector),
    readyTimeout: CREATE_FORM_READY_TIMEOUT_MS,
  });
}

async function openAgentlessGuardDuty(page: ScoutPage) {
  await gotoAddIntegration(page, 'integrations/detail/aws/add-integration/guardduty');
  // Every case here is agentless: an agent-based form hides Identity Federation on its own.
  const agentless = page.getByRole('radio', { name: /Elastic Managed Integration/ });
  await expect(agentless).toBeVisible();
  if (!(await agentless.isChecked())) {
    await agentless.click();
  }
  await expect(agentless).toBeChecked();
}

/**
 * Gives the Identity Federation option of the installed `aws` package the static template URL of
 * newer package versions, for this page only, so the shared server install is left untouched.
 */
async function mockStaticTemplateOnIdentityFederationOption(page: ScoutPage) {
  await page.route(packageInfoRoute, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const body = await response.json();
    for (const group of body.item?.var_groups ?? []) {
      for (const option of group.options ?? []) {
        if (option.name === 'identity_federation') {
          option.iac_template_url = staticQuickCreateUrl;
        }
      }
    }
    await route.fulfill({ response, json: body });
  });
}

async function selectIdentityFederation(page: ScoutPage) {
  await page.getByTestId(credentialSelector).selectOption('identity_federation');
}

/** Opens the agentless create page for every aws policy template, with Identity Federation. */
async function openAgentlessAwsWithIdentityFederation(page: ScoutPage) {
  await gotoAddIntegration(page, 'integrations/detail/aws/add-integration');
  const agentless = page.getByRole('radio', { name: /Elastic Managed Integration/ });
  await expect(agentless).toBeVisible();
  if (!(await agentless.isChecked())) {
    await agentless.click();
  }
  await expect(agentless).toBeChecked();
  await selectIdentityFederation(page);
}

/** Leaves only the named inputs on, so the launched template covers exactly those. */
async function keepOnlyInputs(page: ScoutPage, names: string[]) {
  // The inputs render after the package loads; reading them earlier would change nothing.
  await expect(page.getByRole('switch', { name: names[0] })).toBeVisible();
  // Each input's switch and its title render in the same order.
  const switches = await page.getByTestId('PackagePolicy.InputStreamConfig.Switch').all();
  const titles = await page.getByTestId('PackagePolicy.InputStreamConfig.title').allInnerTexts();
  expect(titles).toHaveLength(switches.length);
  for (const [index, toggle] of switches.entries()) {
    if ((await toggle.isChecked()) !== names.includes(titles[index])) {
      await toggle.click();
    }
  }
  for (const name of names) {
    await expect(page.getByRole('switch', { name })).toBeChecked();
  }
}

/**
 * The record a New Identity launch makes. Once the stack has reported, the identity it created
 * is in the store, as the server would have added it.
 */
async function mockNewIdentityRecord(
  page: ScoutPage,
  store: { identities: Array<Record<string, unknown>> }
) {
  return mockCallbackRecord(page, {
    report: { cloud_connector_id: 'connector-cb', role_arn: roleArn, stack_arn: stackArn },
    onReceived: () => {
      store.identities.push(
        storedIdentity('connector-cb', 'Callback identity', { iac_deployment_id: stackArn })
      );
    },
  });
}

/**
 * Answers the template check per identity, from a verdict the test can change: an identity whose
 * stack covers the inputs matches, any other needs an update.
 */
async function mockVerifyPerIdentity(page: ScoutPage, covers: Record<string, boolean>) {
  await page.route(verifyIacKeyRoute, (route, request) => {
    const segments = new URL(request.url()).pathname.split('/');
    const connectorId = segments[segments.length - 2];
    const base = {
      deploymentId: stackArn,
      region: 'us-east-1',
      integrations: guardDutyIntegrations,
    };
    return route.fulfill({
      json: covers[connectorId]
        ? { ...base, matches: true, outcome: 'matches' }
        : { ...base, matches: false, reason: 'key_mismatch', outcome: 'key_mismatch' },
    });
  });
}

/** Opens the agentless GuardDuty page with Identity Federation and the named existing identity. */
async function openGuardDutyWithExistingIdentity(page: ScoutPage, name: RegExp) {
  await openAgentlessGuardDuty(page);
  await selectIdentityFederation(page);
  await fillGuardDutyFields(page);
  await page.getByRole('tab', { name: 'Existing Identity' }).click();
  await page.getByTestId('aws-cloud-connector-super-select').click();
  await page.getByRole('option', { name }).click();
}

/** Launches the stack update for an existing identity; returns the console tab. */
async function launchUpdate(page: ScoutPage) {
  const popupPromise = page.waitForEvent('popup');
  await page.getByTestId(updateStackButton).click();
  const popup = await popupPromise;
  await popup.waitForURL(awsConsole);
  expect(popup.url()).toContain('stacks/update');
  return popup;
}

/**
 * The created identity's stack was deployed for a set with or without EBS metrics. As on the server,
 * the check matches only the set the template was rendered for: a wider or a narrower set renders
 * another template, so either asks for a stack update. The answer echoes the set it checked.
 */
async function mockVerifyDeployedFor(page: ScoutPage, { withEbs }: { withEbs: boolean }) {
  await page.route(verifyIacKeyRoute, (route, request) => {
    const { integrations = [] } = (request.postDataJSON() ?? {}) as { integrations?: unknown[] };
    const matchesDeployed = JSON.stringify(integrations).includes('"ebs"') === withEbs;
    route.fulfill({
      json: matchesDeployed
        ? {
            matches: true,
            outcome: 'matches',
            deploymentId: stackArn,
            region: 'us-east-1',
            integrations,
          }
        : {
            matches: false,
            reason: 'key_mismatch',
            outcome: 'key_mismatch',
            deploymentId: stackArn,
            region: 'us-east-1',
            integrations,
          },
    });
  });
}

async function launchAndCreateIdentity(page: ScoutPage, record: { status: string }) {
  await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Callback identity');
  const popupPromise = page.waitForEvent('popup');
  await page.getByTestId(launchButton).click();
  await (await popupPromise).close();
  await expect(page.getByTestId('awsIdentityFederationSetup-callbackPending')).toContainText(
    'Creating stack',
    { timeout: CALLBACK_STAGES_TIMEOUT_MS }
  );
  record.status = 'received';
  await expect(page.getByTestId('awsIdentityFederationSetup-callbackPending')).toHaveCount(0, {
    timeout: CALLBACK_STAGES_TIMEOUT_MS,
  });
}

test.describe(
  'AWS Identity Federation on the create package policy page',
  { tag: getPlaywrightTagsFor('stateful', 'classic', 'local') },
  () => {
    // kibana#309100: the page renders without the package's Setup Access selector while the
    // preconfigured install is still in flight.
    test.beforeAll(async ({ kbnClient }) => {
      test.setTimeout(AWS_PACKAGE_READY_TIMEOUT_MS);
      await waitForAwsPackage(kbnClient);
    });

    test.beforeEach(async ({ browserAuth, page }) => {
      await browserAuth.loginAsAdmin();
      await mockPackagePoliciesEmpty(page);
      await mockCloudConnectorsEmpty(page);
    });

    test.afterEach(async ({ apiServices }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: null,
          [ENABLE_IAC_PROVISIONER_FLAG]: null,
        },
      });
    });

    test('hides the option when the release flag is off', async ({ apiServices, page }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: false,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      await openAgentlessGuardDuty(page);

      await expect(
        page.getByTestId(credentialSelector).getByRole('option', { name: 'Identity Federation' })
      ).toHaveCount(0);
    });

    test('uses the static package template in the shared form with the provisioner off', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: false,
        },
      });
      let availabilityCalls = 0;
      await page.route(callbackAvailabilityRoute, (route) => {
        availabilityCalls += 1;
        return route.fulfill({
          json: { available: true, kibana_url: 'https://kibana.example.com' },
        });
      });
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-cb', role_arn: roleArn, stack_arn: stackArn },
      });
      await mockStaticTemplateOnIdentityFederationOption(page);
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);

      await expect(page.getByRole('tab', { name: 'New Identity' })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Existing Identity' })).toBeVisible();
      const launch = page.getByTestId(launchButton);
      await expect(launch).toBeVisible();
      await expect
        .poll(async () => {
          const href = await launch.getAttribute('href');
          const query = href?.split('#')[1]?.split('?')[1];
          return new URLSearchParams(query).get('templateURL');
        })
        .toBe(staticTemplate);
      await expect(page.getByTestId('awsIdentityFederationSetup-manualEntry')).toBeVisible();
      await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Manual identity');
      const popupPromise = page.waitForEvent('popup');
      await launch.click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      const stackParams = new URLSearchParams(new URL(popup.url()).hash.split('?')[1]);
      expect(stackParams.get('templateURL')).toBe(staticTemplate);
      expect(stackParams.has('param_ElasticCallbackUrl')).toBe(false);
      expect(stackParams.has('param_ElasticCallbackToken')).toBe(false);
      expect(availabilityCalls).toBe(0);
      expect(record.created).toHaveLength(0);
      await expect(page.getByTestId('awsIdentityFederationSetup-callbackPending')).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeDisabled();
    });

    test('blocks Save with the provisioner on and restores Save for valid access keys', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const renderRequests: Array<{ integrations?: unknown }> = [];
      await page.route(renderTemplateRoute, async (route) => {
        renderRequests.push(route.request().postDataJSON());
        await route.fulfill({
          json: {
            render: true,
            templateSha: 'sha256:test-template',
            artifactUrl: renderedTemplateUrl,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
            blueprint: { id: 'aws-federated-identity', version: '1.0.0' },
          },
        });
      });
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);

      await expect(page.getByRole('tab', { name: 'New Identity' })).toBeVisible();
      await expect(page.getByRole('tab', { name: 'Existing Identity' })).toBeVisible();
      await expect(page.getByTestId(launchButton)).toBeVisible();
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      // Launch opens the AWS console in a new tab: answer that navigation here, never reach AWS.
      await page
        .context()
        .route(awsConsole, (route) =>
          route.fulfill({ contentType: 'text/html', body: '<html><body>AWS console</body></html>' })
        );
      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(launchButton).click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      const fragmentQuery = new URL(popup.url()).hash.split('?')[1];
      expect(new URLSearchParams(fragmentQuery).getAll('templateURL')).toStrictEqual([
        renderedTemplateUrl,
      ]);
      await expect.poll(() => renderRequests.length).toBeGreaterThan(0);
      expect(renderRequests[0].integrations).toStrictEqual([
        { name: 'aws', policyTemplates: [{ name: 'guardduty', enabledInputs: ['httpjson'] }] },
      ]);

      await page.getByTestId(credentialSelector).selectOption('direct_access_key');
      await page.getByTestId('passwordInput-access-key-id').fill('EXAMPLEACCESSKEY1234');
      await page.getByTestId('passwordInput-secret-access-key').fill('example-secret-access-key');
      await page.getByRole('textbox', { name: 'Detector ID' }).fill('12abc34d567e8fa901bc2d34');
      await page.getByRole('textbox', { name: 'AWS Region' }).fill('us-east-1');
      await expect(page.getByTestId(launchButton)).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('opens manual setup when Kibana cannot receive the callback', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      // The availability answer depends on the scheme of the server's public URL, which differs
      // between local and CI servers, so the route is answered here.
      const reason = 'Kibana has no public URL: server.publicBaseUrl is not set.';
      await page.route(callbackAvailabilityRoute, (route) =>
        route.fulfill({ json: { available: false, reason } })
      );
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);

      await expect(
        page.getByTestId('awsIdentityFederationSetup-callbackUnavailable')
      ).toBeVisible();
      await expect(
        page.getByTestId('awsIdentityFederationSetup-callbackUnavailableReason')
      ).toContainText(reason);
      await expect(
        page.getByTestId('awsIdentityFederationSetup-manualEntryToggle')
      ).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByTestId('awsIdentityFederationSetup-roleArn')).toBeVisible();
    });

    test('creates an identity manually, then saves the policy with it', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: false,
        },
      });
      const store = await mockIdentityStore(page);
      const saved = await captureAgentlessPolicySave(page);
      await page.route(callbackAvailabilityRoute, (route) =>
        route.fulfill({
          json: {
            available: false,
            reason: 'Kibana has no public URL: server.publicBaseUrl is not set.',
          },
        })
      );
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);
      await fillGuardDutyFields(page);
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Manual identity');
      await page.getByTestId('awsIdentityFederationSetup-roleArn').fill(roleArn);
      await page.getByTestId('awsIdentityFederationSetup-stackArn').fill(stackArn);
      await page.getByTestId('awsIdentityFederationSetup-createButton').click();

      await expect.poll(() => store.created.length).toBe(1);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      expectIdentityOnSavedPolicy(await saveAndCapture(page, saved), 'connector-manual');
    });

    test('creates an identity through the CloudFormation callback, then saves the policy with it', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page);
      const saved = await captureAgentlessPolicySave(page);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      // The record the page polls. The test sets each answer and moves on only after the page
      // shows it, including a report the server hands back (receiving to pending), which proves
      // the page handles a pending answer rather than only the record's creation.
      const record = await mockNewIdentityRecord(page, store);
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);
      await fillGuardDutyFields(page);
      await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Callback identity');

      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(launchButton).click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      const fragmentQuery = new URL(popup.url()).hash.split('?')[1];
      expect(new URLSearchParams(fragmentQuery).getAll('templateURL')).toStrictEqual([
        renderedTemplateUrl,
      ]);

      // The stack is told where and how to report back for this record.
      const stackParams = new URLSearchParams(fragmentQuery);
      expect(stackParams.getAll('param_ElasticCallbackUrl')).toStrictEqual([
        callbackUrlFor('callback-1'),
      ]);
      expect(stackParams.getAll('param_ElasticCallbackToken')).toStrictEqual([callbackToken]);

      const pending = page.getByTestId('awsIdentityFederationSetup-callbackPending');
      await expect(pending).toContainText('Creating stack', {
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      // A report arrives, the server hands it back, and the stack reports again.
      record.status = 'receiving';
      await expect(pending).toContainText('Creating identity', {
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      record.status = 'pending';
      await expect(pending).toContainText('Creating stack', {
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      await expect(pending).not.toContainText('Creating identity');
      record.status = 'receiving';
      await expect(pending).toContainText('Creating identity', {
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      record.status = 'received';
      await expect(page.getByTestId(saveButton)).toBeEnabled({
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      expectIdentityOnSavedPolicy(await saveAndCapture(page, saved), 'connector-cb');
    });

    test('saves with an existing identity whose template covers the enabled inputs', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', {
          iac_deployment_id: stackArn,
          iac_key: 'sha256:current-template',
        }),
      ]);
      const saved = await captureAgentlessPolicySave(page);
      await mockCallbackAvailable(page);
      await page.route(verifyIacKeyRoute, (route) =>
        route.fulfill({
          json: {
            matches: true,
            outcome: 'matches',
            deploymentId: stackArn,
            region: 'us-east-1',
            integrations: guardDutyIntegrations,
          },
        })
      );
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);
      await fillGuardDutyFields(page);

      await page.getByRole('tab', { name: 'Existing Identity' }).click();
      await page.getByTestId('aws-cloud-connector-super-select').click();
      await page.getByRole('option', { name: /First/ }).click();

      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      expectIdentityOnSavedPolicy(await saveAndCapture(page, saved), 'connector-1');
    });

    test('holds Save for an existing identity that needs a stack update, and leaves the template to the stack’s report once it is launched', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', {
          iac_deployment_id: stackArn,
          iac_key: 'sha256:old-template',
        }),
      ]);
      const saved = await captureAgentlessPolicySave(page);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
      });
      await page.route(verifyIacKeyRoute, (route) =>
        route.fulfill({
          json: {
            matches: false,
            reason: 'key_mismatch',
            outcome: 'key_mismatch',
            deploymentId: stackArn,
            region: 'us-east-1',
            integrations: guardDutyIntegrations,
          },
        })
      );
      await openAgentlessGuardDuty(page);
      await selectIdentityFederation(page);
      await fillGuardDutyFields(page);
      await page.getByRole('tab', { name: 'Existing Identity' }).click();
      await page.getByTestId('aws-cloud-connector-super-select').click();
      await page.getByRole('option', { name: /First/ }).click();

      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toBeVisible();
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId('cloudConnectorIacCheckUpdateStackButton').click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      expect(popup.url()).toContain('stacks/update');
      // The updated stack reports to a record of its own, made for the identity being updated.
      expect(record.created).toStrictEqual([
        expect.objectContaining({ cloud_connector_id: 'connector-1' }),
      ]);
      const stackParams = new URLSearchParams(new URL(popup.url()).hash.split('?')[1]);
      expect(stackParams.getAll('param_ElasticCallbackUrl')).toStrictEqual([
        callbackUrlFor('callback-1'),
      ]);
      expect(stackParams.getAll('param_ElasticCallbackToken')).toStrictEqual([callbackToken]);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      // Launching the update does not touch the identity, and neither does the save: the record's
      // report is the one writer of the template, once the stack really runs it.
      expect(store.updates).toHaveLength(0);

      expectIdentityOnSavedPolicy(await saveAndCapture(page, saved), 'connector-1');
      await expect(page.getByTestId('globalToastList')).toContainText('integration added');
      expect(store.updates).toHaveLength(0);
    });

    test('waits for the updated stack of an existing identity to report, then says it did', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', { iac_deployment_id: stackArn }),
      ]);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      const covers = { 'connector-1': false };
      await mockVerifyPerIdentity(page, covers);
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
        // The server records the reported template on the identity, so the next check matches.
        onReceived: () => {
          covers['connector-1'] = true;
        },
      });
      await openGuardDutyWithExistingIdentity(page, /First/);
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      await launchUpdate(page);

      await expect(page.getByTestId(waitingForReport)).toContainText(
        'Waiting for CloudFormation to report the updated stack'
      );
      await expect(page.getByTestId(saveButton)).toBeEnabled();

      record.status = 'received';

      await expect(page.getByTestId(updatedCallout)).toContainText('CloudFormation stack updated', {
        timeout: CALLBACK_STAGES_TIMEOUT_MS,
      });
      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toHaveCount(0);
      await expect(page.getByTestId('globalToastList')).toContainText(
        'CloudFormation stack updated'
      );
      expect(store.updates).toHaveLength(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('launches the update without callback parameters, and waits for nothing, when Kibana cannot receive the report', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', { iac_deployment_id: stackArn }),
      ]);
      const saved = await captureAgentlessPolicySave(page);
      await page.route(callbackAvailabilityRoute, (route) =>
        route.fulfill({
          json: {
            available: false,
            reason: 'Kibana has no public URL: server.publicBaseUrl is not set.',
          },
        })
      );
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyPerIdentity(page, { 'connector-1': false });
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
      });
      await openGuardDutyWithExistingIdentity(page, /First/);

      const popup = await launchUpdate(page);

      expect(popup.url()).not.toContain('param_ElasticCallbackUrl');
      expect(popup.url()).not.toContain('param_ElasticCallbackToken');
      expect(record.created).toHaveLength(0);
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
      // No stack can report to this Kibana, so the save is the one writer of the launched template.
      expect(store.updates).toHaveLength(0);
      expectIdentityOnSavedPolicy(await saveAndCapture(page, saved), 'connector-1');
      await expect
        .poll(() => store.updates)
        .toStrictEqual([
          {
            id: 'connector-1',
            body: expect.objectContaining({ iac_key: 'sha256:test-template' }),
          },
        ]);
    });

    test('closes the console tab and shows the error when the update record cannot be created', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', { iac_deployment_id: stackArn }),
      ]);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyPerIdentity(page, { 'connector-1': false });
      await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
        createStatus: 500,
      });
      await openGuardDutyWithExistingIdentity(page, /First/);

      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(updateStackButton).click();
      const popup = await popupPromise;

      // The launch may have failed, and closed the tab, before the click even resolved.
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expect(page.getByTestId(templateErrorCallout)).toBeVisible();
      await expect(page.getByTestId(waitingForReport)).toHaveCount(0);
      await expect(page.getByTestId(saveButton)).toBeDisabled();
    });

    test("drops the update wait when another identity is selected, and never shows the first one's report on it", async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', { iac_deployment_id: stackArn }),
        storedIdentity('connector-2', 'Second', { iac_deployment_id: stackArn }),
      ]);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyPerIdentity(page, { 'connector-1': false, 'connector-2': true });
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
      });
      await openGuardDutyWithExistingIdentity(page, /First/);
      await launchUpdate(page);
      await expect(page.getByTestId(waitingForReport)).toBeVisible();
      await expect
        .poll(() => record.polls, { timeout: CALLBACK_STAGES_TIMEOUT_MS })
        .toBeGreaterThan(0);

      await page.getByTestId('aws-cloud-connector-super-select').click();
      await page.getByRole('option', { name: /Second/ }).click();

      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toHaveCount(0);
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
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      await mockIdentityStore(page, [
        storedIdentity('connector-1', 'First', { iac_deployment_id: stackArn }),
      ]);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyPerIdentity(page, { 'connector-1': false });
      const record = await mockCallbackRecord(page, {
        report: { cloud_connector_id: 'connector-1', role_arn: roleArn, stack_arn: stackArn },
      });
      await openGuardDutyWithExistingIdentity(page, /First/);
      const inputSwitch = page.getByRole('switch', {
        name: 'Collect Amazon GuardDuty logs via API',
      });
      await expect(inputSwitch).toBeEnabled();

      await launchUpdate(page);

      await expect(page.getByTestId(inputLockedCallout)).toBeVisible();
      await expect(inputSwitch).toBeDisabled();
      await expect(page.getByTestId(credentialSelector)).toBeDisabled();

      await page.getByTestId(stopWaitingButton).click();

      await expect(page.getByTestId(inputLockedCallout)).toHaveCount(0);
      await expect(inputSwitch).toBeEnabled();
      await expect(page.getByTestId(credentialSelector)).toBeEnabled();
      expect(record.cancelled).toStrictEqual([record.latestId()]);
      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toContainText(
        'CloudFormation stack update opened'
      );
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('locks the inputs while the stack is created, and unlocks them when the wait is cancelled', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockNewIdentityRecord(page, store);
      await openAgentlessAwsWithIdentityFederation(page);
      await keepOnlyInputs(page, ['Collect billing metrics']);
      const ebs = page.getByRole('switch', { name: 'Collect EBS metrics' });

      await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Callback identity');
      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(launchButton).click();
      await (await popupPromise).close();
      await expect(page.getByTestId('awsIdentityFederationSetup-callbackPending')).toContainText(
        'Creating stack',
        { timeout: CALLBACK_STAGES_TIMEOUT_MS }
      );

      const agentBased = page.getByRole('radio', { name: /Agent-based/ });
      await expect(page.getByTestId('inputToggleLockedCallout')).toBeVisible();
      await expect(ebs).toBeDisabled();
      await expect(page.getByTestId(credentialSelector)).toBeDisabled();
      await expect(agentBased).toBeDisabled();

      await page.getByTestId('awsIdentityFederationSetup-cancelCallback').click();

      await expect(page.getByTestId('inputToggleLockedCallout')).toHaveCount(0);
      await expect(ebs).toBeEnabled();
      await expect(page.getByTestId(credentialSelector)).toBeEnabled();
      await expect(agentBased).toBeEnabled();
      await expect(page.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'Callback identity'
      );
    });

    test('asks for the stack again when inputs change after a cancelled launch, and blocks Create until they match', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      // Another identity exists, so the setup would first open on Existing Identity.
      const store = await mockIdentityStore(page, [storedIdentity('connector-other', 'Other')]);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockNewIdentityRecord(page, store);
      await openAgentlessAwsWithIdentityFederation(page);
      await keepOnlyInputs(page, ['Collect billing metrics']);
      const ebs = page.getByRole('switch', { name: 'Collect EBS metrics' });
      const updateCallout = page.getByTestId('cloudConnectorIacCheckCallout');
      const createButton = page.getByTestId('awsIdentityFederationSetup-createButton');

      await page.getByRole('tab', { name: 'New Identity' }).click();
      await page.getByTestId('awsIdentityFederationSetup-connectorName').fill('Callback identity');
      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId(launchButton).click();
      await (await popupPromise).close();
      await expect(page.getByTestId('awsIdentityFederationSetup-callbackPending')).toContainText(
        'Creating stack',
        { timeout: CALLBACK_STAGES_TIMEOUT_MS }
      );
      await page.getByTestId('awsIdentityFederationSetup-cancelCallback').click();
      await expect(ebs).toBeEnabled();
      await expect(updateCallout).toHaveCount(0);

      // The launched stack grants billing only.
      await ebs.click();
      await expect(page.getByRole('tab', { name: 'New Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(updateCallout).toContainText('CloudFormation stack update required');
      await expect(page.getByTestId('awsIdentityFederationSetup-connectorName')).toHaveValue(
        'Callback identity'
      );
      await page.getByTestId('awsIdentityFederationSetup-manualEntryToggle').click();
      await page.getByTestId('awsIdentityFederationSetup-roleArn').fill(roleArn);
      await expect(createButton).toBeDisabled();
      await expect(page.getByTestId(launchButton)).toBeEnabled();

      // Back to the launched inputs: the stack fits again.
      await ebs.click();
      await expect(updateCallout).toHaveCount(0);
      await page.getByTestId('awsIdentityFederationSetup-manualEntryToggle').click();
      await page.getByTestId('awsIdentityFederationSetup-roleArn').fill(roleArn);
      await expect(createButton).toBeEnabled();
    });

    test('asks for a stack update when inputs widen after the stack created the identity', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page);
      await mockCallbackAvailable(page);
      await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyDeployedFor(page, { withEbs: false });
      const record = await mockNewIdentityRecord(page, store);
      await openAgentlessAwsWithIdentityFederation(page);
      await keepOnlyInputs(page, ['Collect billing metrics']);
      await launchAndCreateIdentity(page, record);
      await expect(page.getByTestId(saveButton)).toBeEnabled();

      await page.getByRole('switch', { name: 'Collect EBS metrics' }).click();

      // The setup is remounted for the new set and checks the identity it now carries.
      await expect(page.getByRole('tab', { name: 'Existing Identity' })).toHaveAttribute(
        'aria-selected',
        'true'
      );
      await expect(page.getByTestId('aws-cloud-connector-super-select')).toContainText(
        'Callback identity'
      );
      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toContainText(
        'CloudFormation stack update required'
      );
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId('cloudConnectorIacCheckUpdateStackButton').click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      expect(popup.url()).toContain('stacks/update');
      expect(decodeURIComponent(popup.url())).toContain(stackArn);
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });

    test('asks for a smaller stack when inputs narrow after the stack created the identity', async ({
      apiServices,
      page,
    }) => {
      await apiServices.core.settings({
        'feature_flags.overrides': {
          [AWS_IDENTITY_FEDERATION_ENABLED_FLAG]: true,
          [ENABLE_IAC_PROVISIONER_FLAG]: true,
        },
      });
      const store = await mockIdentityStore(page);
      await mockCallbackAvailable(page);
      const renders = await mockRenderedTemplate(page);
      await stubAwsConsole(page);
      await mockVerifyDeployedFor(page, { withEbs: true });
      const record = await mockNewIdentityRecord(page, store);
      await openAgentlessAwsWithIdentityFederation(page);
      await keepOnlyInputs(page, ['Collect billing metrics', 'Collect EBS metrics']);
      await launchAndCreateIdentity(page, record);

      await page.getByRole('switch', { name: 'Collect EBS metrics' }).click();

      // Least privilege: the stack must stop granting what the inputs no longer use.
      await expect(page.getByTestId('aws-cloud-connector-super-select')).toContainText(
        'Callback identity'
      );
      await expect(page.getByTestId('cloudConnectorIacCheckCallout')).toContainText(
        'CloudFormation stack update required'
      );
      await expect(page.getByTestId(saveButton)).toBeDisabled();

      const popupPromise = page.waitForEvent('popup');
      await page.getByTestId('cloudConnectorIacCheckUpdateStackButton').click();
      const popup = await popupPromise;
      await popup.waitForURL(awsConsole);
      expect(popup.url()).toContain('stacks/update');
      expect(JSON.stringify(renders.at(-1)?.integrations)).not.toContain('"ebs"');
      await expect(page.getByTestId(saveButton)).toBeEnabled();
    });
  }
);
