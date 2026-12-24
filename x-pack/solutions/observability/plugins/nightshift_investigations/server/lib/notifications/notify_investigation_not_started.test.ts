/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { InvestigationNotificationDestination } from '../../../common';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import {
  getInvestigationQuotaReachedMessage,
  getNightshiftSettingsUrl,
  getInvestigationNotCreatedMessage,
  getNotStartedNoticeTargets,
  getQuotaNoticeId,
  getWorkflowExecutionUrl,
  notifyInvestigationNotStarted,
  type LimitNoticeReason,
} from './notify_investigation_not_started';
import type { SlackNoticeTarget } from './post_slack_notice';

const settingsLocator = {
  getRedirectUrl: jest.fn().mockReturnValue('/app/r?l=NIGHTSHIFT_SETTINGS_LOCATOR'),
};
const kibanaUrl = 'https://kibana.example.com';
const settingsUrl = 'https://kibana.example.com/app/r?l=NIGHTSHIFT_SETTINGS_LOCATOR';
const today = new Date().toISOString().slice(0, 10);
const noticeId = getQuotaNoticeId('C1');
const marker = (id: string, date: string) =>
  ({
    id,
    type: 'nightshift-automation-budget',
    references: [],
    version: 'v1',
    attributes: { automationId: id, date, used: 1 },
  }) as never;

