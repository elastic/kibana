/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import { EuiComboBox, EuiFieldText, EuiSelect, EuiSpacer, EuiSwitch, EuiText } from '@elastic/eui';
import moment from 'moment-timezone';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  DEFAULT_CRON_TIMEZONE,
  resolveCronSchedule,
} from '../../../../../../common/lib/cron_schedule';
import type { MonitorTypeEnum } from '../../../../../../common/runtime_types';
import { useMinimumCheckInterval } from '../../../hooks/use_monitor_policy';
import { formatRunTime, useCronPreview } from '../../common/components/cron_schedule_summary';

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
  /** `null` or `undefined` when the monitor runs on an interval. */
  cron?: string | null;
  isInvalid?: boolean;
  /**
   * Called with `null` when the switch is turned off. `undefined` would not work: the form falls
   * back to the saved value for `undefined`, which turns a saved cron schedule back on.
   */
  onChange: (cron: string | null) => void;
  isDisabled?: boolean;
  monitorType: MonitorTypeEnum;
}

/** The switch, presets and expression of a cron schedule. */
const CronScheduleInput = (
  { cron, isInvalid, onChange, isDisabled, monitorType }: CronScheduleFieldProps,
  ref: React.ForwardedRef<HTMLInputElement>
) => {
  const enabled = typeof cron === 'string';
  // Keeps "Custom" selected while the expression still matches a preset.
  const [isCustom, setIsCustom] = useState(false);
  const minimumSeconds = useMinimumCheckInterval(monitorType);
  const allowedPresets = CRON_PRESETS.filter((item) => {
    const { value } = resolveCronSchedule({ cron: item.cron, timezone: DEFAULT_CRON_TIMEZONE });
    return value !== undefined && value.shortestGapMinutes * 60 >= minimumSeconds;
  });
  const defaultCron =
    allowedPresets.find((item) => item.cron === DEFAULT_CRON)?.cron ?? allowedPresets[0]?.cron;
  const matchingPreset = allowedPresets.find((item) => item.cron === cron)?.cron;
  const preset = isCustom || !matchingPreset ? CUSTOM_PRESET : matchingPreset;

  return (
    <>
      <EuiSwitch
        data-test-subj="syntheticsCronScheduleSwitch"
        label={i18n.translate('xpack.synthetics.monitorConfig.cron.switchLabel', {
          defaultMessage: 'Run on a cron schedule',
        })}
        checked={enabled}
        disabled={isDisabled}
        onChange={(event) => {
          setIsCustom(false);
          onChange(event.target.checked ? defaultCron : null);
        }}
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
              ...allowedPresets.map(({ cron: value, text }) => ({ value, text })),
              {
                value: CUSTOM_PRESET,
                text: i18n.translate('xpack.synthetics.monitorConfig.cron.preset.custom', {
                  defaultMessage: 'Custom',
                }),
              },
            ]}
            onChange={(event) => {
              const { value } = event.target;
              setIsCustom(value === CUSTOM_PRESET);
              if (value !== CUSTOM_PRESET) {
                onChange(value);
              }
            }}
          />
          <EuiSpacer size="s" />
          <EuiFieldText
            inputRef={ref}
            data-test-subj="syntheticsCronScheduleExpression"
            fullWidth
            aria-label={i18n.translate('xpack.synthetics.monitorConfig.cron.expressionAria', {
              defaultMessage: 'Cron expression: minute, hour, day of month, month, day of week',
            })}
            disabled={isDisabled}
            isInvalid={isInvalid}
            value={cron}
            placeholder="0 9 * * 1-5"
            onChange={(event) => onChange(event.target.value)}
          />
        </>
      )}
    </>
  );
};

export const CronScheduleField = React.forwardRef(CronScheduleInput);

export interface CronTimezoneFieldProps {
  cron?: string | null;
  timezone?: string;
  onChange: (timezone: string) => void;
  isDisabled?: boolean;
  /** Cron schedules are only supported by private locations, the form disables them otherwise. */
  hasManagedLocation?: boolean;
}

/** Shows evenly spaced minutes and hours as a step. For display only, Heartbeat gets the full list. */
const shortenSteps = (utcCron: string): string =>
  utcCron
    .split(' ')
    .map((field, index) => {
      const values = field.split(',');
      const step = [60, 24][index] / values.length;
      return values.length > 2 && values.every((value, i) => Number(value) === i * step)
        ? `*/${step}`
        : field;
    })
    .join(' ');

/** The time zone of a cron schedule, with a preview of what Heartbeat is going to run. */
const CronTimezoneInput = (
  { cron, timezone, onChange, isDisabled, hasManagedLocation }: CronTimezoneFieldProps,
  ref: React.ForwardedRef<EuiComboBox<string>>
) => {
  const timezoneOptions = useMemo(() => TIMEZONES.map((label) => ({ label })), []);
  const selectedTimezone = timezone || DEFAULT_CRON_TIMEZONE;

  const preview = useCronPreview(cron, selectedTimezone, 3);

  return (
    <>
      <EuiComboBox<string>
        ref={ref}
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
      {preview && preview.upcomingRuns.length > 0 && (
        <>
          <EuiSpacer size="s" />
          <EuiText size="xs" color="subdued" data-test-subj="syntheticsCronScheduleNextRuns">
            {i18n.translate('xpack.synthetics.monitorConfig.cron.nextRuns', {
              defaultMessage: 'Next planned runs ({utcCron} UTC cron): {runs}',
              values: {
                utcCron: shortenSteps(preview.utcCron),
                runs: preview.upcomingRuns
                  .map((ms) => formatRunTime(ms, selectedTimezone, 'short'))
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

export const CronTimezoneField = React.forwardRef(CronTimezoneInput);
