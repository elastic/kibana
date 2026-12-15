/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { i18n } from '@kbn/i18n';
import {
  getNextWallClockRuns,
  getWallClockScheduleError,
} from '../../../../../../common/lib/wall_clock_schedule';
import type { WallClockSchedule } from '../../../../../../common/lib/wall_clock_schedule';

export const describeWallClockSchedule = (schedule: WallClockSchedule): string =>
  schedule.type === 'daily'
    ? i18n.translate('xpack.synthetics.monitorDetails.wallClock.daily', {
        defaultMessage: 'Daily at {time} ({timezone})',
        values: { time: schedule.time, timezone: schedule.timezone },
      })
    : i18n.translate('xpack.synthetics.monitorDetails.wallClock.everyMinutes', {
        defaultMessage:
          'Every {minutes, plural, one {minute} other {# minutes}} on the clock (UTC aligned)',
        values: { minutes: schedule.every_minutes ?? 1 },
      });

const formatInZone = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
    hourCycle: 'h23',
  }).format(new Date(ms));

/** The next planned run, shown in the schedule time zone and in UTC. */
export const NextPlannedRun = ({ schedule }: { schedule: WallClockSchedule }) => {
  if (getWallClockScheduleError(schedule)) {
    return null;
  }
  const [next] = getNextWallClockRuns(schedule, Date.now(), 1);
  return (
    <span data-test-subj="syntheticsNextPlannedRun">
      {formatInZone(next, schedule.timezone)}
      {schedule.timezone !== 'UTC' ? ` (${formatInZone(next, 'UTC')} UTC)` : ' UTC'}
    </span>
  );
};
