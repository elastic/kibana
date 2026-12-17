/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { parse } from 'yaml';
import { ALERT_SEVERITY_VALUES } from '@kbn/rule-data-utils';
import { createAutomationRoute, ensureDetectionAutomationRoute } from './create_automation';
import { createRouteContext, createServiceAccountService } from './test_helpers';

const { handler, params } = createAutomationRoute['POST /internal/nightshift/automations'];

const soClient = { get: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() };
const getAutomationsSoClient = jest.fn().mockReturnValue(soClient);
const createWorkflow = jest.fn();
const deleteWorkflows = jest.fn();
const validateWorkflow = jest.fn();
const getWorkflowsManagement = jest.fn().mockReturnValue({
  management: { createWorkflow, deleteWorkflows, validateWorkflow },
});

const body = {
  name: 'Triage',
  trigger: { rows: [{ kind: 'alert' as const }] },
  execution: {},
  completions: [],
  runtime: { dailyDispatchLimit: 20 },
};

const checkChannelBound = jest.fn();
const notifyAutomationListening = jest.fn();
let registeredChecker: typeof checkChannelBound | undefined;

const resources = (overrides: Record<string, unknown> = {}, user?: Record<string, string>) =>
  ({
    request: httpServerMock.createKibanaRequest(),
    params: params.parse({ body: { ...body, ...overrides } }),
    getAutomationsSoClient,
    getWorkflowsManagement,
    isUniversalAlertingAvailable: () => true,
    getSlackChannelBindingChecker: () => registeredChecker,
    notifyAutomationListening,
    logger: loggingSystemMock.createLogger(),
    getInvestigatorServiceAccountService: () => serviceAccountService,
    context: createRouteContext(user),
  }) as never;
const call = (overrides: Record<string, unknown> = {}, user?: Record<string, string>) =>
  handler(resources(overrides, user));

let serviceAccountService = createServiceAccountService();

beforeEach(() => {
  jest.clearAllMocks();
  checkChannelBound.mockResolvedValue(true);
  registeredChecker = checkChannelBound;
  serviceAccountService = createServiceAccountService();
  soClient.create.mockResolvedValue({ id: 'automation-1' });
  soClient.delete.mockResolvedValue(undefined);
  createWorkflow.mockResolvedValue({ id: 'workflow-1', valid: true });
  deleteWorkflows.mockResolvedValue({ failures: [] });
  validateWorkflow.mockResolvedValue({ valid: true, diagnostics: [] });
});

it('creates a disabled automation by default', async () => {
  const result = await call();

  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({ name: 'Triage', isEnabled: false, automationType: 'custom' }),
    {}
  );
  expect(soClient.update).toHaveBeenCalledWith('nightshift-automation', 'automation-1', {
    workflowId: 'workflow-1',
  });
  expect(result).toMatchObject({ id: 'automation-1', workflowId: 'workflow-1', isEnabled: false });
});

it('sends the listening notice only after the workflow is linked', async () => {
  const trigger = { rows: [{ kind: 'slack', event: 'message', channels: ['C1'] }] };
  await call({ isEnabled: true, trigger });

  expect(notifyAutomationListening).toHaveBeenCalledWith(
    expect.objectContaining({
      automationId: 'automation-1',
      after: expect.objectContaining({ isEnabled: true, trigger }),
    })
  );

  notifyAutomationListening.mockClear();
  soClient.update.mockRejectedValueOnce(new Error('conflict'));
  await expect(call({ isEnabled: true, trigger })).rejects.toThrow();
  expect(notifyAutomationListening).not.toHaveBeenCalled();
});

it('stores the current user as the author', async () => {
  await call();

  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({ author: 'alice' }),
    {}
  );
});

it('stores the full name instead of an opaque username as the author', async () => {
  await call({}, { username: '8675309', full_name: 'Foo Bar', email: 'foo@example.com' });

  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({ author: 'Foo Bar' }),
    {}
  );
});

it('stores tags and the requested enabled state', async () => {
  const result = await call({ tags: ['oncall'], isEnabled: true });

  expect(soClient.create).toHaveBeenCalledWith(
    'nightshift-automation',
    expect.objectContaining({ tags: ['oncall'], isEnabled: true }),
    {}
  );
  expect(result).toMatchObject({ tags: ['oncall'], isEnabled: true });
});

