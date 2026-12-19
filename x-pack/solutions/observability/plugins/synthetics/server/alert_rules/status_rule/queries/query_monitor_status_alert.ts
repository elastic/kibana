/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { chunk, intersection, sortedIndex } from 'lodash';
import moment from 'moment-timezone';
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
import { DEFAULT_CRON_TIMEZONE, getNextCronRuns } from '../../../../common/lib/cron_schedule';
import type { ActivationExclusion } from './get_search_ping_params';
import { getSearchPingsParams } from './get_search_ping_params';
import type { ConfigStats } from './helpers';
import { calculateIsValidPing, getConfigStats, getPendingConfigs, gracePeriodMs } from './helpers';

const DEFAULT_MAX_ES_BUCKET_SIZE = 10000;
const MAX_INTERVAL_MS = Math.max(...ALLOWED_SCHEDULES_IN_MINUTES.map(Number)) * 60 * 1000;

interface Range {
  from: string;
  to: string;
}

// When the clocks go back, a cron monitor in that time zone can go an hour longer than usual between runs.
const DST_SLACK_MS = 60 * 60 * 1000;

const getLookbackPeriod = (
  { scheduleInMs, cron, type }: MonitorData,
  numberOfChecks: number
): number => {
  if (!cron || cron.timezone === DEFAULT_CRON_TIMEZONE) {
    return scheduleInMs;
  }

  const period = scheduleInMs + DST_SLACK_MS;
  const cutoff = Date.now() - gracePeriodMs(type);
  const from = cutoff - period * numberOfChecks;
  const transitions = moment.tz.zone(cron.timezone)?.untils;
  if (!transitions || sortedIndex(transitions, from) === sortedIndex(transitions, cutoff)) {
    return period;
  }

  // A skipped wall time can still affect the oldest check after the first post-DST ping.
  const runs = getNextCronRuns(cron, from, numberOfChecks);
  const missing = numberOfChecks - runs.filter((run) => run <= cutoff).length;
  // The executor multiplies this period by the check count. Add one gap per missing run in total.
  return period + Math.ceil((missing * scheduleInMs) / numberOfChecks);
};

/**
 * Splits the monitors into the ranges their pings are searched in. Monitors that run at most every
 * `MAX_INTERVAL_MS` share the range of the longest of them. A cron monitor can go days between runs,
 * so each longer period gets a range of its own instead of widening the search for every monitor.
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
  let sharedPeriod = 0;
  const idsByPeriod = Map.groupBy(monitorQueryIds, (id) => {
    const period = getLookbackPeriod(monitorsData[id], numberOfChecks);
    if (period > MAX_INTERVAL_MS) {
      return period;
    }
    sharedPeriod = Math.max(sharedPeriod, period);
    return undefined;
  });
  return [...idsByPeriod].map(([period, ids]) => ({
    range: getRange(period ?? sharedPeriod),
    monitorQueryIds: ids,
  }));
};

// Each exclusion costs three clauses. Bound these independently of the aggregation bucket limit.
const MAX_ACTIVATION_FILTERS = 200;

interface SearchPage {
  range: Range;
  idsToQuery: string[];
  locationIds: string[];
  exclusions: ActivationExclusion[];
}

const getSearchPages = (
  { range, monitorQueryIds }: { range: Range; monitorQueryIds: string[] },
  monitorsData: Record<string, MonitorData>,
  locationIds: string[],
  idSize: number
): SearchPage[] => {
  const pages: SearchPage[] = [];
  const from = Date.parse(range.from);
  const requestedLocations = new Set(locationIds);
  let page: SearchPage = { range, idsToQuery: [], locationIds, exclusions: [] };

  for (const id of monitorQueryIds) {
    const { startedAtByLocation } = monitorsData[id];
    const starts = Object.entries(startedAtByLocation ?? {}).filter(
      ([location, start]) => requestedLocations.has(location) && Date.parse(start) > from
    );
    const exclusions = Array.from(
      Map.groupBy(starts, ([, start]) => start),
      ([start, entries]) => ({ id, start, locations: entries.map(([location]) => location) })
    );

    if (exclusions.length > MAX_ACTIVATION_FILTERS) {
      // A single monitor can also have many locations added at different times.
      for (const subset of chunk(
        intersection(monitorsData[id].locations, locationIds),
        MAX_ACTIVATION_FILTERS
      )) {
        const selected = new Set(subset);
        pages.push({
          range,
          idsToQuery: [id],
          locationIds: subset,
          exclusions: exclusions.filter(({ locations }) =>
            locations.some((location) => selected.has(location))
          ),
        });
      }
      continue;
    }
    if (
      page.idsToQuery.length === idSize ||
      page.exclusions.length + exclusions.length > MAX_ACTIVATION_FILTERS
    ) {
      pages.push(page);
      page = { range, idsToQuery: [], locationIds, exclusions: [] };
    }
    page.idsToQuery.push(id);
    page.exclusions.push(...exclusions);
  }

  if (page.idsToQuery.length) {
    pages.push(page);
  }
  return pages;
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
  }).flatMap((group) => getSearchPages(group, monitorsData, monitorLocationIds, idSize));

  await pMap(
    pages,
    async ({ range, idsToQuery, locationIds, exclusions }) => {
      const params = getSearchPingsParams({
        idSize,
        idsToQuery,
        monitorLocationIds: locationIds,
        exclusions,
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
        const monQueriedLocations = intersection(monLocations, locationIds);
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

            const { scheduleInMs, cron, type, startedAtByLocation } = monitorsData[monitorQueryId];
            const isValidPing = calculateIsValidPing({
              scheduleInMs,
              cron,
              type,
              startedAt: startedAtByLocation?.[monLocationId],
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
