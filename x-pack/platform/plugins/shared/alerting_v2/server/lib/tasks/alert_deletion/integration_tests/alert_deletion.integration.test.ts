/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { EsTestCluster } from '@kbn/test';
import { createTestEsCluster } from '@kbn/test';
import { ToolingLog } from '@kbn/tooling-log';
import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { getAlertActionsResourceDefinition } from '../../../../resources/datastreams/alert_actions';
import { getAlertEventsResourceDefinition } from '../../../../resources/datastreams/alert_events';
import { DatastreamInitializer } from '../../../services/resource_service/datastream_initializer';
import { createLoggerService } from '../../../services/logger_service/logger_service.mock';
import { getAdhocAlertDeletionTaskId, PAGE_SIZE } from '../constants';
import type { AlertDeletionTaskParams } from '../task_definition';
import { AlertDeletionTaskRunner } from '../task_runner';
import type { AlertDeletionCleanup } from '../task_state';

const SPACE_ID = 'space-a';
const OTHER_SPACE_ID = 'space-b';
const DAY_MS = 24 * 60 * 60 * 1000;

const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

interface AlertEventInput {
  alertId: string;
  status: string;
  daysAgo: number;
  spaceId?: string;
  source?: string;
}

const params: AlertDeletionTaskParams = {
  mode: 'adhoc',
  spaceId: SPACE_ID,
  activeThresholdDays: 30,
  inactiveThresholdDays: 7,
};