it('turns the UI channel action into an investigation lifecycle destination', async () => {
  const completion = { action: 'post_to_slack', targetMode: 'channel', destination: 'C012ABCDEF' };
  const result = await call({ completions: [completion] });
  expect(result.completions).toEqual([completion]);
  const workflow = parse(createWorkflow.mock.calls[0][0].yaml);
  expect(workflow.steps[0].steps[0].with.notificationDestinations).toEqual([
    {
      type: 'slack',
      connector_id: 'elastic-apps-slack',
      params: { channel: 'C012ABCDEF' },
      automation_id: 'automation-1',
      automation_name: 'Triage',
    },
  ]);
});

it('removes the automation when the workflow cannot be created', async () => {
  createWorkflow.mockRejectedValue(new Error('invalid yaml'));

  await expect(call()).rejects.toThrow('Failed to create backing workflow: invalid yaml');
  expect(soClient.delete).toHaveBeenCalledWith('nightshift-automation', 'automation-1');
});

it('rejects an invalid workflow before creating it and removes the automation', async () => {
  validateWorkflow.mockResolvedValue({
    valid: false,
    diagnostics: [{ severity: 'error', message: 'bad liquid' }],
  });

  await expect(call()).rejects.toMatchObject({
    message: 'The automation workflow is not valid: bad liquid.',
    output: { statusCode: 400 },
  });
  expect(createWorkflow).not.toHaveBeenCalled();
  expect(soClient.delete).toHaveBeenCalledWith('nightshift-automation', 'automation-1');
});

it('removes the automation and rethrows a failing validation lookup as is', async () => {
  const lookupError = new Error('es down');
  validateWorkflow.mockRejectedValue(lookupError);

  await expect(call()).rejects.toBe(lookupError);
  expect(createWorkflow).not.toHaveBeenCalled();
  expect(soClient.delete).toHaveBeenCalledWith('nightshift-automation', 'automation-1');
});

it('keeps the validation 400 when removing the automation fails', async () => {
  validateWorkflow.mockResolvedValue({
    valid: false,
    diagnostics: [{ severity: 'error', message: 'bad liquid' }],
  });
  soClient.delete.mockRejectedValue(new Error('so down'));

  await expect(call()).rejects.toMatchObject({ output: { statusCode: 400 } });
});

it('removes the automation and the stored workflow when the workflow is invalid', async () => {
  createWorkflow.mockResolvedValue({ id: 'workflow-1', valid: false });

  await expect(call()).rejects.toMatchObject({ output: { statusCode: 400 } });
  expect(soClient.delete).toHaveBeenCalledWith('nightshift-automation', 'automation-1');
  expect(deleteWorkflows).toHaveBeenCalledWith(['workflow-1'], 'default', expect.anything());
  expect(soClient.update).not.toHaveBeenCalled();
});

it('still rejects with 400 when cleanup of an invalid workflow throws', async () => {
  createWorkflow.mockResolvedValue({ id: 'workflow-1', valid: false });
  soClient.delete.mockRejectedValue(new Error('so down'));
  deleteWorkflows.mockRejectedValue(new Error('workflows down'));

  await expect(call()).rejects.toMatchObject({ output: { statusCode: 400 } });
});