describe('notifyInvestigationNotStarted', () => {
  const request = {} as KibanaRequest;
  const signal = new AbortController().signal;
  const logger = { warn: jest.fn() };
  const threadTarget = (channel: string): SlackNoticeTarget => ({
    connectorId: 'elastic-apps-slack',
    channel,
    threadTs: '1700000000.000100',
  });

  const setup = (executeResult: object = { status: 'ok' }, runSignal = signal) => {
    const soClient = savedObjectsClientMock.create();
    soClient.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
    const execute = jest.fn().mockResolvedValue(executeResult);
    const getActions = jest.fn().mockReturnValue({
      getActionsClientWithRequestInSpace: jest.fn().mockResolvedValue({ execute }),
    });
    const notify = (targets: SlackNoticeTarget[], reason: LimitNoticeReason) =>
      notifyInvestigationNotStarted({
        getSoClient: () => soClient,
        getActions,
        request,
        spaceId: 'default',
        targets,
        notice: { type: 'limit_reached', reason },
        settingsLocator,
        kibanaUrl,
        signal: runSignal,
        logger,
      });
    const run = (
      channel = 'C1',
      deniedBy: 'automatic' | 'manual' | 'all' = 'automatic',
      limit?: number
    ) => notify([threadTarget(channel)], { type: 'quota', deniedBy, limit });
    return { soClient, execute, getActions, run, notify };
  };

  beforeEach(() => logger.warn.mockClear());

  it('replies in the thread through the Elastic Slack connector and claims the channel marker', async () => {
    const { soClient, execute, run } = setup();

    await run();

    expect(soClient.create).toHaveBeenCalledWith(
      'nightshift-automation-budget',
      { automationId: noticeId, date: today, used: 1 },
      { id: noticeId, overwrite: false }
    );
    expect(execute).toHaveBeenCalledWith({
      actionId: 'elastic-apps-slack',
      signal,
      params: {
        subAction: 'sendMessage',
        subActionParams: {
          channel: 'C1',
          text: getInvestigationQuotaReachedMessage({ settingsUrl }),
          threadTs: '1700000000.000100',
        },
      },
    });
  });

  it("posts an automation's limit to its channel through its connector, with a marker per automation", async () => {
    const { soClient, execute, notify } = setup();
    const automationNoticeId = 'automation-limit-notice:a1:C2';

    await notify([{ connectorId: 'slack-connector', channel: 'C2' }], {
      type: 'automation',
      automationId: 'a1',
      automationName: 'Checkout <errors>',
      limit: 3,
    });

    expect(soClient.create).toHaveBeenCalledWith(
      'nightshift-automation-budget',
      { automationId: automationNoticeId, date: today, used: 1 },
      { id: automationNoticeId, overwrite: false }
    );
    expect(execute).toHaveBeenCalledWith({
      actionId: 'slack-connector',
      signal,
      params: {
        subAction: 'sendMessage',
        subActionParams: {
          channel: 'C2',
          text: 'The automation *Checkout &lt;errors&gt;* has reached its daily limit of 3 investigations. It resumes at 00:00 UTC, or an admin can raise the limit on the automation.',
        },
      },
    });
  });

  it('names the limit that denied the start, with its own channel marker', async () => {
    const { soClient, execute, run } = setup();

    await run('C1', 'all', 10);

    expect(soClient.create).toHaveBeenCalledWith(
      'nightshift-automation-budget',
      expect.objectContaining({ automationId: 'investigation-quota-notice:all:C1' }),
      { id: 'investigation-quota-notice:all:C1', overwrite: false }
    );
    expect(execute.mock.calls[0][0].params.subActionParams.text).toBe(
      `Elastic nightshift has reached today's limit of 10 investigations in total. New investigations resume at 00:00 UTC, or an admin can raise the limit in <${settingsUrl}|settings>.`
    );
  });

  it('links the settings page in the workflow space for an admin to follow', async () => {
    const { execute, run } = setup();

    await run('C1', undefined, 5);

    expect(settingsLocator.getRedirectUrl).toHaveBeenCalledWith(
      { tab: 'investigations' },
      { spaceId: 'default' }
    );
    const { text } = execute.mock.calls[0][0].params.subActionParams;
    expect(text).toBe(
      `Elastic nightshift has reached today's limit of 5 automatic investigations across all automations. New investigations resume at 00:00 UTC, or an admin can raise the limit in <${settingsUrl}|settings>.`
    );
  });

  it('posts once per channel and day', async () => {
    const { soClient, execute, run } = setup();
    soClient.get.mockImplementation(async (_type, id) => {
      if (id === noticeId) return marker(id, today);
      throw SavedObjectsErrorHelpers.createGenericNotFoundError();
    });

    await run('C1');
    expect(execute).not.toHaveBeenCalled();

    await run('C2');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          subActionParams: expect.objectContaining({ channel: 'C2' }),
        }),
      })
    );
  });

  it('posts again on a later day', async () => {
    const { soClient, execute, run } = setup();
    soClient.get.mockResolvedValue(marker(noticeId, '2020-01-01'));

    await run();

    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('logs a failed delivery and still posts to the other channels', async () => {
    const { execute, notify } = setup();
    execute
      .mockResolvedValueOnce({ status: 'error', serviceMessage: 'channel_not_found' })
      .mockRejectedValueOnce(new Error('unauthorized'));

    await expect(
      notify(
        ['C1', 'C2', 'C3'].map((channel) => ({ connectorId: 'slack-connector', channel })),
        { type: 'quota', deniedBy: 'automatic' }
      )
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('channel_not_found'));
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('unauthorized'));
    expect(execute.mock.calls.map(([{ params }]) => params.subActionParams.channel)).toEqual([
      'C1',
      'C2',
      'C3',
    ]);
  });

  it('claims no further channel once the run is cancelled', async () => {
    const controller = new AbortController();
    const { soClient, execute, notify } = setup(undefined, controller.signal);
    execute.mockImplementationOnce(async () => {
      controller.abort();
      return { status: 'ok' };
    });

    await notify(
      [
        { connectorId: 'slack-connector', channel: 'C1' },
        { connectorId: 'slack-connector', channel: 'C2' },
      ],
      { type: 'quota', deniedBy: 'automatic' }
    );

    expect(soClient.create).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('logs instead of throwing when the saved objects client is unavailable', async () => {
    const { getActions } = setup();

    await expect(
      notifyInvestigationNotStarted({
        getSoClient: () => {
          throw new Error('savedObjects is not available');
        },
        getActions,
        request,
        spaceId: 'default',
        targets: [threadTarget('C1')],
        notice: { type: 'limit_reached', reason: { type: 'quota', deniedBy: 'automatic' } },
        settingsLocator,
        kibanaUrl,
        signal,
        logger,
      })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('savedObjects'));
  });

  it('logs instead of throwing when the actions plugin is unavailable', async () => {
    const { getActions, run } = setup();
    getActions.mockReturnValue(undefined);

    await expect(run()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('getNightshiftSettingsUrl', () => {
  it('leaves the link out when no Kibana URL is known or the URL is unusable', () => {
    expect(
      getNightshiftSettingsUrl({ locator: settingsLocator, spaceId: 'default' })
    ).toBeUndefined();
    expect(
      getNightshiftSettingsUrl({ locator: settingsLocator, spaceId: 'default', kibanaUrl: 'nope' })
    ).toBeUndefined();
    expect(getInvestigationQuotaReachedMessage()).toBe(
      "Elastic nightshift has reached today's limit for automatic investigations across all automations. New investigations resume at 00:00 UTC, or an admin can raise the limit in settings."
    );
    expect(getInvestigationQuotaReachedMessage({ limit: 1 })).toBe(
      "Elastic nightshift has reached today's limit of 1 automatic investigation across all automations. New investigations resume at 00:00 UTC, or an admin can raise the limit in settings."
    );
    expect(getInvestigationQuotaReachedMessage({ limit: 0, deniedBy: 'manual' })).toBe(
      "Elastic nightshift has reached today's limit of 0 manual investigations. New investigations stay blocked until an admin changes the limit or turns off enforcement in settings."
    );
    expect(getInvestigationQuotaReachedMessage({ limit: 5 })).toBe(
      "Elastic nightshift has reached today's limit of 5 automatic investigations across all automations. New investigations resume at 00:00 UTC, or an admin can raise the limit in settings."
    );
    expect(getInvestigationQuotaReachedMessage({ deniedBy: 'manual', limit: 1 })).toBe(
      "Elastic nightshift has reached today's limit of 1 manual investigation. New investigations resume at 00:00 UTC, or an admin can raise the limit in settings."
    );
  });
});

describe('not-created notices', () => {
  const request = {} as KibanaRequest;
  const signal = new AbortController().signal;
  const logger = { warn: jest.fn() };
  const workflowExecutionUrl =
    'https://kibana.example.com/app/workflows/wf-1?executionId=exec-1&tab=executions';

  const setup = (abortSignal: AbortSignal = signal) => {
    const soClient = savedObjectsClientMock.create();
    const execute = jest.fn().mockResolvedValue({ status: 'ok' });
    const getActions = jest.fn().mockReturnValue({
      getActionsClientWithRequestInSpace: jest.fn().mockResolvedValue({ execute }),
    });
    const notify = () =>
      notifyInvestigationNotStarted({
        getSoClient: () => soClient,
        getActions,
        request,
        spaceId: 'default',
        targets: [
          { connectorId: 'slack-1', channel: 'C1' },
          { connectorId: 'slack-1', channel: 'C2' },
        ],
        notice: {
          type: 'not_created',
          executionId: 'exec-1',
          reason: 'Model unavailable',
          workflowExecutionUrl,
        },
        signal: abortSignal,
        logger,
      });
    return { soClient, execute, notify };
  };

  it('keeps thread-mode destinations only when asked to', () => {
    const notificationDestinations: InvestigationNotificationDestination[] = [
      { type: 'slack', connector_id: 'slack-1', params: { channel: 'C1' } },
      { type: 'slack', connector_id: 'slack-1', params: { channel: 'C2', thread_ts: '17.1' } },
    ];
    expect(getNotStartedNoticeTargets({ notificationDestinations })).toEqual([
      { connectorId: 'slack-1', channel: 'C1' },
    ]);
    expect(getNotStartedNoticeTargets({ notificationDestinations, includeThreads: true })).toEqual([
      { connectorId: 'slack-1', channel: 'C1' },
      { connectorId: 'slack-1', channel: 'C2', threadTs: '17.1' },
    ]);
  });

  it('does not claim the execution once the run is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const { soClient, execute, notify } = setup(controller.signal);
    await notify();
    expect(soClient.create).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('claims one marker per execution and posts to every channel', async () => {
    const { soClient, execute, notify } = setup();
    await notify();
    expect(soClient.create).toHaveBeenCalledTimes(1);
    expect(soClient.create).toHaveBeenCalledWith(
      'nightshift-automation-budget',
      expect.objectContaining({ automationId: 'investigation-not-created-notice:exec-1' }),
      { id: 'investigation-not-created-notice:exec-1', overwrite: false }
    );
    expect(execute.mock.calls.map(([{ params }]) => params.subActionParams.channel)).toEqual([
      'C1',
      'C2',
    ]);
  });

  it('posts nothing when another handler claimed the execution', async () => {
    const { soClient, execute, notify } = setup();
    soClient.create.mockRejectedValue(
      SavedObjectsErrorHelpers.createConflictError('nightshift-automation-budget', 'exec-1')
    );
    await notify();
    expect(execute).not.toHaveBeenCalled();
  });

  it('describes the failure with a link to the execution', () => {
    expect(
      getInvestigationNotCreatedMessage({
        reason: 'Model\n unavailable <@U1>',
        workflowExecutionUrl,
      })
    ).toBe(
      'Elastic nightshift could not start an investigation: Model unavailable &lt;@U1&gt;. <https://kibana.example.com/app/workflows/wf-1?executionId=exec-1&amp;tab=executions|View the failed workflow execution>'
    );
  });

  it("shows only the message of a failed HTTP step's JSON response body", () => {
    const body = JSON.stringify({
      statusCode: 500,
      error: 'Internal Server Error',
      message: 'conversation store unavailable',
      attributes: { data: {} },
    });
    expect(getInvestigationNotCreatedMessage({ reason: `HTTP 500: ${body}` })).toMatch(
      /^Elastic nightshift could not start an investigation: conversation store unavailable\. /
    );
    expect(getInvestigationNotCreatedMessage({ reason: 'HTTP 502: {"statusCode":502' })).toMatch(
      /^Elastic nightshift could not start an investigation: HTTP 502: \{/
    );
    expect(getInvestigationNotCreatedMessage({ reason: 'HTTP 503: {"statusCode":503}' })).toMatch(
      /^Elastic nightshift could not start an investigation: Request failed with status 503\. /
    );
  });

  it('bounds the reason and works without a link', () => {
    const message = getInvestigationNotCreatedMessage({ reason: 'x'.repeat(5000) });
    expect(message.length).toBeLessThan(700);
    expect(message).toMatch(/The workflow execution history has the details\.$/);
  });

  it('builds space-aware workflow execution URLs', () => {
    expect(
      getWorkflowExecutionUrl({
        workflowId: 'wf-1',
        executionId: 'exec-1',
        spaceId: 'default',
        kibanaUrl: 'https://kibana.example.com',
      })
    ).toBe(workflowExecutionUrl);
    expect(
      getWorkflowExecutionUrl({
        workflowId: 'wf-1',
        executionId: 'exec-1',
        spaceId: 'ops',
        kibanaUrl: 'https://kibana.example.com/base/',
      })
    ).toBe(
      'https://kibana.example.com/base/s/ops/app/workflows/wf-1?executionId=exec-1&tab=executions'
    );
    expect(
      getWorkflowExecutionUrl({ workflowId: 'wf-1', executionId: 'exec-1', spaceId: 'default' })
    ).toBeUndefined();
  });
});
