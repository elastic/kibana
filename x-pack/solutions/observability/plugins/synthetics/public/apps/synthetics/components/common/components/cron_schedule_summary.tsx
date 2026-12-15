/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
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

/** The next planned run, shown in the schedule time zone and in UTC. */
export const NextPlannedRun = ({ schedule }: { schedule: CronSchedule }) => {
  if (getCronScheduleError(schedule)) {
    return null;
  }
  const [next] = getNextCronRuns(schedule, Date.now(), 1);
  if (next === undefined) {
    return null;
  }
  return (
    <span data-test-subj="syntheticsNextPlannedRun">
      {formatInZone(next, schedule.timezone, 'medium')}
      {schedule.timezone !== DEFAULT_CRON_TIMEZONE
        ? ` (${formatInZone(next, DEFAULT_CRON_TIMEZONE, 'medium')} UTC)`
        : ' UTC'}
    </span>
  );
};