describe('request validation', () => {
  const slackRow = {
    kind: 'slack',
    event: 'message',
    channels: ['#oncall'],
    users: ['U123'],
    messageFilter: 'outage',
  };
  const parseRows = (rows: unknown[]) => params.parse({ body: { ...body, trigger: { rows } } });

  it('accepts named alert severities and rejects unknown or oversized selections', () => {
    const row = { kind: 'alert', severities: [...ALERT_SEVERITY_VALUES] };
    expect(parseRows([row]).body.trigger.rows).toEqual([row]);
    expect(() => parseRows([{ kind: 'alert', severities: ['unknown'] }])).toThrow();
    expect(() =>
      parseRows([{ kind: 'alert', severities: [...ALERT_SEVERITY_VALUES, 'high'] }])
    ).toThrow();
  });

  it('accepts both trigger types and validates the dedicated trigger severities', () => {
    const alert = { kind: 'alert', alertSources: ['elastic.significant_events'] };
    const event = { kind: 'significant_event', severities: ['high'] };
    expect(parseRows([alert, event]).body.trigger.rows).toEqual([alert, event]);
    expect(() => parseRows([{ ...event, severities: ['info'] }])).toThrow();
  });

  it('accepts Slack trigger rows and keeps their fields', () => {
    expect(parseRows([slackRow]).body.trigger.rows).toEqual([slackRow]);
  });

  it('rejects Slack events other than message', () => {
    expect(() => parseRows([{ ...slackRow, event: 'mention' }])).toThrow();
  });

  it('rejects a daily dispatch limit of zero and accepts an omitted one', () => {
    expect(() => params.parse({ body: { ...body, runtime: { dailyDispatchLimit: 0 } } })).toThrow();
    expect(params.parse({ body: { ...body, runtime: {} } }).body.runtime).toEqual({});
  });

  it('rejects oversized instructions during request parsing before writes', () => {
    expect(() =>
      params.parse({
        body: {
          ...body,
          trigger: { rows: [dailySchedule] },
          execution: { promptTemplate: 'x'.repeat(5001) },
        },
      })
    ).toThrow('Too big');
    expect(soClient.create).not.toHaveBeenCalled();
    expect(createWorkflow).not.toHaveBeenCalled();
  });

  it.each([
    ['no filters', {}],
    ['empty filter lists', { channels: [], users: [], bots: [] }],
    ['blank filter values', { channels: [' '], users: [''], messageFilter: '  ' }],
  ])('rejects a Slack trigger row with %s', (_name, filters) => {
    expect(() => parseRows([{ kind: 'slack', event: 'message', ...filters }])).toThrow(
      'at least one of channels, users, bots or messageFilter'
    );
  });

  it.each([
    ['channels', { channels: ['C123'] }],
    ['users', { users: ['U123'] }],
    ['bots', { bots: ['PagerDuty'] }],
    ['messageFilter', { messageFilter: 'outage' }],
  ])('accepts a Slack trigger row with only %s', (_name, filters) => {
    const row = { kind: 'slack', event: 'message', ...filters };
    expect(parseRows([row]).body.trigger.rows).toEqual([row]);
  });

  it.each([
    { kind: 'schedule', schedulePreset: 'hourly', hourWindow: { start: 9, end: 17 } },
    { kind: 'schedule', schedulePreset: 'daily', time: '09:30', timezone: 'Europe/Berlin' },
    { kind: 'schedule', schedulePreset: 'weekly', time: '09:30', daysOfWeek: [0, 1, 5] },
  ])('keeps structured schedule fields: %j', (row) => {
    expect(parseRows([row]).body.trigger.rows).toEqual([row]);
  });

  it.each([
    { kind: 'schedule', schedulePreset: 'daily', time: '25:60' },
    { kind: 'schedule', schedulePreset: 'custom' },
    { kind: 'schedule', schedulePreset: 'weekly', time: '09:00', daysOfWeek: [] },
    { kind: 'schedule', schedulePreset: 'hourly', hourWindow: { start: 17, end: 9 } },
  ])('rejects invalid structured schedules before writes: %j', (row) => {
    expect(() => parseRows([row])).toThrow();
    expect(soClient.create).not.toHaveBeenCalled();
    expect(createWorkflow).not.toHaveBeenCalled();
  });
});

const dailySchedule = {
  kind: 'schedule',
  schedulePreset: 'daily',
  time: '09:00',
  timezone: 'Europe/Berlin',
};

it('creates a scheduled workflow with instructions', async () => {
  await call({
    trigger: { rows: [dailySchedule] },
    execution: { promptTemplate: 'Review errors over the last hour.' },
  });
  const workflow = parse(createWorkflow.mock.calls[0][0].yaml);
  expect(workflow.triggers[0].type).toBe('scheduled');
  expect(workflow.steps[0].with.subject_type).toBe('manual');
  expect(soClient.create.mock.calls[0][1].trigger.rows).toEqual([dailySchedule]);
});

it.each([
  { trigger: { rows: [dailySchedule] }, execution: {} },
  { trigger: { rows: [dailySchedule] }, execution: { promptTemplate: '   ' } },
  { trigger: { rows: [dailySchedule, dailySchedule] } },
  { trigger: { rows: [{ ...dailySchedule, timezone: 'Not/AZone' }] } },
])('rejects unusable scheduled configuration before writes: %j', async (overrides) => {
  await expect(
    call({ execution: { promptTemplate: 'Review health.' }, ...overrides })
  ).rejects.toMatchObject({ output: { statusCode: 400 } });
  expect(soClient.create).not.toHaveBeenCalled();
  expect(createWorkflow).not.toHaveBeenCalled();
});

