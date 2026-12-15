/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import {
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSelect,
  EuiSpacer,
  EuiSwitch,
  EuiText,
} from '@elastic/eui';
import moment from 'moment-timezone';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  getNextWallClockRuns,
  getWallClockScheduleError,
  WALL_CLOCK_EVERY_MINUTES_OPTIONS,
  wallClockToUtcCron,
} from '../../../../../../common/lib/wall_clock_schedule';
import type {
  WallClockSchedule,
  WallClockScheduleType,
} from '../../../../../../common/lib/wall_clock_schedule';

const DEFAULT_WALL_CLOCK: WallClockSchedule = {
  type: 'every_minutes',
  every_minutes: 1,
  timezone: 'UTC',
};

const TIMEZONES = moment.tz.names();

const formatInZone = (ms: number, timeZone: string) =>
  new Intl.DateTimeFormat(undefined, {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
    hourCycle: 'h23',
  }).format(new Date(ms));

export interface WallClockScheduleFieldProps {
  value?: WallClockSchedule;
  onChange: (value: WallClockSchedule | undefined) => void;
  isDisabled?: boolean;
  /** The schedule is only supported by private locations, the form disables it otherwise. */
  hasManagedLocation?: boolean;
}

export const WallClockScheduleField = ({
  value,
  onChange,
  isDisabled,
  hasManagedLocation,
}: WallClockScheduleFieldProps) => {
  const timezoneOptions = useMemo(() => TIMEZONES.map((label) => ({ label })), []);
  const enabled = Boolean(value);
  const error = value ? getWallClockScheduleError(value) : undefined;

  const update = (patch: Partial<WallClockSchedule>) =>
    onChange({ ...(value ?? DEFAULT_WALL_CLOCK), ...patch });

  const upcomingRuns = useMemo(
    () => (value && !error ? getNextWallClockRuns(value, Date.now(), 3) : []),
    [value, error]
  );

  return (
    <>
      <EuiSwitch
        data-test-subj="syntheticsWallClockScheduleSwitch"
        label={i18n.translate('xpack.synthetics.monitorConfig.wallClock.switchLabel', {
          defaultMessage: 'Run on a wall-clock schedule',
        })}
        checked={enabled}
        disabled={isDisabled}
        onChange={(event) => onChange(event.target.checked ? DEFAULT_WALL_CLOCK : undefined)}
      />
      {enabled && value && (
        <>
          <EuiSpacer size="s" />
          <EuiFlexGroup gutterSize="s" wrap>
            <EuiFlexItem grow={false}>
              <EuiSelect
                data-test-subj="syntheticsWallClockScheduleType"
                aria-label={i18n.translate('xpack.synthetics.monitorConfig.wallClock.typeAria', {
                  defaultMessage: 'Wall-clock schedule type',
                })}
                disabled={isDisabled}
                value={value.type}
                options={[
                  {
                    value: 'every_minutes',
                    text: i18n.translate('xpack.synthetics.monitorConfig.wallClock.everyOption', {
                      defaultMessage: 'Every N minutes, on the clock',
                    }),
                  },
                  {
                    value: 'daily',
                    text: i18n.translate('xpack.synthetics.monitorConfig.wallClock.dailyOption', {
                      defaultMessage: 'Daily at a time',
                    }),
                  },
                ]}
                onChange={(event) => {
                  const type = event.target.value as WallClockScheduleType;
                  onChange(
                    type === 'daily'
                      ? { type, time: value.time ?? '09:00', timezone: value.timezone }
                      : { type, every_minutes: value.every_minutes ?? 1, timezone: value.timezone }
                  );
                }}
              />
            </EuiFlexItem>
            {value.type === 'every_minutes' ? (
              <EuiFlexItem grow={false}>
                <EuiSelect
                  data-test-subj="syntheticsWallClockScheduleEveryMinutes"
                  aria-label={i18n.translate(
                    'xpack.synthetics.monitorConfig.wallClock.everyMinutesAria',
                    { defaultMessage: 'Minutes between runs' }
                  )}
                  disabled={isDisabled}
                  value={value.every_minutes}
                  options={WALL_CLOCK_EVERY_MINUTES_OPTIONS.map((minutes) => ({
                    value: minutes,
                    text: i18n.translate('xpack.synthetics.monitorConfig.wallClock.minutesOption', {
                      defaultMessage: '{minutes, plural, one {# minute} other {# minutes}}',
                      values: { minutes },
                    }),
                  }))}
                  onChange={(event) => update({ every_minutes: Number(event.target.value) })}
                />
              </EuiFlexItem>
            ) : (
              <>
                <EuiFlexItem grow={false}>
                  <EuiFieldText
                    data-test-subj="syntheticsWallClockScheduleTime"
                    aria-label={i18n.translate(
                      'xpack.synthetics.monitorConfig.wallClock.timeAria',
                      {
                        defaultMessage: 'Time of day, HH:mm',
                      }
                    )}
                    placeholder="09:00"
                    disabled={isDisabled}
                    value={value.time ?? ''}
                    isInvalid={Boolean(error)}
                    onChange={(event) => update({ time: event.target.value })}
                  />
                </EuiFlexItem>
              </>
            )}
          </EuiFlexGroup>
          {value.type === 'daily' && (
            <>
              <EuiSpacer size="s" />
              <EuiComboBox
                data-test-subj="syntheticsWallClockScheduleTimezone"
                fullWidth
                aria-label={i18n.translate(
                  'xpack.synthetics.monitorConfig.wallClock.timezoneAria',
                  { defaultMessage: 'Time zone' }
                )}
                singleSelection={{ asPlainText: true }}
                isClearable={false}
                isDisabled={isDisabled}
                options={timezoneOptions}
                selectedOptions={[{ label: value.timezone }]}
                onChange={([selected]) => selected && update({ timezone: selected.label })}
              />
            </>
          )}
          {error && (
            <>
              <EuiSpacer size="xs" />
              <EuiText size="xs" color="danger" data-test-subj="syntheticsWallClockScheduleError">
                {error}
              </EuiText>
            </>
          )}
          {upcomingRuns.length > 0 && (
            <>
              <EuiSpacer size="s" />
              <EuiText
                size="xs"
                color="subdued"
                data-test-subj="syntheticsWallClockScheduleNextRuns"
              >
                {i18n.translate('xpack.synthetics.monitorConfig.wallClock.nextRuns', {
                  defaultMessage: 'Next planned runs ({cron} UTC cron): {runs}',
                  values: {
                    cron: wallClockToUtcCron(value),
                    runs: upcomingRuns
                      .map((ms) =>
                        value.timezone === 'UTC'
                          ? `${formatInZone(ms, 'UTC')} UTC`
                          : `${formatInZone(ms, value.timezone)} (${formatInZone(ms, 'UTC')} UTC)`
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
            data-test-subj="syntheticsWallClockScheduleNotice"
            title={i18n.translate('xpack.synthetics.monitorConfig.wallClock.noticeTitle', {
              defaultMessage: 'Private locations only',
            })}
            text={
              hasManagedLocation
                ? i18n.translate('xpack.synthetics.monitorConfig.wallClock.managedNotice', {
                    defaultMessage:
                      'Remove Elastic managed locations to save this monitor. Wall-clock schedules run on private locations, and the Agent host should use the UTC time zone.',
                  })
                : i18n.translate('xpack.synthetics.monitorConfig.wallClock.privateNotice', {
                    defaultMessage:
                      'The Agent host of the private location should use the UTC time zone. The monitor runs once per planned time and does not run immediately when saved.',
                  })
            }
          />
        </>
      )}
    </>
  );
};
