/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiDescribedFormGroup, EuiFormRow, EuiSelect } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import {
  ALLOWED_SCHEDULES_IN_MINUTES,
  ALLOWED_SCHEDULES_IN_SECONDS,
  getScheduleOptionSeconds,
} from '../../../../../../common/constants/monitor_defaults';
import {
  MINIMUM_INTERVAL_MONITOR_TYPES,
  MonitorTypeEnum,
  type MinimumCheckIntervals,
  type MinimumIntervalMonitorType,
} from '../../../../../../common/runtime_types';

const LABELS: Record<MinimumIntervalMonitorType, string> = {
  [MonitorTypeEnum.ICMP]: 'ICMP',
  [MonitorTypeEnum.TCP]: 'TCP',
  [MonitorTypeEnum.HTTP]: 'HTTP',
  [MonitorTypeEnum.BROWSER]: i18n.translate('xpack.synthetics.settings.minimumIntervals.browser', {
    defaultMessage: 'Browser',
  }),
};

const INTERVAL_OPTIONS = [
  {
    value: 0,
    text: i18n.translate('xpack.synthetics.settings.minimumIntervals.noMinimum', {
      defaultMessage: 'No minimum',
    }),
  },
  ...[...ALLOWED_SCHEDULES_IN_SECONDS, ...ALLOWED_SCHEDULES_IN_MINUTES].map((schedule) => {
    const seconds = getScheduleOptionSeconds(schedule);
    return {
      value: seconds,
      text:
        seconds < 60
          ? i18n.translate('xpack.synthetics.settings.minimumIntervals.seconds', {
              defaultMessage: '{seconds, plural, one {# second} other {# seconds}}',
              values: { seconds },
            })
          : i18n.translate('xpack.synthetics.settings.minimumIntervals.minutes', {
              defaultMessage: '{minutes, plural, one {# minute} other {# minutes}}',
              values: { minutes: seconds / 60 },
            }),
    };
  }),
];

export const MinimumIntervalsField = ({
  intervals,
  onChange,
  isDisabled,
  isLoading,
}: {
  intervals: MinimumCheckIntervals;
  onChange: (intervals: MinimumCheckIntervals) => void;
  isDisabled: boolean;
  isLoading: boolean;
}) => (
  <EuiDescribedFormGroup
    title={
      <h4>
        <FormattedMessage
          id="xpack.synthetics.settings.minimumIntervals.title"
          defaultMessage="Minimum check intervals"
        />
      </h4>
    }
    description={
      <FormattedMessage
        id="xpack.synthetics.settings.minimumIntervals.description"
        defaultMessage="Limit how often each type of monitor can run, from the UI, the API and project (CLI) pushes. Existing monitors with a shorter interval keep running."
      />
    }
  >
    {MINIMUM_INTERVAL_MONITOR_TYPES.map((monitorType) => (
      <EuiFormRow key={monitorType} label={LABELS[monitorType]}>
        <EuiSelect
          data-test-subj={`syntheticsMinimumInterval-${monitorType}`}
          options={INTERVAL_OPTIONS}
          value={intervals[monitorType] ?? 0}
          disabled={isDisabled}
          isLoading={isLoading}
          onChange={(event) =>
            onChange({ ...intervals, [monitorType]: Number(event.target.value) })
          }
        />
      </EuiFormRow>
    ))}
  </EuiDescribedFormGroup>
);