it('runs the automation as the automations service account', async () => {
  await call();

  expect(parse(createWorkflow.mock.calls[0][0].yaml).settings.run_as).toBe(
    'kibana/nightshift_automations'
  );
});

it('refuses callers who cannot write a bound workflow before writing anything', async () => {
  serviceAccountService.resolveAutomationRunAs.mockRejectedValue(new Error('manage_security'));

  await expect(call()).rejects.toThrow('manage_security');
  expect(soClient.create).not.toHaveBeenCalled();
  expect(createWorkflow).not.toHaveBeenCalled();
});

describe('Slack destinations', () => {
  const channelCompletion = (overrides: Record<string, unknown> = {}) => ({
    action: 'post_to_slack',
    targetMode: 'channel',
    destination: 'C012ABCDEF',
    ...overrides,
  });

  it('rejects a channel that is not bound before any write', async () => {
    checkChannelBound.mockResolvedValue(false);

    await expect(call({ completions: [channelCompletion()] })).rejects.toMatchObject({
      message: 'Slack channel C012ABCDEF is not connected to Nightshift.',
      output: { statusCode: 400 },
    });
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('rejects the save when the bindings cannot be read', async () => {
    checkChannelBound.mockRejectedValue(new Error('relay down'));

    await expect(call({ completions: [channelCompletion()] })).rejects.toMatchObject({
      message: 'Could not check that Slack channel C012ABCDEF is connected.',
      output: { statusCode: 503 },
    });
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('rejects an Elastic Slack App channel when no binding checker is registered', async () => {
    registeredChecker = undefined;

    await expect(call({ completions: [channelCompletion()] })).rejects.toThrow(
      'The Elastic Slack App is not available on this deployment.'
    );
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('rejects a new channel name before any write', async () => {
    await expect(
      call({ completions: [channelCompletion({ destination: '#oncall' })] })
    ).rejects.toMatchObject({ output: { statusCode: 400 } });
    expect(checkChannelBound).not.toHaveBeenCalled();
    expect(soClient.create).not.toHaveBeenCalled();
  });

  it('does not check a channel posted through a custom connector', async () => {
    checkChannelBound.mockResolvedValue(false);

    await call({ completions: [channelCompletion({ connectorId: 'my-slack' })] });

    expect(checkChannelBound).not.toHaveBeenCalled();
    expect(soClient.create).toHaveBeenCalled();
  });

  it('rejects a thread reply on an alert trigger before any write', async () => {
    await expect(
      call({ completions: [{ action: 'post_to_slack', targetMode: 'thread' }] })
    ).rejects.toThrow('Replying in a thread requires a Slack trigger.');
    expect(soClient.create).not.toHaveBeenCalled();
  });
});

describe('detection onboarding', () => {
  const ensure = () =>
    ensureDetectionAutomationRoute[
      'POST /internal/nightshift/automations/_ensure_detection_draft'
    ].handler(resources());

  it('reopens the same edited automation without creating a second workflow', async () => {
    const first = await ensure();
    expect(first).toMatchObject({
      isEnabled: false,
      trigger: { rows: [{ kind: 'significant_event', severities: ['critical', 'high'] }] },
      workflowId: 'workflow-1',
    });
    const { id } = soClient.create.mock.calls[0][2];
    soClient.create.mockRejectedValueOnce(
      SavedObjectsErrorHelpers.createConflictError('nightshift-automation', id)
    );
    const edited = {
      ...first,
      name: 'Renamed',
      isEnabled: true,
      trigger: { rows: [{ kind: 'significant_event', severities: ['medium'] }] },
    };
    soClient.get.mockResolvedValueOnce({ id, attributes: edited });
    expect(await ensure()).toMatchObject(edited);
    expect(createWorkflow).toHaveBeenCalledTimes(1);
    expect(soClient.delete).not.toHaveBeenCalled();
  });

  it('keeps an unlinked automation intact while another request creates its workflow', async () => {
    const conflict = SavedObjectsErrorHelpers.createConflictError(
      'nightshift-automation',
      'detection-onboarding'
    );
    soClient.create.mockRejectedValueOnce(conflict);
    soClient.get.mockResolvedValueOnce({ id: 'detection-onboarding', attributes: {} });
    await expect(ensure()).rejects.toThrow('The automation is waiting for its workflow.');
    expect(createWorkflow).not.toHaveBeenCalled();
    expect(soClient.delete).not.toHaveBeenCalled();
  });
});
