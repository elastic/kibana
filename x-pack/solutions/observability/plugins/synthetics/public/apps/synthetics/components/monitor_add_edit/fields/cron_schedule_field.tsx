/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiComboBox, EuiFieldText, EuiSelect, EuiSpacer, EuiSwitch, EuiText } from '@elastic/eui';
import moment from 'moment-timezone';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  cronToUtcCron,
  DEFAULT_CRON_TIMEZONE,
  getCronScheduleError,
  getNextCronRuns,
} from '../../../../../../common/lib/cron_schedule';
import { formatInZone } from '../../common/components/cron_schedule_summary';

const CUSTOM_PRESET = 'custom';

/** Common schedules. Each one is valid in every time zone, which a unit test checks. */
export const CRON_PRESETS = [
  {
    cron: '* * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyMinute', {
      defaultMessage: 'Every minute',
    }),
  },
  {
    cron: '*/5 * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyFiveMinutes', {
      defaultMessage: 'Every 5 minutes',
    }),
  },
  {
    cron: '*/10 * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyTenMinutes', {
      defaultMessage: 'Every 10 minutes',
    }),
  },
  {
    cron: '*/15 * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyFifteenMinutes', {
      defaultMessage: 'Every 15 minutes',
    }),
  },
  {
    cron: '*/30 * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyThirtyMinutes', {
      defaultMessage: 'Every 30 minutes',
    }),
  },
  {
    cron: '0 * * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.hourly', {
      defaultMessage: 'Every hour',
    }),
  },
  {
    cron: '0 */2 * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyTwoHours', {
      defaultMessage: 'Every 2 hours',
    }),
  },
  {
    cron: '0 */6 * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everySixHours', {
      defaultMessage: 'Every 6 hours',
    }),
  },
  {
    cron: '0 */12 * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.everyTwelveHours', {
      defaultMessage: 'Every 12 hours',
    }),
  },
  {
    cron: '0 0 * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.midnight', {
      defaultMessage: 'Every day at 00:00',
    }),
  },
  {
    cron: '0 9 * * *',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.daily', {
      defaultMessage: 'Every day at 09:00',
    }),
  },
  {
    cron: '0 9 * * 1-5',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.weekdays', {
      defaultMessage: 'Weekdays at 09:00',
    }),
  },
  {
    cron: '0 9 * * 0,6',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.weekends', {
      defaultMessage: 'Weekends at 09:00',
    }),
  },
  {
    cron: '0 9 * * 1',
    text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.mondays', {
      defaultMessage: 'Every Monday at 09:00',
    }),
  },
];

const DEFAULT_CRON = '*/5 * * * *';
const TIMEZONES = moment.tz.names();

export interface CronScheduleFieldProps {
  /** `undefined` when the monitor runs on an interval. */
  cron?: string;
  /** The time zone the expression is written in, it is edited by `CronTimezoneField`. */
  timezone?: string;
  onChange: (cron: string | undefined) => void;
  isDisabled?: boolean;
}

/** The switch, presets and expression of a cron schedule. */
export const CronScheduleField = ({
  cron,
  timezone,
  onChange,
  isDisabled,
}: CronScheduleFieldProps) => {
  const enabled = typeof cron === 'string';
  const error = enabled
    ? getCronScheduleError({ cron, timezone: timezone || DEFAULT_CRON_TIMEZONE })
    : undefined;
  const preset = CRON_PRESETS.find((item) => item.cron === cron)?.cron ?? CUSTOM_PRESET;

  return (
    <>
      <EuiSwitch
        data-test-subj="syntheticsCronScheduleSwitch"
        label={i18n.translate('xpack.synthetics.monitorConfig.cron.switchLabel', {
          defaultMessage: 'Run on a cron schedule',
        })}
        checked={enabled}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.checked ? DEFAULT_CRON : undefined)}
      />
      {enabled && (
        <>
          <EuiSpacer size="s" />
          <EuiSelect
            data-test-subj="syntheticsCronSchedulePreset"
            fullWidth
            aria-label={i18n.translate('xpack.synthetics.monitorConfig.cron.presetAria', {
              defaultMessage: 'Cron schedule presets',
            })}
            disabled={isDisabled}
            value={preset}
            options={[
              ...CRON_PRESETS.map(({ cron: value, text }) => ({ value, text })),
              {
                value: CUSTOM_PRESET,
                text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.custom', {
                  defaultMessage: 'Custom',
                }),
              },
            ]}
            onChange={(event) => {
              if (event.target.value !== CUSTOM_PRESET) {
                onChange(event.target.value);
              }
            }}
          />
          <EuiSpacer size="s" />
          <EuiFieldText
            data-test-subj="syntheticsCronScheduleExpression"
            fullWidth
            aria-label={i18n.translate('xpack.synthetics.monitorConfig.cron.expressionAria', {
              defaultMessage: 'Cron expression: minute, hour, day of month, month, day of week',
            })}
            disabled={isDisabled}
            isInvalid={Boolean(error)}
            value={cron}
            placeholder="0 9 * * 1-5"
            onChange={(event) => onChange(event.target.value)}
          />
          {error && (
            <>
              <EuiSpacer size="xs" />
              <EuiText size="xs" color="danger" data-test-subj="syntheticsCronScheduleError">
                {error}
              </EuiText>
            </>
          )}
        </>
      )}
    </>
  );
};

