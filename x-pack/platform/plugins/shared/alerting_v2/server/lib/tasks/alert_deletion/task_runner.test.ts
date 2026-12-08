/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { createLoggerService } from '../../services/logger_service/logger_service.mock';
import { getAdhocAlertDeletionTaskId } from './constants';
import type { AlertDeletionTaskParams } from './task_definition';
import { AlertDeletionTaskRunner } from './task_runner';
import type { AlertDeletionCleanup } from './task_state';
import { stateSchemaByVersion } from './task_state';

const NOW = new Date('2026-10-15T12:00:00.000Z');
const SPACE_ID = 'space-a';
const TASK_ID = getAdhocAlertDeletionTaskId(SPACE_ID);
const OLD = Date.parse('2025-01-01T00:00:00.000Z');

const params: AlertDeletionTaskParams = {
  mode: 'adhoc',
  spaceId: SPACE_ID,
  activeThresholdDays: 90,
  inactiveThresholdDays: 30,
};

const inProgressCleanup = (
  overrides: Partial<AlertDeletionCleanup> = {}
): AlertDeletionCleanup => ({
  startedAt: NOW.toISOString(),
  cutoffs: { active: '2026-07-17T12:00:00.000Z', inactive: '2026-09-15T12:00:00.000Z' },
  cursor: 'alert-1',
  page: { alertIds: ['alert-1'], phase: 'alert_actions', esTaskId: 'node:1' },
  alertsDeleted: 0,
  ...overrides,
});

const searchPage = (buckets: Array<{ id: string; status: string }>) => ({
  aggregations: {
    alerts: {
      buckets: buckets.map(({ id, status }) => ({
        key: { alert_id: id },
        first_seen: { value: OLD },
        last_seen: { value: OLD },
        latest_status: { top: [{ sort: [OLD], metrics: { 'alert.status': status } }] },
      })),
    },
  },
});

const completedTask = (deleted = 1) => ({
  completed: true,
  task: {},
  response: { deleted, failures: [] },
});

