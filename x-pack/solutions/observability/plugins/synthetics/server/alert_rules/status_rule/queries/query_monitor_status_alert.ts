/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { chunk, groupBy, intersection } from 'lodash';
import type { SavedObjectsFindResult } from '@kbn/core/server';
import type { Logger } from '@kbn/core/server';
import type { MonitorData } from '../../../saved_objects/synthetics_monitor/process_monitors';
import type {
  AlertStatusConfigs,
  AlertStatusMetaData,
  AlertPendingStatusConfigs,
} from '../../../../common/runtime_types/alert_rules/common';
import type {
  EncryptedSyntheticsMonitorAttributes,
  OverviewPing,
} from '../../../../common/runtime_types';
import type { SyntheticsEsClient } from '../../../lib';
import { ALLOWED_SCHEDULES_IN_MINUTES } from '../../../../common/constants/monitor_defaults';
import { getSearchPingsParams } from './get_search_ping_params';
import type { ConfigStats } from './helpers';
import { calculateIsValidPing, getConfigStats, getPendingConfigs } from './helpers';

const DEFAULT_MAX_ES_BUCKET_SIZE = 10000;
const MAX_INTERVAL_MS = Math.max(...ALLOWED_SCHEDULES_IN_MINUTES.map(Number)) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Range {
  from: string;
  to: string;
}

/**
 * Splits the monitors into the ranges their pings are searched in. Interval monitors share one range.
 * A cron monitor can go days between runs, so cron monitors are grouped by the days in their longest
 * gap instead of widening the search for every monitor, which is at most 8 groups.
 * When the range does not depend on the period (a time window), every monitor shares one range.
 */
export const getRangeGroups = ({
  numberOfChecks = 1,
  monitorQueryIds,
  monitorsData,
  getRange,
  isRangeByPeriod,
}: {
  numberOfChecks?: number;
  monitorQueryIds: string[];
  monitorsData: Record<string, MonitorData>;
  getRange: (periodMs: number) => Range;
  isRangeByPeriod: boolean;
}): Array<{ range: Range; monitorQueryIds: string[] }> => {
  if (monitorQueryIds.length === 0) {
    return [];
  }
  if (!isRangeByPeriod) {
    return [{ range: getRange(0), monitorQueryIds }];
  }
  const groups = groupBy(monitorQueryIds, (id) => {
    const { cron, scheduleInMs } = monitorsData[id];
    if (!cron) {
      return 'interval';
    }
    return `cron-${scheduleInMs > MAX_INTERVAL_MS ? Math.ceil(scheduleInMs / DAY_MS) : 0}`;
  });
  return Object.entries(groups).map(([group, ids]) => {
    const period = Math.max(...ids.map((id) => monitorsData[id].scheduleInMs));
    // `getRange` covers `numberOfChecks` periods. A cron monitor needs one more for the grace period
    // after a planned run, and for a run that a clock change skips or delays.
    const checks = group === 'interval' ? numberOfChecks : numberOfChecks + 1;
    return { range: getRange((period * checks) / numberOfChecks), monitorQueryIds: ids };
  });
};

export interface AlertStatusResponse {
  upConfigs: AlertStatusConfigs;
  downConfigs: AlertStatusConfigs;
  pendingConfigs: AlertPendingStatusConfigs;
  enabledMonitorQueryIds: string[];
  configStats: Record<string, ConfigStats>;
}

