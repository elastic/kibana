/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObject } from '@kbn/core-saved-objects-api-server';
import type {
  ConfigKey,
  SyntheticsMonitorSchedule,
  SyntheticsMonitorWithSecretsAttributes,
} from '../../../common/runtime_types';

export type StoredSchedule = SyntheticsMonitorSchedule & {
  /** Internal to the saved object. On creation all locations use the object's created_at. */
  startedAtByLocation?: Record<string, string>;
};

/** Preserve the start of the current schedule for each location that keeps running across an edit. */
export const withCronActivation = <
  T extends Pick<
    SyntheticsMonitorWithSecretsAttributes,
    ConfigKey.SCHEDULE | ConfigKey.LOCATIONS | ConfigKey.ENABLED
  >,
>(
  monitor: T,
  previous: SavedObject<SyntheticsMonitorWithSecretsAttributes>
): T => {
  const { schedule, locations } = monitor;
  if (!schedule?.cron || monitor.enabled === false) {
    return monitor;
  }

  const before = previous.attributes;
  const oldSchedule: StoredSchedule = before.schedule;
  const unchanged =
    before.enabled !== false &&
    oldSchedule.cron === schedule.cron &&
    oldSchedule.timezone === schedule.timezone;
  const existing = new Set(unchanged ? before.locations.map(({ id }) => id) : []);
  const now = new Date().toISOString();
  const startedAtByLocation = Object.fromEntries(
    locations.map(({ id }) => {
      const started = existing.has(id)
        ? (oldSchedule.startedAtByLocation?.[id] ?? previous.created_at)
        : undefined;
      return [id, started ?? now];
    })
  );

  return { ...monitor, schedule: { ...schedule, startedAtByLocation } };
};
