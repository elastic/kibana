/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InvalidEmailReason } from '@kbn/actions-plugin/common';
import type { ActionsPublicPluginSetup } from '@kbn/actions-plugin/public';
import { getEnvironmentLabel } from '@kbn/apm-types';
import { TIMEZONE_OPTIONS } from '@kbn/core-ui-settings-common';
import { i18n } from '@kbn/i18n';
import {
  MAX_RECIPIENT_LENGTH,
  MAX_SCHEDULED_REPORT_NAME_LENGTH,
  REPORT_TYPES,
  type ReportFrequency,
  type ReportType,
  type ReportWeekday,
  type ScheduledReportSchedule,
} from '../../../../common/types/scheduled_reports';

export const REPORT_TYPE_LABELS: Readonly<Record<ReportType, string>> = {
  scorecard: i18n.translate('xpack.digitalExperience.reports.scheduled.scorecardType', {
    defaultMessage: 'Scorecard',
  }),
};

export const DEFAULT_LOOKBACK_BY_FREQUENCY: Readonly<Record<ReportFrequency, number>> = {
  DAILY: 1,
  WEEKLY: 7,
  MONTHLY: 30,
};

export const FREQUENCY_LABELS: Record<ReportFrequency, string> = {
  DAILY: i18n.translate('xpack.digitalExperience.reports.scheduled.daily', {
    defaultMessage: 'Daily',
  }),
  WEEKLY: i18n.translate('xpack.digitalExperience.reports.scheduled.weekly', {
    defaultMessage: 'Weekly',
  }),
  MONTHLY: i18n.translate('xpack.digitalExperience.reports.scheduled.monthly', {
    defaultMessage: 'Monthly',
  }),
};

export const WEEKDAY_SHORT_LABELS: Record<ReportWeekday, string> = {
  MO: i18n.translate('xpack.digitalExperience.reports.scheduled.monday', {
    defaultMessage: 'Mon',
  }),
  TU: i18n.translate('xpack.digitalExperience.reports.scheduled.tuesday', {
    defaultMessage: 'Tue',
  }),
  WE: i18n.translate('xpack.digitalExperience.reports.scheduled.wednesday', {
    defaultMessage: 'Wed',
  }),
  TH: i18n.translate('xpack.digitalExperience.reports.scheduled.thursday', {
    defaultMessage: 'Thu',
  }),
  FR: i18n.translate('xpack.digitalExperience.reports.scheduled.friday', {
    defaultMessage: 'Fri',
  }),
  SA: i18n.translate('xpack.digitalExperience.reports.scheduled.saturday', {
    defaultMessage: 'Sat',
  }),
  SU: i18n.translate('xpack.digitalExperience.reports.scheduled.sunday', {
    defaultMessage: 'Sun',
  }),
};

export const WEEKDAY_LONG_LABELS: Record<ReportWeekday, string> = {
  MO: i18n.translate('xpack.digitalExperience.reports.scheduleForm.monday', {
    defaultMessage: 'Monday',
  }),
  TU: i18n.translate('xpack.digitalExperience.reports.scheduleForm.tuesday', {
    defaultMessage: 'Tuesday',
  }),
  WE: i18n.translate('xpack.digitalExperience.reports.scheduleForm.wednesday', {
    defaultMessage: 'Wednesday',
  }),
  TH: i18n.translate('xpack.digitalExperience.reports.scheduleForm.thursday', {
    defaultMessage: 'Thursday',
  }),
  FR: i18n.translate('xpack.digitalExperience.reports.scheduleForm.friday', {
    defaultMessage: 'Friday',
  }),
  SA: i18n.translate('xpack.digitalExperience.reports.scheduleForm.saturday', {
    defaultMessage: 'Saturday',
  }),
  SU: i18n.translate('xpack.digitalExperience.reports.scheduleForm.sunday', {
    defaultMessage: 'Sunday',
  }),
};

const pad = (value: number): string => String(value).padStart(2, '0');