export interface CronTimezoneFieldProps {
  cron?: string;
  timezone?: string;
  onChange: (timezone: string) => void;
  isDisabled?: boolean;
  /** Cron schedules are only supported by private locations, the form disables them otherwise. */
  hasManagedLocation?: boolean;
}

/** The time zone of a cron schedule, with a preview of what Heartbeat is going to run. */
export const CronTimezoneField = ({
  cron,
  timezone,
  onChange,
  isDisabled,
  hasManagedLocation,
}: CronTimezoneFieldProps) => {
  const timezoneOptions = useMemo(() => TIMEZONES.map((label) => ({ label })), []);
  const selectedTimezone = timezone || DEFAULT_CRON_TIMEZONE;

  const { utcCron, upcomingRuns } = useMemo(() => {
    const schedule = { cron: cron ?? '', timezone: selectedTimezone };
    if (typeof cron !== 'string' || getCronScheduleError(schedule)) {
      return { utcCron: undefined, upcomingRuns: [] };
    }
    return {
      utcCron: cronToUtcCron(schedule),
      upcomingRuns: getNextCronRuns(schedule, Date.now(), 3),
    };
  }, [cron, selectedTimezone]);

  return (
    <>
      <EuiComboBox
        data-test-subj="syntheticsCronScheduleTimezone"
        fullWidth
        aria-label={i18n.translate('xpack.synthetics.monitorConfig.cron.timezoneAria', {
          defaultMessage: 'Time zone',
        })}
        singleSelection={{ asPlainText: true }}
        isClearable={false}
        isDisabled={isDisabled}
        options={timezoneOptions}
        selectedOptions={[{ label: selectedTimezone }]}
        onChange={([selected]) => selected && onChange(selected.label)}
      />
      {upcomingRuns.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj="syntheticsCronScheduleNextRuns">
            {i18n.translate('xpack.synthetics.monitorConfig.cron.nextRuns', {
              defaultMessage: 'Next planned runs ({utcCron} UTC cron): {runs}',
              values: {
                utcCron,
                runs: upcomingRuns
                  .map((ms) =>
                    selectedTimezone === DEFAULT_CRON_TIMEZONE
                      ? `${formatInZone(ms, DEFAULT_CRON_TIMEZONE, 'short')} UTC`
                      : `${formatInZone(ms, selectedTimezone, 'short')} (${formatInZone(ms, DEFAULT_CRON_TIMEZONE, 'short')} UTC)`
                  )
                  .join(' · '),
              },
            })}
          </EuiText>
        </>
      )}
      <EuiSpacer size="s" />
      <KbnWarningCallout
        size="s"
        data-test-subj="syntheticsCronScheduleNotice"
        title={i18n.translate('xpack.synthetics.monitorConfig.cron.noticeTitle', {
          defaultMessage: 'Private locations only',
        })}
        text={
          hasManagedLocation
            ? i18n.translate('xpack.synthetics.monitorConfig.cron.managedNotice', {
                defaultMessage:
                  'Remove Elastic managed locations to save this monitor. Cron schedules run on private locations, and the Agent host should use the UTC time zone.',
              })
            : i18n.translate('xpack.synthetics.monitorConfig.cron.privateNotice', {
                defaultMessage:
                  'The Agent host of the private location should use the UTC time zone. The monitor runs once per planned time and does not run immediately when saved.',
              })
        }
      />
    </>
  );
};
