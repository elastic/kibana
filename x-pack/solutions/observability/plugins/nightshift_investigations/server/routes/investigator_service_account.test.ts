/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { enableInvestigatorServiceAccountRoute } from './investigator_service_account';
import { createRouteContext, createServiceAccountService } from './automations/test_helpers';

const { handler, params } =
  enableInvestigatorServiceAccountRoute[
    'POST /internal/nightshift/investigations/service_account/_enable'
  ];

const soClient = { create: jest.fn(), update: jest.fn(), delete: jest.fn() };
const createWorkflow = jest.fn();
const validateWorkflow = jest.fn();
const logger = loggingSystemMock.createLogger();
const enableStatus = { installed: true };

const call = (wasSetUp: boolean) =>
  handler({
    request: httpServerMock.createKibanaRequest(),
    params: params.parse({
      body: { serviceAccountIds: { agent: 'kibana/agent', automations: 'kibana/automations' } },
    }),
    getSpaceId: () => 'default',
    getInvestigatorServiceAccountService: () => ({
      ...createServiceAccountService(),
      getStatus: jest.fn().mockResolvedValue({ installed: wasSetUp }),
      enable: jest.fn().mockResolvedValue(enableStatus),
    }),
    getAutomationsSoClient: () => soClient,
    getWorkflowsManagement: () => ({
      management: { createWorkflow, deleteWorkflows: jest.fn(), validateWorkflow },
    }),
    isUniversalAlertingAvailable: () => true,
    getSlackChannelBindingChecker: () => undefined,
    notifyAutomationListening: jest.fn(),
    context: createRouteContext(),
    logger,
  } as never);

beforeEach(() => {
  jest.clearAllMocks();
  soClient.create.mockResolvedValue({ id: 'nightshift-alert-triage' });
  createWorkflow.mockResolvedValue({ id: 'workflow-1', valid: true });
  validateWorkflow.mockResolvedValue({ valid: true, diagnostics: [] });
});

it('creates the enabled default triage automation without Slack on first setup', async () => {
  await expect(call(false)).resolves.toBe(enableStatus);

  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({
      name: 'Investigate high and critical alerts',
      isEnabled: true,
      automationType: 'managed',
      completions: [],
      trigger: { rows: [{ kind: 'alert', severities: ['critical', 'high'] }] },
    }),
    { id: 'nightshift-alert-triage', overwrite: false }
  );
});

it.each([
  ['the space is already set up', true, undefined],
  ['the default already exists', false, SavedObjectsErrorHelpers.createConflictError('a', 'b')],
])('does not warn or recreate when %s', async (_name, wasSetUp, createError) => {
  if (createError) soClient.create.mockRejectedValue(createError);

  await expect(call(wasSetUp)).resolves.toBe(enableStatus);

  expect(soClient.create).toHaveBeenCalledTimes(wasSetUp ? 0 : 1);
  expect(logger.warn).not.toHaveBeenCalled();
});

it('still sets up the space when creating the default fails', async () => {
  soClient.create.mockRejectedValue(new Error('boom'));

  await expect(call(false)).resolves.toBe(enableStatus);

  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
});