/** Human-readable summary of a scheduled report's cadence, time, and time zone. */
export const describeSchedule = ({
  frequency,
  weekday,
  monthday,
  hour,
  minute,
  timeZone,
}: ScheduledReportSchedule): string => {
  const time = `${pad(hour)}:${pad(minute)}`;
  if (frequency === 'WEEKLY') {
    const day = WEEKDAY_SHORT_LABELS[weekday ?? 'MO'];
    return i18n.translate('xpack.digitalExperience.reports.scheduled.weeklySummary', {
      defaultMessage: 'Weekly on {day} at {time} {timeZone}',
      values: { day, time, timeZone },
    });
  }
  if (frequency === 'MONTHLY') {
    return i18n.translate('xpack.digitalExperience.reports.scheduled.monthlySummary', {
      defaultMessage: 'Monthly on day {day} at {time} {timeZone}',
      values: { day: monthday ?? 1, time, timeZone },
    });
  }
  return i18n.translate('xpack.digitalExperience.reports.scheduled.dailySummary', {
    defaultMessage: 'Daily at {time} {timeZone}',
    values: { time, timeZone },
  });
};

/** Default name suggested when scheduling a report. */
export const getDefaultScheduleName = (
  serviceName: string,
  environment?: string,
  frequency: ReportFrequency = 'WEEKLY',
  reportType: ReportType = REPORT_TYPES[0]
): string => {
  const scope = environment ? `${serviceName} (${getEnvironmentLabel(environment)})` : serviceName;
  const reportLabel = REPORT_TYPE_LABELS[reportType];
  if (frequency === 'DAILY') {
    return i18n
      .translate('xpack.digitalExperience.reports.scheduleForm.defaultDailyName', {
        defaultMessage: 'Daily {reportType}: {scope}',
        values: { reportType: reportLabel, scope },
      })
      .slice(0, MAX_SCHEDULED_REPORT_NAME_LENGTH);
  }
  if (frequency === 'MONTHLY') {
    return i18n
      .translate('xpack.digitalExperience.reports.scheduleForm.defaultMonthlyName', {
        defaultMessage: 'Monthly {reportType}: {scope}',
        values: { reportType: reportLabel, scope },
      })
      .slice(0, MAX_SCHEDULED_REPORT_NAME_LENGTH);
  }
  return i18n
    .translate('xpack.digitalExperience.reports.scheduleForm.defaultName', {
      defaultMessage: 'Weekly {reportType}: {scope}',
      values: { reportType: reportLabel, scope },
    })
    .slice(0, MAX_SCHEDULED_REPORT_NAME_LENGTH);
};

// `moment.tz.guess()` still returns `Europe/Kiev` on some browsers, which Workflows rejects in favor of `Europe/Kyiv`.
const WORKFLOW_TIME_ZONE_ALIASES: Readonly<Record<string, string>> = {
  'Europe/Kiev': 'Europe/Kyiv',
};

/** Available IANA time zone identifiers supported by Kibana and Elasticsearch. */
export const getTimeZoneOptions = (): readonly string[] => TIMEZONE_OPTIONS;

/** Normalizes a default time zone (e.g. from `dateFormat:tz`) to a Workflows-supported IANA zone. */
export const resolveDefaultTimeZone = (timeZone: string): string => {
  const normalized = WORKFLOW_TIME_ZONE_ALIASES[timeZone] ?? timeZone;
  return TIMEZONE_OPTIONS.includes(normalized) ? normalized : 'UTC';
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Client-side format check matching the scheduled-report route's email validation. */
export const isValidEmail = (value: string): boolean => {
  const trimmed = value.trim();
  return trimmed.length <= MAX_RECIPIENT_LENGTH && EMAIL_PATTERN.test(trimmed);
};

export interface ValidatedRecipientBatch {
  valid: string[];
  invalid: string[];
  notAllowed: string[];
}

/** Validates recipient format first, then applies the Actions domain allowlist when available. */
export const validateRecipientEmails = (
  candidates: readonly string[],
  validateEmailAddresses?: ActionsPublicPluginSetup['validateEmailAddresses']
): ValidatedRecipientBatch => {
  const valid: string[] = [];
  const invalid: string[] = [];
  const notAllowed: string[] = [];

  const wellFormed: string[] = [];
  for (const candidate of candidates) {
    if (isValidEmail(candidate)) {
      wellFormed.push(candidate);
    } else {
      invalid.push(candidate);
    }
  }

  if (!validateEmailAddresses) {
    return { valid: wellFormed, invalid, notAllowed };
  }

  for (const result of validateEmailAddresses(wellFormed)) {
    if (result.valid) {
      valid.push(result.address);
    } else if (result.reason === InvalidEmailReason.notAllowed) {
      notAllowed.push(result.address);
    } else {
      invalid.push(result.address);
    }
  }

  return { valid, invalid, notAllowed };
};
