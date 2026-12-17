/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import {
  DEFAULT_CRON_TIMEZONE,
  getCronScheduleError,
  getNextCronRuns,
} from '../../../../../../common/lib/cron_schedule';
import type { CronSchedule } from '../../../../../../common/lib/cron_schedule';

export const describeCronSchedule = ({ cron, timezone }: CronSchedule): string =>
  i18n.translate('xpack.synthetics.monitorDetails.cronSchedule', {
    defaultMessage: 'Cron {cron} ({timezone})',
    values: { cron, timezone },
  });

export const formatInZone = (ms: number, timeZone: string, timeStyle: 'short' | 'medium') =>
  new Intl.DateTimeFormat(undefined, {
    timeZone,
    dateStyle: 'medium',
    timeStyle,
    hourCycle: 'h23',
  }).format(new Date(ms));

/** A planned run time in the schedule time zone, followed by the same time in UTC. */
export const formatRunTime = (
  ms: number,
  timezone: string,
  timeStyle: 'short' | 'medium'
): string => {
  const utcTime = formatInZone(ms, DEFAULT_CRON_TIMEZONE, timeStyle);
  if (timezone === DEFAULT_CRON_TIMEZONE) {
    return i18n.translate('xpack.synthetics.cronSchedule.runTimeUtc', {
      defaultMessage: '{utcTime} UTC',
      values: { utcTime },
    });
  }
  return i18n.translate('xpack.synthetics.cronSchedule.runTimeWithUtc', {
    defaultMessage: '{localTime} ({utcTime} UTC)',
    values: { localTime: formatInZone(ms, timezone, timeStyle), utcTime },
  });
};

/** The next planned run, shown in the schedule time zone and in UTC. */
export const NextPlannedRun = ({ schedule }: { schedule: CronSchedule }) => {
  const { cron, timezone } = schedule;
  // Validation and the run search both walk the calendar, so they run once per schedule.
  const next = useMemo(
    () =>
      getCronScheduleError({ cron, timezone })
        ? undefined
        : getNextCronRuns({ cron, timezone }, Date.now(), 1)[0],
    [cron, timezone]
  );
  if (next === undefined) {
    return null;
  }
  return (
    <span data-test-subj="syntheticsNextPlannedRun">
      {formatRunTime(next, schedule.timezone, 'medium')}
    </span>
  );
};
