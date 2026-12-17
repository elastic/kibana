/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { times } from 'lodash';
import { intersection } from 'lodash';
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
import { DEFAULT_CRON_TIMEZONE } from '../../../../common/lib/cron_schedule';
import { getSearchPingsParams } from './get_search_ping_params';
import type { ConfigStats } from './helpers';
import { calculateIsValidPing, getConfigStats, getPendingConfigs } from './helpers';

const DEFAULT_MAX_ES_BUCKET_SIZE = 10000;
const MAX_INTERVAL_MS = Math.max(...ALLOWED_SCHEDULES_IN_MINUTES.map(Number)) * 60 * 1000;

interface Range {
  from: string;
  to: string;
}

// When the clocks go back, a cron monitor in that time zone can go an hour longer than usual between runs.
const DST_SLACK_MS = 60 * 60 * 1000;

const getLookbackPeriod = ({ scheduleInMs, cron }: MonitorData): number =>
  cron && cron.timezone !== DEFAULT_CRON_TIMEZONE ? scheduleInMs + DST_SLACK_MS : scheduleInMs;

/**
 * Splits the monitors into the ranges their pings are searched in. Monitors that run at most every
 * `MAX_INTERVAL_MS` share the range of the longest of them. A cron monitor can go days between runs,
 * so each longer period gets a range of its own instead of widening the search for every monitor.
 * When the range does not depend on the period (a time window), every monitor shares one range.
 */
export const getRangeGroups = ({
  monitorQueryIds,
  monitorsData,
  getRange,
  isRangeByPeriod,
}: {
  monitorQueryIds: string[];
  monitorsData: Record<string, MonitorData>;
  getRange: (periodMs: number) => Range;
  isRangeByPeriod: boolean;
}): Array<{ range: Range; monitorQueryIds: string[] }> => {
  if (monitorQueryIds.length === 0) {
    return [];
  }
  const periods = monitorQueryIds.map((id) => getLookbackPeriod(monitorsData[id]));
  if (!isRangeByPeriod) {
    return [{ range: getRange(Math.max(...periods)), monitorQueryIds }];
  }
  const sharedPeriod = Math.max(0, ...periods.filter((period) => period <= MAX_INTERVAL_MS));
  const idsByPeriod = new Map<number, string[]>();
  monitorQueryIds.forEach((id, index) => {
    const period = periods[index] > MAX_INTERVAL_MS ? periods[index] : sharedPeriod;
    idsByPeriod.set(period, [...(idsByPeriod.get(period) ?? []), id]);
  });
  return [...idsByPeriod].map(([period, ids]) => ({
    range: getRange(period),
    monitorQueryIds: ids,
  }));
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
  const idSize = Math.trunc(DEFAULT_MAX_ES_BUCKET_SIZE / monitorLocationIds.length || 1);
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
    monitorQueryIds,
    monitorsData,
    getRange,
    isRangeByPeriod,
  }).flatMap(({ range, monitorQueryIds: groupIds }) =>
    times(Math.ceil(groupIds.length / idSize), (i) => ({
      range,
      idsToQuery: groupIds.slice(i * idSize, i * idSize + idSize),
    }))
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

            const isValidPing = calculateIsValidPing({
              scheduleInMs: monitorsData[monitorQueryId].scheduleInMs,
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
