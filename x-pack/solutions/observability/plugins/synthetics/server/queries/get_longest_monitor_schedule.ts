/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { SCHEDULE_INTERVAL_FIELD } from '../../common/lib/schedule_to_time';
import {
  legacyMonitorAttributes,
  syntheticsMonitorAttributes,
  syntheticsMonitorSOTypes,
} from '../../common/types/saved_objects';

/**
 * The longest schedule of the monitors, in milliseconds, or 0 without monitors. For a cron monitor
 * `schedule_interval_seconds` holds its longest gap between runs.
 */
export const getLongestMonitorScheduleMs = async (
  soClient: SavedObjectsClientContract,
  namespaces?: string[]
): Promise<number> => {
  const { aggregations } = await soClient.find<
    unknown,
    { longest: { value: number | null }; legacyLongest: { value: number | null } }
  >({
    type: syntheticsMonitorSOTypes,
    perPage: 0,
    ...(namespaces ? { namespaces } : {}),
    aggs: {
      longest: { max: { field: `${syntheticsMonitorAttributes}.${SCHEDULE_INTERVAL_FIELD}` } },
      legacyLongest: { max: { field: `${legacyMonitorAttributes}.${SCHEDULE_INTERVAL_FIELD}` } },
    },
  });
  return Math.max(aggregations?.longest.value ?? 0, aggregations?.legacyLongest.value ?? 0) * 1000;
};