describe('Alert deletion task (integration)', () => {
  let esServer: EsTestCluster;
  let esClient: ElasticsearchClient;

  const writeAlertEvents = async (events: AlertEventInput[]) => {
    const operations = events.flatMap(
      ({ alertId, status, daysAgo: age, spaceId = SPACE_ID, source = 'internal' }) => [
        { create: {} },
        {
          '@timestamp': daysAgo(age),
          space_id: spaceId,
          type: 'alert',
          source,
          rule: { id: 'rule-1', version: 1 },
          group_hash: `group-${alertId}`,
          status: 'breached',
          alert: { id: alertId, status },
        },
      ]
    );
    const response = await esClient.bulk({
      index: ALERT_EVENTS_DATA_STREAM,
      operations,
      refresh: true,
    });
    expect(response.errors).toBe(false);
  };

  const writeAlertActions = async (actions: Array<{ alertId?: string; spaceId?: string }>) => {
    const operations = actions.flatMap(({ alertId, spaceId = SPACE_ID }) => [
      { create: {} },
      {
        '@timestamp': daysAgo(40),
        space_id: spaceId,
        rule_id: 'rule-1',
        group_hash: `group-${alertId ?? 'series'}`,
        action_type: 'ack',
        ...(alertId ? { alert_id: alertId } : {}),
      },
    ]);
    const response = await esClient.bulk({
      index: ALERT_ACTIONS_DATA_STREAM,
      operations,
      refresh: true,
    });
    expect(response.errors).toBe(false);
  };

  const remainingAlertIds = async (spaceId: string) => {
    const response = await esClient.search<{ alert: { id: string } }>({
      index: ALERT_EVENTS_DATA_STREAM,
      size: 100,
      query: { term: { space_id: spaceId } },
    });
    return [...new Set(response.hits.hits.map(({ _source }) => _source?.alert.id))].sort();
  };

  const remainingActionAlertIds = async (spaceId: string) => {
    const response = await esClient.search<{ alert_id?: string }>({
      index: ALERT_ACTIONS_DATA_STREAM,
      size: 100,
      query: { term: { space_id: spaceId } },
    });
    return response.hits.hits.map(({ _source }) => _source?.alert_id ?? null).sort();
  };

  const createRunner = () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.fetch.mockResolvedValue({ docs: [], versionMap: new Map() });
    return new AlertDeletionTaskRunner(
      esClient,
      taskManager,
      securityServiceMock.createStart(),
      createLoggerService().loggerService
    );
  };

  const run = (runner: AlertDeletionTaskRunner, cleanup: AlertDeletionCleanup | null = null) => {
    const setCustomTaskRunEventFields = jest.fn();
    const result = runner.run({
      taskInstance: {
        id: getAdhocAlertDeletionTaskId(SPACE_ID),
        params,
        state: { cleanup },
      } as never,
      signal: new AbortController().signal,
      setCustomTaskRunEventFields,
    });
    return { result, setCustomTaskRunEventFields };
  };

  beforeAll(async () => {
    esServer = createTestEsCluster({
      log: new ToolingLog({ writeTo: process.stdout, level: 'info' }),
    });
    await esServer.start();
    esClient = esServer.getClient();
    for (const definition of [
      getAlertEventsResourceDefinition(),
      getAlertActionsResourceDefinition(),
    ]) {
      await new DatastreamInitializer(loggerMock.create(), esClient, definition).initialize();
    }
  });

  afterAll(async () => {
    await esServer.stop();
  });

  afterEach(async () => {
    await esClient.deleteByQuery({
      index: [ALERT_EVENTS_DATA_STREAM, ALERT_ACTIONS_DATA_STREAM],
      query: { match_all: {} },
      refresh: true,
    });
  });

  it('deletes only the alerts that match the thresholds in the space', async () => {
    await writeAlertEvents([
      { alertId: 'old-active', status: 'active', daysAgo: 60 },
      { alertId: 'old-active', status: 'active', daysAgo: 1 },
      { alertId: 'recent-active', status: 'active', daysAgo: 10 },
      { alertId: 'old-inactive', status: 'active', daysAgo: 40 },
      { alertId: 'old-inactive', status: 'inactive', daysAgo: 20 },
      { alertId: 'recently-inactive', status: 'active', daysAgo: 40 },
      { alertId: 'recently-inactive', status: 'inactive', daysAgo: 2 },
      { alertId: 'reactivated', status: 'inactive', daysAgo: 20 },
      { alertId: 'reactivated', status: 'active', daysAgo: 15 },
      { alertId: 'external', status: 'inactive', daysAgo: 20, source: 'external' },
      { alertId: 'other-space', status: 'inactive', daysAgo: 20, spaceId: OTHER_SPACE_ID },
    ]);
    await writeAlertActions([
      { alertId: 'old-active' },
      { alertId: 'old-inactive' },
      { alertId: 'recent-active' },
      {},
      { alertId: 'other-space', spaceId: OTHER_SPACE_ID },
    ]);
    const deleteByQuerySpy = jest.spyOn(esClient, 'deleteByQuery');

    const { result, setCustomTaskRunEventFields } = run(createRunner());

    await expect(result).resolves.toEqual({ state: { cleanup: null } });
    expect(await remainingAlertIds(SPACE_ID)).toEqual([
      'external',
      'reactivated',
      'recent-active',
      'recently-inactive',
    ]);
    expect(await remainingAlertIds(OTHER_SPACE_ID)).toEqual(['other-space']);
    expect(await remainingActionAlertIds(SPACE_ID)).toEqual([null, 'recent-active']);
    expect(await remainingActionAlertIds(OTHER_SPACE_ID)).toEqual(['other-space']);
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      alert_deletion: expect.objectContaining({ status: 'completed', alerts_deleted: 2 }),
    });

    const taskIds = await Promise.all(
      deleteByQuerySpy.mock.results.map(async ({ value }) => String((await value).task))
    );
    expect(taskIds).toHaveLength(2);
    for (const taskId of taskIds) {
      await expect(esClient.tasks.get({ task_id: taskId })).rejects.toBeInstanceOf(
        errors.ResponseError
      );
    }
    deleteByQuerySpy.mockRestore();
  });

  it('deletes matching alerts across more than one page', async () => {
    const oldAlertIds = Array.from({ length: PAGE_SIZE + 100 }, (_, i) => `old-${i}`);
    await writeAlertEvents([
      ...oldAlertIds.map((alertId) => ({ alertId, status: 'inactive', daysAgo: 20 })),
      { alertId: 'recent', status: 'inactive', daysAgo: 1 },
    ]);
    await writeAlertActions(oldAlertIds.map((alertId) => ({ alertId })));

    const { result, setCustomTaskRunEventFields } = run(createRunner());

    await expect(result).resolves.toEqual({ state: { cleanup: null } });
    expect(await remainingAlertIds(SPACE_ID)).toEqual(['recent']);
    expect(await remainingActionAlertIds(SPACE_ID)).toEqual([]);
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      alert_deletion: expect.objectContaining({
        status: 'completed',
        alerts_deleted: oldAlertIds.length,
      }),
    });
  });

  it('finishes a cleanup that was interrupted between data streams', async () => {
    await writeAlertEvents([
      { alertId: 'old-inactive', status: 'inactive', daysAgo: 20 },
      { alertId: 'old-inactive-2', status: 'inactive', daysAgo: 20 },
    ]);
    await writeAlertActions([{ alertId: 'old-inactive-2' }]);

    const { result, setCustomTaskRunEventFields } = run(createRunner(), {
      startedAt: new Date().toISOString(),
      cutoffs: { active: daysAgo(30), inactive: daysAgo(7) },
      cursor: 'old-inactive',
      page: { alertIds: ['old-inactive'], phase: 'rule_events', esTaskId: null },
      alertsDeleted: 4,
    });

    await expect(result).resolves.toEqual({ state: { cleanup: null } });
    expect(await remainingAlertIds(SPACE_ID)).toEqual([]);
    expect(await remainingActionAlertIds(SPACE_ID)).toEqual([]);
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      alert_deletion: expect.objectContaining({ status: 'completed', alerts_deleted: 6 }),
    });
  });
});
