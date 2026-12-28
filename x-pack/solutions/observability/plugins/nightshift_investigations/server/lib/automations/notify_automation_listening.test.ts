/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  notifyAutomationListening,
  type AutomationListeningChange,
  type AutomationListeningNoticeDeps,
} from './notify_automation_listening';

const state = (isEnabled: boolean, channels: string[]) => ({
  isEnabled,
  trigger: {
    rows: [
      { kind: 'alert' as const },
      { kind: 'slack' as const, event: 'message' as const, channels },
    ],
  },
});

const execute = jest.fn();
const checker = jest.fn();
const logger = loggingSystemMock.createLogger();

const setup = (overrides: Partial<AutomationListeningNoticeDeps> = {}) => {
  const deps: AutomationListeningNoticeDeps = {
    getActions: () =>
      ({
        getActionsClientWithRequestInSpace: jest.fn().mockResolvedValue({ execute }),
      }) as never,
    getChecker: () => checker,
    locator: { getRedirectUrl: () => '/s/ops/app/r?l=NIGHTSHIFT_AUTOMATION_LOCATOR' },
    kibanaUrl: 'https://kibana.example.com',
    logger,
    ...overrides,
  };
  return (change: Pick<AutomationListeningChange, 'before' | 'after'>) =>
    notifyAutomationListening(deps, {
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'ops',
      automationId: 'automation-1',
      ...change,
    });
};

const postedChannels = () =>
  execute.mock.calls.map(([{ params }]) => params.subActionParams.channel);

beforeEach(() => {
  jest.clearAllMocks();
  execute.mockResolvedValue({ status: 'ok' });
  checker.mockImplementation(async (_request, channel: string) => channel !== 'CUNBOUND');
});

it.each([
  ['create enabled', undefined, state(true, ['C1', 'C2']), ['C1', 'C2']],
  ['enable', state(false, ['C1']), state(true, ['C1']), ['C1']],
  ['add a channel while enabled', state(true, ['C1']), state(true, ['C1', 'C2']), ['C2']],
  ['plain edit', state(true, ['C1']), state(true, ['C1']), []],
  ['disable', state(true, ['C1']), state(false, ['C1']), []],
  ['names and unconnected channels', undefined, state(true, ['#ops', 'CUNBOUND', 'C1']), ['C1']],
])('%s', async (_label, before, after, expected) => {
  await setup()({ before, after: { ...after, name: 'Triage' } });

  expect(postedChannels()).toEqual(expected);
});

it.each([
  [
    'links the name to the automation',
    'https://kibana.example.com',
    'The *<https://kibana.example.com/s/ops/app/r?l=NIGHTSHIFT_AUTOMATION_LOCATOR|Triage &amp; fix>* automation is enabled in this channel and may run automatically on messages that match its conditions.',
  ],
  [
    'falls back to the plain name without a public base URL',
    undefined,
    'The *Triage &amp; fix* automation is enabled in this channel and may run automatically on messages that match its conditions.',
  ],
])('%s', async (_label, kibanaUrl, text) => {
  await setup({ kibanaUrl })({ after: { ...state(true, ['C1']), name: 'Triage  &\nfix' } });

  expect(execute).toHaveBeenCalledWith(
    expect.objectContaining({
      actionId: expect.any(String),
      params: { subAction: 'sendMessage', subActionParams: { channel: 'C1', text } },
    })
  );
});

it('posts nothing when the Elastic Slack app is unavailable', async () => {
  await setup({ getChecker: () => undefined })({
    after: { ...state(true, ['C1']), name: 'Triage' },
  });

  expect(execute).not.toHaveBeenCalled();
});