export async function queryMonitorStatusAlert({
  esClient,
  monitorLocationIds,
  getRange,
  isRangeByPeriod,
  monitorQueryIds,
  numberOfChecks,
  includeRetests = true,
  monitorsData,
  monitors,
  logger,
}: {
  esClient: SyntheticsEsClient;
  monitorLocationIds: string[];
  /** The range to search the pings of monitors that run every `periodMs`. */
  getRange: (periodMs: number) => Range;
  /** False when `getRange` ignores the period, as it does for a time window. */
  isRangeByPeriod: boolean;
  monitorQueryIds: string[];
  numberOfChecks: number;
  includeRetests?: boolean;
  monitorsData: Record<string, MonitorData>;
  monitors: Array<SavedObjectsFindResult<EncryptedSyntheticsMonitorAttributes>>;
  logger: Logger;
}): Promise<AlertStatusResponse> {
  const idSize = Math.max(
    1,
    Math.floor(DEFAULT_MAX_ES_BUCKET_SIZE / Math.max(1, monitorLocationIds.length))
  );
  const upConfigs: AlertStatusConfigs = {};
  const downConfigs: AlertStatusConfigs = {};

  for (let i = monitorQueryIds.length - 1; i >= 0; i--) {
    const monitorQueryId = monitorQueryIds[i];
    if (monitorsData[monitorQueryId] === undefined) {
      logger.error(
        `Monitor ${monitorQueryId} not found in monitorsData, removing from query. This should never happen.`
      );
      monitorQueryIds.splice(i, 1);
    }
  }

  const pages = getRangeGroups({
    numberOfChecks,
    monitorQueryIds,
    monitorsData,
    getRange,
    isRangeByPeriod,
  }).flatMap(({ range, monitorQueryIds: ids }) =>
    chunk(ids, idSize).map((idsToQuery) => ({ range, idsToQuery }))
  );

  await pMap(
    pages,
    async ({ range, idsToQuery }) => {
      const params = getSearchPingsParams({
        idSize,
        idsToQuery,
        monitorLocationIds,
        range,
        numberOfChecks,
        includeRetests,
      });

      const { body: result } = await esClient.search<OverviewPing, typeof params>(
        params,
        'Monitors status rule query'
      );

      result.aggregations?.id.buckets.forEach(({ location, key: queryId }) => {
        const locationSummaries = location.buckets.map(
          ({ key: locationId, totalChecks, downChecks }) => {
            return { locationId, totalChecks, downChecks };
          }
        );

        // discard any locations that are not in the monitorLocationsMap for the given monitor as well as those which are
        // in monitorLocationsMap but not in listOfLocations
        const monLocations = monitorsData[queryId].locations;
        const monQueriedLocations = intersection(monLocations, monitorLocationIds);
        monQueriedLocations?.forEach((monLocationId) => {
          const locationSummary = locationSummaries.find(
            (summary) => summary.locationId === monLocationId
          );

          if (locationSummary) {
            const { totalChecks, downChecks } = locationSummary;
            const latestPing = totalChecks.hits.hits[0]._source;
            const downCount = downChecks.doc_count;
            const isLatestPingUp = (latestPing.summary?.up ?? 0) > 0;
            const configId = latestPing.config_id;
            const monitorQueryId = latestPing.monitor.id;

            const { scheduleInMs, cron, type } = monitorsData[monitorQueryId];
            const isValidPing = calculateIsValidPing({
              scheduleInMs,
              cron,
              type,
              previousRunEndTimeISO: latestPing['@timestamp'],
              previousRunDurationUs: latestPing.monitor.duration?.us,
            });

            const meta: AlertStatusMetaData = {
              latestPing,
              configId,
              monitorQueryId,
              locationId: monLocationId,
              timestamp: latestPing['@timestamp'],
              checks: {
                downWithinXChecks: totalChecks.hits.hits.reduce(
                  (acc, curr) => acc + ((curr._source.summary.down ?? 0) > 0 ? 1 : 0),
                  0
                ),
                down: downCount,
              },
              status: 'up',
            };

            if (isValidPing && downCount > 0) {
              downConfigs[`${configId}-${monLocationId}`] = {
                ...meta,
                status: 'down',
              };
            }
            if (isValidPing && isLatestPingUp) {
              upConfigs[`${configId}-${monLocationId}`] = {
                ...meta,
                status: 'up',
              };
            }
          }
        });
      });
    },
    { concurrency: 5 }
  );

  const pendingConfigs = getPendingConfigs({
    monitorQueryIds,
    monitorLocationIds,
    upConfigs,
    downConfigs,
    monitorsData,
    monitors,
    logger,
  });

  const configStats = getConfigStats({ downConfigs, upConfigs, pendingConfigs, monitorQueryIds });

  return {
    upConfigs,
    downConfigs,
    pendingConfigs,
    enabledMonitorQueryIds: monitorQueryIds,
    configStats,
  };
}
