/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { httpServerMock, savedObjectsClientMock } from '@kbn/core/server/mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { sendInvestigationNotificationsForExecution } from './notifications/send_investigation_notifications';
import { reportUnsuccessfulInvestigation } from './report_unsuccessful_investigation';
import { notifyInvestigationNotCreated } from './notifications/notify_investigation_not_created';

jest.mock('./notifications/send_investigation_notifications', () => ({
  sendInvestigationNotificationsForExecution: jest.fn(),
}));
jest.mock('./notifications/notify_investigation_not_created', () => ({
  ...jest.requireActual('./notifications/notify_investigation_not_created'),
  notifyInvestigationNotCreated: jest.fn(),
}));
const sendNotifications = jest.mocked(sendInvestigationNotificationsForExecution);
const notifyNotCreated = jest.mocked(notifyInvestigationNotCreated);

interface Execution {
  id: string;
  status: ExecutionStatus;
  error?: { type: string; message: string };
}

const report = async (
  execution: Execution,
  cause: Execution,
  { ensureError, reported = false }: { ensureError?: Error; reported?: boolean } = {}
) => {
  const client = {
    getUnsuccessfulRun: jest.fn().mockResolvedValue({ execution, investigationId: 'inv-1', cause }),
    ensureForFailure: ensureError
      ? jest.fn().mockRejectedValue(ensureError)
      : jest.fn().mockResolvedValue('inv-1'),
    isLatestInvestigationRun: jest.fn().mockResolvedValue(false),
  };
  const soClient = savedObjectsClientMock.create();
  if (reported) {
    soClient.get.mockResolvedValue({} as never);
  } else {
    soClient.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
  }
  await reportUnsuccessfulInvestigation(
    {
      getInvestigationsClient: () => client,
      getAutomationsSoClient: () => soClient,
      getTriggerEmitter: jest.fn(),
    } as never,
    {
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      executionId: 'parent-1',
      kibanaUrl: 'https://kibana.test',
      logger: loggerMock.create(),
      abortSignal: new AbortController().signal,
    }
  );
  return client;
};

const timedOutParent = {
  id: 'parent-1',
  status: ExecutionStatus.FAILED,
  error: {
    type: 'TimeoutError',
    message: 'Step execution exceeded the configured timeout of 10s.',
  },
};
const cancelledChild = {
  id: 'child-1',
  status: ExecutionStatus.CANCELLED,
  error: { type: 'CancellationError', message: 'Cancelled by user' },
};
const failedChild = {
  id: 'child-1',
  status: ExecutionStatus.FAILED,
  error: { type: 'Error', message: 'Step failed' },
};

describe('reportUnsuccessfulInvestigation', () => {
  beforeEach(() => {
    sendNotifications.mockReset().mockResolvedValue({} as never);
    notifyNotCreated.mockReset().mockResolvedValue(undefined);
  });

  it.each([
    [
      'the entry point timeout that cancelled the investigation',
      cancelledChild,
      timedOutParent,
      'Step execution exceeded the configured timeout of 10s.',
    ],
    [
      'a stopped investigation, whatever error it carries',
      cancelledChild,
      cancelledChild,
      'Investigation was stopped',
    ],
    ['the error of a failed investigation', failedChild, failedChild, 'Step failed'],
  ])('reports %s under the investigation run', async (_, execution, cause, reason) => {
    const client = await report(execution, cause);
    expect(client.ensureForFailure).toHaveBeenCalledWith('inv-1', 'child-1', reason);
    expect(sendNotifications).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ executionId: 'child-1' }),
      expect.objectContaining({ phase: 'failed', reason })
    );
  });

  it('reports a run whose investigation cannot be created and keeps the recovery error', async () => {
    const ensureError = new Error('Conversation creation unavailable');
    sendNotifications.mockRejectedValue(new Error('Investigation not found'));
    await expect(report(failedChild, failedChild, { ensureError })).rejects.toBe(ensureError);
    expect(notifyNotCreated).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ executionId: 'child-1' }),
      { investigationId: 'inv-1', reason: 'Step failed' }
    );
  });

  it('does not resend once a not-created notice reported the run', async () => {
    await report(failedChild, failedChild, { reported: true });
    expect(notifyNotCreated).not.toHaveBeenCalled();
    expect(sendNotifications).not.toHaveBeenCalled();
  });
});
