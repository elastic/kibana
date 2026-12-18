/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { securityServiceMock } from '@kbn/core-security-server-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { EventLogServiceContract } from '../event_log_service/event_log_service';
import { AlertDeletionService } from './alert_deletion_service';

const SPACE_ID = 'space-a';
const TASK_ID = 'alerting_v2:alert_deletion:adhoc:space-a';

describe('AlertDeletionService', () => {
  const request = httpServerMock.createKibanaRequest();
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  const taskManager = taskManagerMock.createStart();
  const security = securityServiceMock.createStart();
  const auditLogger = security.audit.asScoped(request);
  const eventLogService = {
    findLatestAlertDeletionRun: jest.fn(),
  } as unknown as jest.Mocked<EventLogServiceContract>;

  const service = new AlertDeletionService(
    request,
    SPACE_ID,
    esClient,
    taskManager,
    security,
    eventLogService
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('preview', () => {
    const inactiveBuckets = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        key: { alert_id: `alert-${index}` },
        first_seen: { value: Date.parse('2020-01-01T00:00:00.000Z') },
        last_seen: { value: Date.parse('2020-01-02T00:00:00.000Z') },
        latest_status: { top: [{ metrics: { 'alert.status': 'inactive' } }] },
      }));

    afterEach(() => {
      jest.useRealTimers();
    });

    it('returns the exact count when every alert was scanned', async () => {
      esClient.search
        .mockResolvedValueOnce({
          aggregations: { alerts: { buckets: inactiveBuckets(1234) } },
        } as never)
        .mockResolvedValueOnce({ aggregations: { alerts: { buckets: [] } } } as never);

      await expect(service.preview({ inactiveThresholdDays: 7 })).resolves.toEqual({
        count: 1234,
        isPartial: false,
      });

      const [searchRequest] = esClient.search.mock.calls[0];
      expect(searchRequest?.query?.bool?.filter).toContainEqual({ term: { space_id: SPACE_ID } });
    });

    it('returns the partial count when the budget runs out', async () => {
      jest.useFakeTimers();
      esClient.search
        .mockResolvedValueOnce({
          aggregations: { alerts: { buckets: inactiveBuckets(1234) } },
        } as never)
        .mockImplementationOnce(
          (_request, options) =>
            new Promise((_resolve, reject) => {
              options?.signal?.addEventListener('abort', () =>
                reject(new Error('Request aborted'))
              );
            }) as never
        );

      const result = service.preview({ inactiveThresholdDays: 7 });
      await jest.advanceTimersByTimeAsync(10_000);

      await expect(result).resolves.toEqual({ count: 1234, isPartial: true });
    });
  });

  describe('schedule', () => {
    it('schedules the ad hoc task for the space and audits it', async () => {
      await service.schedule({ activeThresholdDays: 30 });

      expect(taskManager.schedule).toHaveBeenCalledWith({
        id: TASK_ID,
        taskType: 'alerting_v2:alert_deletion',
        scope: ['alerting_v2:alert_deletion:space:space-a'],
        params: { mode: 'adhoc', spaceId: SPACE_ID, activeThresholdDays: 30 },
        state: { cleanup: null },
      });
      expect(auditLogger.log).toHaveBeenCalledWith({
        message: 'User has scheduled deletion task for alerts in space [id=space-a]',
        event: {
          action: 'alerting_v2_alert_schedule_delete',
          category: ['database'],
          type: ['deletion'],
          outcome: 'success',
        },
        kibana: { space_id: SPACE_ID },
      });
    });

    it('returns a conflict when a deletion is already running in the space', async () => {
      taskManager.schedule.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createConflictError('task', TASK_ID)
      );

      const error = await service.schedule({ inactiveThresholdDays: 7 }).catch((e) => e);

      expect(Boom.isBoom(error)).toBe(true);
      expect(error.output.statusCode).toBe(409);
      expect(error.data).toEqual({
        code: 'ALERT_DELETION_ALREADY_RUNNING',
        details: { space_id: SPACE_ID },
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Failed attempt to schedule deletion task for alerts in space [id=space-a]',
          event: expect.objectContaining({ outcome: 'failure' }),
        })
      );
    });

    it('audits and rethrows other errors', async () => {
      taskManager.schedule.mockRejectedValueOnce(new Error('boom'));

      await expect(service.schedule({ inactiveThresholdDays: 7 })).rejects.toThrow('boom');

      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ outcome: 'failure' }),
          error: { code: 'Error', message: 'boom' },
        })
      );
    });
  });

  describe('getLastRun', () => {
    it('reads the latest run of the space', async () => {
      const run = { timestamp: '2026-01-01T00:00:00.000Z', status: 'completed', alertsDeleted: 3 };
      eventLogService.findLatestAlertDeletionRun.mockResolvedValueOnce(run as never);

      await expect(service.getLastRun()).resolves.toEqual(run);
      expect(eventLogService.findLatestAlertDeletionRun).toHaveBeenCalledWith(SPACE_ID);
    });
  });
});