describe('AlertDeletionTaskRunner', () => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const taskManager = taskManagerMock.createStart();
  const security = securityServiceMock.createStart();
  const { loggerService, mockLogger } = createLoggerService();
  const setCustomTaskRunEventFields = jest.fn();

  const runner = new AlertDeletionTaskRunner(esClient, taskManager, security, loggerService);

  const run = ({
    state = { cleanup: null },
    taskParams = params,
    signal = new AbortController().signal,
  }: {
    state?: { cleanup: AlertDeletionCleanup | null };
    taskParams?: Partial<AlertDeletionTaskParams>;
    signal?: AbortSignal;
  } = {}) =>
    runner
      .run({
        taskInstance: { id: TASK_ID, params: taskParams, state } as never,
        signal,
        setCustomTaskRunEventFields,
      })
      .then((result) => {
        stateSchemaByVersion[1].schema.validate(result.state);
        return result;
      });

  const runToEnd = async (...args: Parameters<typeof run>) => {
    const promise = run(...args).catch((error) => error);
    await jest.runAllTimersAsync();
    return promise;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(NOW);
    taskManager.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    esClient.deleteByQuery.mockResolvedValue({ task: 'node:1' });
    esClient.tasks.get.mockResolvedValue(completedTask() as never);
    esClient.delete.mockResolvedValue({} as never);
    esClient.tasks.cancel.mockResolvedValue({} as never);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('waits a minute when another cleanup is running in the same space', async () => {
    taskManager.fetch.mockResolvedValueOnce({
      docs: [{ id: 'other-task', state: { cleanup: inProgressCleanup() } }],
      versionMap: new Map(),
    } as never);

    const result = await run();

    expect(result).toEqual({
      state: { cleanup: null },
      runAt: new Date(NOW.getTime() + 60_000),
    });
    expect(esClient.search).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).not.toHaveBeenCalled();
  });

  it('ignores its own task when checking whether the space is busy', async () => {
    taskManager.fetch.mockResolvedValueOnce({
      docs: [{ id: TASK_ID, state: { cleanup: inProgressCleanup() } }],
      versionMap: new Map(),
    } as never);
    esClient.search.mockResolvedValueOnce({} as never);

    const result = await runToEnd();

    expect(result).toEqual({ state: { cleanup: null } });
  });

  it('deletes alert actions then rule events for each selected alert and completes', async () => {
    esClient.search
      .mockResolvedValueOnce(
        searchPage([
          { id: 'alert-1', status: 'inactive' },
          { id: 'alert-2', status: 'active' },
        ]) as never
      )
      .mockResolvedValueOnce({} as never);

    const result = await runToEnd();

    expect(result).toEqual({ state: { cleanup: null } });
    expect(esClient.deleteByQuery).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        index: ALERT_ACTIONS_DATA_STREAM,
        wait_for_completion: false,
        requests_per_second: 1_000,
        conflicts: 'proceed',
        query: {
          bool: {
            filter: [
              { term: { space_id: SPACE_ID } },
              { terms: { alert_id: ['alert-1', 'alert-2'] } },
            ],
          },
        },
      }),
      expect.anything()
    );
    expect(esClient.deleteByQuery).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        index: ALERT_EVENTS_DATA_STREAM,
        query: {
          bool: {
            filter: [
              { term: { space_id: SPACE_ID } },
              { terms: { 'alert.id': ['alert-1', 'alert-2'] } },
            ],
          },
        },
      }),
      expect.anything()
    );
    expect(esClient.delete).toHaveBeenCalledTimes(2);
    expect(esClient.delete).toHaveBeenCalledWith({ index: '.tasks', id: 'node:1' });
    expect(esClient.search.mock.calls[1][0]?.aggs?.alerts.composite?.after).toEqual({
      alert_id: 'alert-2',
    });
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: {
        space_id: SPACE_ID,
        mode: 'adhoc',
        status: 'completed',
        alerts_deleted: 2,
        started_at: NOW.toISOString(),
      },
    });
    expect(security.audit.withoutRequest.log).toHaveBeenCalledTimes(1);
    expect(security.audit.withoutRequest.log).toHaveBeenCalledWith(
      expect.objectContaining({
        message: `System has deleted 2 alerts in space [id=${SPACE_ID}]`,
        event: expect.objectContaining({ action: 'alerting_v2_alert_delete', outcome: 'success' }),
        kibana: { space_id: SPACE_ID },
      })
    );
  });

  it('deletes every page of matching alerts before completing', async () => {
    esClient.search
      .mockResolvedValueOnce(searchPage([{ id: 'alert-1', status: 'inactive' }]) as never)
      .mockResolvedValueOnce(searchPage([{ id: 'alert-2', status: 'inactive' }]) as never)
      .mockResolvedValueOnce({} as never);

    const result = await runToEnd();

    expect(result).toEqual({ state: { cleanup: null } });
    expect(
      esClient.search.mock.calls.map(([request]) => request?.aggs?.alerts.composite?.after)
    ).toEqual([undefined, { alert_id: 'alert-1' }, { alert_id: 'alert-2' }]);
    expect(
      esClient.deleteByQuery.mock.calls.map(([request]) => [
        request.index,
        JSON.stringify(request.query),
      ])
    ).toEqual([
      [ALERT_ACTIONS_DATA_STREAM, expect.stringContaining('"alert-1"')],
      [ALERT_EVENTS_DATA_STREAM, expect.stringContaining('"alert-1"')],
      [ALERT_ACTIONS_DATA_STREAM, expect.stringContaining('"alert-2"')],
      [ALERT_EVENTS_DATA_STREAM, expect.stringContaining('"alert-2"')],
    ]);
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'completed', alerts_deleted: 2 }),
    });
  });

  it('finishes a cleanup across runs and audits it once', async () => {
    let ruleEventsDeleteFinished = false;
    esClient.search
      .mockResolvedValueOnce(searchPage([{ id: 'alert-1', status: 'inactive' }]) as never)
      .mockResolvedValueOnce({} as never);
    esClient.deleteByQuery
      .mockResolvedValueOnce({ task: 'node:1' })
      .mockResolvedValueOnce({ task: 'node:2' });
    esClient.tasks.get.mockImplementation((async ({ task_id: taskId }: { task_id: string }) =>
      taskId === 'node:2' && !ruleEventsDeleteFinished
        ? { completed: false, task: {} }
        : completedTask()) as never);

    const firstRun = await runToEnd();

    expect(firstRun).toEqual({
      state: {
        cleanup: expect.objectContaining({
          cursor: 'alert-1',
          page: { alertIds: ['alert-1'], phase: 'rule_events', esTaskId: 'node:2' },
          alertsDeleted: 0,
        }),
      },
      runAt: expect.any(Date),
    });
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      alert_deletion: expect.objectContaining({ status: 'in_progress', alerts_deleted: 0 }),
    });
    expect(security.audit.withoutRequest.log).not.toHaveBeenCalled();

    ruleEventsDeleteFinished = true;
    const secondRun = await runToEnd({ state: firstRun.state });

    expect(secondRun).toEqual({ state: { cleanup: null } });
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(2);
    expect(taskManager.fetch).toHaveBeenCalledTimes(1);
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      alert_deletion: expect.objectContaining({
        status: 'completed',
        alerts_deleted: 1,
        started_at: NOW.toISOString(),
      }),
    });
    expect(security.audit.withoutRequest.log).toHaveBeenCalledTimes(1);
  });

  it('keeps deleting when the .tasks result cannot be removed', async () => {
    esClient.search
      .mockResolvedValueOnce(searchPage([{ id: 'alert-1', status: 'inactive' }]) as never)
      .mockResolvedValueOnce({} as never);
    esClient.delete.mockRejectedValue(
      new errors.ResponseError({ statusCode: 403 } as DiagnosticResult)
    );

    const result = await runToEnd();

    expect(result).toEqual({ state: { cleanup: null } });
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(2);
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'completed', alerts_deleted: 1 }),
    });
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Failed to remove the result of delete by query task node:1 from .tasks',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_ES_TASK_CLEANUP_FAILED,
        }),
      })
    );
  });

  it('fails without cancelling anything when the delete by query cannot be started', async () => {
    esClient.search.mockResolvedValueOnce(
      searchPage([{ id: 'alert-1', status: 'inactive' }]) as never
    );
    esClient.deleteByQuery.mockRejectedValueOnce(new Error('cluster unavailable'));

    const error = await runToEnd();

    expect(error).toEqual(new Error('cluster unavailable'));
    expect(esClient.tasks.cancel).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'failed', alerts_deleted: 0 }),
    });
  });

  it('skips pages without matching alerts', async () => {
    esClient.search
      .mockResolvedValueOnce(searchPage([{ id: 'alert-1', status: 'active' }]) as never)
      .mockResolvedValueOnce({} as never);

    const result = await runToEnd({ taskParams: { ...params, activeThresholdDays: undefined } });

    expect(result).toEqual({ state: { cleanup: null } });
    expect(esClient.deleteByQuery).not.toHaveBeenCalled();
  });

  it('resumes polling the delete by query task from a previous run', async () => {
    esClient.search.mockResolvedValueOnce({} as never);

    const result = await runToEnd({ state: { cleanup: inProgressCleanup() } });

    expect(result).toEqual({ state: { cleanup: null } });
    expect(taskManager.fetch).not.toHaveBeenCalled();
    expect(esClient.tasks.get).toHaveBeenCalledWith(
      { task_id: 'node:1', wait_for_completion: false },
      expect.anything()
    );
    expect(esClient.deleteByQuery).toHaveBeenCalledTimes(1);
    expect(esClient.deleteByQuery).toHaveBeenCalledWith(
      expect.objectContaining({ index: ALERT_EVENTS_DATA_STREAM }),
      expect.anything()
    );
  });

  it('saves progress and reschedules when the run budget is used up', async () => {
    esClient.tasks.get.mockResolvedValue({ completed: false, task: {} } as never);

    const result = await runToEnd({ state: { cleanup: inProgressCleanup() } });

    expect(result).toEqual({
      state: { cleanup: inProgressCleanup() },
      runAt: expect.any(Date),
    });
    expect(esClient.tasks.cancel).not.toHaveBeenCalled();
    expect(esClient.delete).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'in_progress', alerts_deleted: 0 }),
    });
    expect(security.audit.withoutRequest.log).not.toHaveBeenCalled();
  });

  it('saves progress without failing when the run is aborted mid-request', async () => {
    const abortController = new AbortController();
    esClient.tasks.get.mockImplementationOnce(async () => {
      abortController.abort();
      throw new Error('Request aborted');
    });

    const result = await runToEnd({
      state: { cleanup: inProgressCleanup() },
      signal: abortController.signal,
    });

    expect(result).toEqual({ state: { cleanup: inProgressCleanup() }, runAt: expect.any(Date) });
    expect(esClient.tasks.cancel).not.toHaveBeenCalled();
  });

  it('cancels the delete by query task and fails when it reports failures', async () => {
    esClient.tasks.get.mockResolvedValueOnce({
      completed: true,
      task: {},
      response: {
        deleted: 0,
        failures: [{ cause: { type: 'search_phase_execution_exception', reason: 'boom' } }],
      },
    } as never);

    const error = await runToEnd({ state: { cleanup: inProgressCleanup({ alertsDeleted: 3 }) } });

    expect(error).toEqual(new Error('Delete by query task node:1 failed: boom'));
    expect(esClient.tasks.cancel).toHaveBeenCalledWith({ task_id: 'node:1' });
    expect(esClient.delete).toHaveBeenCalledWith({ index: '.tasks', id: 'node:1' });
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'failed', alerts_deleted: 3 }),
    });
    expect(security.audit.withoutRequest.log).toHaveBeenCalledWith(
      expect.objectContaining({
        event: expect.objectContaining({ outcome: 'failure' }),
        error: { code: 'Error', message: 'Delete by query task node:1 failed: boom' },
      })
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      'Alert deletion failed after deleting 3 alerts',
      expect.objectContaining({
        labels: expect.objectContaining({ code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_FAILED }),
      })
    );
  });

  it('deletes the page again when its delete by query task no longer exists', async () => {
    esClient.tasks.get.mockRejectedValueOnce(
      new errors.ResponseError({ statusCode: 404 } as DiagnosticResult)
    );
    esClient.deleteByQuery.mockResolvedValueOnce({ task: 'node:2' });
    esClient.search.mockResolvedValueOnce({} as never);

    const result = await runToEnd({ state: { cleanup: inProgressCleanup() } });

    expect(result).toEqual({ state: { cleanup: null } });
    expect(esClient.deleteByQuery).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ index: ALERT_ACTIONS_DATA_STREAM }),
      expect.anything()
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Delete by query task node:1 no longer exists; deleting the page again',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_ES_TASK_NOT_FOUND,
        }),
      })
    );
  });

  it('keeps its progress and resumes in a minute after a transient Elasticsearch error', async () => {
    esClient.tasks.get.mockRejectedValueOnce(
      new errors.ResponseError({ statusCode: 503 } as DiagnosticResult)
    );

    const result = await runToEnd({ state: { cleanup: inProgressCleanup() } });

    expect(result).toEqual({
      state: { cleanup: inProgressCleanup() },
      runAt: new Date(NOW.getTime() + 60_000),
    });
    expect(esClient.tasks.cancel).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'in_progress' }),
    });
    expect(security.audit.withoutRequest.log).not.toHaveBeenCalled();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Alert deletion hit a transient Elasticsearch error and will resume in a minute',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_STEP_FAILED,
        }),
      })
    );
  });
  it('fails when no threshold is set', async () => {
    const error = await runToEnd({ taskParams: { mode: 'adhoc', spaceId: SPACE_ID } });

    expect(error).toEqual(new Error('Alert deletion requires an active or inactive threshold'));
    expect(esClient.search).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      alert_deletion: expect.objectContaining({ status: 'failed' }),
    });
    expect(security.audit.withoutRequest.log).toHaveBeenCalledWith(
      expect.objectContaining({ event: expect.objectContaining({ outcome: 'failure' }) })
    );
  });

  it('fails a cleanup that has been running for over a day', async () => {
    const error = await runToEnd({
      state: {
        cleanup: inProgressCleanup({
          startedAt: new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString(),
        }),
      },
    });

    expect(error).toEqual(new Error('Alert deletion did not finish within 1 day'));
    expect(esClient.tasks.cancel).toHaveBeenCalledWith({ task_id: 'node:1' });
  });

  it('still fails when cleaning up the delete by query task fails', async () => {
    esClient.tasks.get.mockRejectedValueOnce(new Error('cluster unavailable'));
    esClient.tasks.cancel.mockRejectedValueOnce(new Error('cancel failed'));

    const error = await runToEnd({ state: { cleanup: inProgressCleanup() } });

    expect(error).toEqual(new Error('cluster unavailable'));
    expect(mockLogger.warn).toHaveBeenCalledWith(
      'Failed to clean up delete by query task node:1',
      expect.objectContaining({
        labels: expect.objectContaining({
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_ES_TASK_CLEANUP_FAILED,
        }),
      })
    );
  });
});
