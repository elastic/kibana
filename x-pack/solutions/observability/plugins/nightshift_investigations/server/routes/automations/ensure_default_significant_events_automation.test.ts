/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { parse } from 'yaml';
import { ensureDefaultSignificantEventsAutomationRoute } from './ensure_default_significant_events_automation';
import { createRouteContext, createServiceAccountService } from './test_helpers';

const { handler } =
  ensureDefaultSignificantEventsAutomationRoute[
    'POST /internal/nightshift/automations/_ensure_default_significant_events'
  ];

const soClient = { find: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() };
const createWorkflow = jest.fn();
const getWorkflowsManagement = jest.fn().mockReturnValue({
  management: { createWorkflow, deleteWorkflows: jest.fn(), validateWorkflow: jest.fn() },
});

const call = () =>
  handler({
    request: httpServerMock.createKibanaRequest(),
    params: {},
    getAutomationsSoClient: jest.fn().mockReturnValue(soClient),
    getWorkflowsManagement,
    isUniversalAlertingAvailable: () => true,
    getSlackChannelBindingChecker: () => undefined,
    notifyAutomationListening: jest.fn(),
    logger: loggingSystemMock.createLogger(),
    getInvestigatorServiceAccountService: () => createServiceAccountService(),
    context: createRouteContext(),
  } as never);

const stored = (attributes: Record<string, unknown>) => ({ id: 'existing-1', attributes });

const alertTrigger = (row: Record<string, unknown>) => ({ rows: [{ kind: 'alert', ...row }] });

beforeEach(() => {
  jest.clearAllMocks();
  soClient.find.mockResolvedValue({ saved_objects: [], total: 0 });
  soClient.create.mockResolvedValue({ id: 'created-1' });
  createWorkflow.mockResolvedValue({ id: 'workflow-1', valid: true });
  getWorkflowsManagement().management.validateWorkflow.mockResolvedValue({
    valid: true,
    diagnostics: [],
  });
});

it('creates an enabled automation for high and critical significant events when none exists', async () => {
  await expect(call()).resolves.toEqual({ created: true, automationId: 'created-1' });

  expect(soClient.create).toHaveBeenCalledTimes(1);
  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({
      isEnabled: true,
      trigger: alertTrigger({
        severities: ['high', 'critical'],
        alertSources: ['elastic.significant_events'],
        alertSourceMode: 'include',
      }),
    })
  );
  const workflow = parse(createWorkflow.mock.calls[0][0].yaml);
  expect(workflow.triggers[0].on.condition).toContain('elastic.significant_events');
});

it.each([
  ['the setup tag', { tags: ['default-significant-events'], trigger: { rows: [] } }],
  [
    'an equivalent trigger the user built',
    {
      tags: [],
      trigger: alertTrigger({
        severities: ['critical', 'high', 'medium'],
        alertSources: ['elastic.significant_events', 'internal'],
        alertSourceMode: 'include',
      }),
    },
  ],
])('does not add a second automation when one has %s', async (_, attributes) => {
  soClient.find.mockResolvedValue({ saved_objects: [stored(attributes)], total: 1 });

  await expect(call()).resolves.toEqual({ created: false, automationId: 'existing-1' });
  expect(soClient.create).not.toHaveBeenCalled();
});

it.each([
  ['only critical severity', alertTrigger({ severities: ['critical'] })],
  [
    'other alert sources only',
    alertTrigger({ alertSources: ['internal'], alertSourceMode: 'include' }),
  ],
  [
    'significant events excluded',
    alertTrigger({ alertSources: ['elastic.significant_events'], alertSourceMode: 'exclude' }),
  ],
  ['a Slack trigger', { rows: [{ kind: 'slack', event: 'message', channels: ['C1'] }] }],
])('still creates the default automation next to one with %s', async (_, trigger) => {
  soClient.find.mockResolvedValue({
    saved_objects: [stored({ tags: [], trigger })],
    total: 1,
  });

  await expect(call()).resolves.toEqual({ created: true, automationId: 'created-1' });
});
