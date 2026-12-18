/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient, ScoutLogger } from '@kbn/scout';
import { measurePerformanceAsync } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import type { AlertDeletionLastRunResponse } from '@kbn/alerting-v2-schemas';
import { TASK_MANAGER_INDEX } from '@kbn/task-manager-plugin/server/constants';
import { getAdhocAlertDeletionTaskId } from '../../../../server/lib/tasks/alert_deletion/constants';
import { ALERT_DELETION_RUN_TIMEOUT_MS, COMMON_HEADERS, POLL_INTERVAL_MS } from '../constants';
import { getAlertDeletionLastRunUrl } from '../urls';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SeedAlertParams {
  alertId: string;
  /** Latest `alert.status` of the alert. */
  status: 'pending' | 'active' | 'recovering' | 'inactive';
  /** Age of the alert's only event. */
  daysAgo: number;
}

export type AlertDeletionLastRun = NonNullable<AlertDeletionLastRunResponse['last_run']>;

/**
 * Test-time helpers for the alert deletion task: seeds alerts straight into the
 * data streams and waits for a scheduled run to finish.
 */
export interface AlertDeletionService {
  /** Writes one rule-executor event per alert to `.rule-events`. */
  seedAlerts: (spaceId: string, alerts: SeedAlertParams[]) => Promise<void>;
  /** Writes one `.alert-actions` doc per alert id. */
  seedActions: (spaceId: string, alertIds: string[]) => Promise<void>;
  /** Distinct alert ids left in `.rule-events` for the space. */
  findAlertIds: (spaceId: string) => Promise<string[]>;
  /** Alert ids of the `.alert-actions` docs left for the space. */
  findActionAlertIds: (spaceId: string) => Promise<string[]>;
  /**
   * Waits until a run that reported after `sinceMs` finishes and Task Manager
   * removes its task, then returns the last run.
   */
  waitForRun: (spaceId: string, sinceMs: number) => Promise<AlertDeletionLastRun>;
  /** Waits until no deletion task is scheduled in the space, so it can't touch later fixtures. */
  waitForIdle: (spaceId: string) => Promise<void>;
  /** Removes the space's docs from both data streams. */
  cleanUp: (spaceId: string) => Promise<void>;
}

export const getAlertDeletionService = ({
  log,
  esClient,
  kbnClient,
}: {
  log: ScoutLogger;
  esClient: EsClient;
  kbnClient: KbnClient;
}): AlertDeletionService => {
  const getLastRun = async (spaceId: string) => {
    const { data } = await kbnClient.request<AlertDeletionLastRunResponse>({
      method: 'GET',
      path: getAlertDeletionLastRunUrl(spaceId),
      headers: COMMON_HEADERS,
    });
    return data.last_run;
  };

  const isTaskScheduled = async (spaceId: string) => {
    const response = await esClient.get(
      { index: TASK_MANAGER_INDEX, id: `task:${getAdhocAlertDeletionTaskId(spaceId)}` },
      { ignore: [404] }
    );
    return response.found;
  };

  const findField = async (index: string, spaceId: string, field: string) => {
    await esClient.indices.refresh({ index }, { ignore: [404] });
    const result = await esClient.search({
      index,
      ignore_unavailable: true,
      size: 0,
      query: { term: { space_id: spaceId } },
      aggs: { values: { terms: { field, size: 1000 } } },
    });
    const { buckets } = result.aggregations?.values as { buckets: Array<{ key: string }> };
    return buckets.map(({ key }) => key).sort();
  };

  return {
    seedAlerts: (spaceId, alerts) =>
      measurePerformanceAsync(log, 'alertDeletion.seedAlerts', async () => {
        const response = await esClient.bulk({
          index: ALERT_EVENTS_DATA_STREAM,
          refresh: true,
          operations: alerts.flatMap(({ alertId, status, daysAgo }) => [
            { create: {} },
            {
              '@timestamp': new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
              space_id: spaceId,
              type: 'alert',
              source: 'internal',
              rule: { id: 'scout-alert-deletion-rule', version: 1 },
              group_hash: `group-${alertId}`,
              status: status === 'inactive' ? 'recovered' : 'breached',
              alert: { id: alertId, status },
            },
          ]),
        });
        expect(response.errors).toBe(false);
      }),

    seedActions: (spaceId, alertIds) =>
      measurePerformanceAsync(log, 'alertDeletion.seedActions', async () => {
        const response = await esClient.bulk({
          index: ALERT_ACTIONS_DATA_STREAM,
          refresh: true,
          operations: alertIds.flatMap((alertId) => [
            { create: {} },
            {
              '@timestamp': new Date().toISOString(),
              space_id: spaceId,
              rule_id: 'scout-alert-deletion-rule',
              group_hash: `group-${alertId}`,
              action_type: 'ack',
              alert_id: alertId,
            },
          ]),
        });
        expect(response.errors).toBe(false);
      }),

    findAlertIds: (spaceId) => findField(ALERT_EVENTS_DATA_STREAM, spaceId, 'alert.id'),

    findActionAlertIds: (spaceId) => findField(ALERT_ACTIONS_DATA_STREAM, spaceId, 'alert_id'),

    waitForRun: (spaceId, sinceMs) =>
      measurePerformanceAsync(log, 'alertDeletion.waitForRun', async () => {
        await expect
          .poll(
            async () => {
              const lastRun = await getLastRun(spaceId);
              return (
                lastRun !== null &&
                Date.parse(lastRun.timestamp) >= sinceMs &&
                lastRun.status !== 'in_progress' &&
                !(await isTaskScheduled(spaceId))
              );
            },
            { timeout: ALERT_DELETION_RUN_TIMEOUT_MS, intervals: [POLL_INTERVAL_MS] }
          )
          .toBe(true);

        const lastRun = await getLastRun(spaceId);
        if (lastRun === null) {
          throw new Error(`No alert deletion run reported in space [${spaceId}]`);
        }
        return lastRun;
      }),

    waitForIdle: (spaceId) =>
      measurePerformanceAsync(log, 'alertDeletion.waitForIdle', async () => {
        await expect
          .poll(() => isTaskScheduled(spaceId), {
            timeout: ALERT_DELETION_RUN_TIMEOUT_MS,
            intervals: [POLL_INTERVAL_MS],
          })
          .toBe(false);
      }),

    cleanUp: (spaceId) =>
      measurePerformanceAsync(log, 'alertDeletion.cleanUp', async () => {
        await esClient.deleteByQuery(
          {
            index: [ALERT_EVENTS_DATA_STREAM, ALERT_ACTIONS_DATA_STREAM],
            query: { term: { space_id: spaceId } },
            refresh: true,
            wait_for_completion: true,
            conflicts: 'proceed',
            ignore_unavailable: true,
          },
          { ignore: [404] }
        );
      }),
  };
};
