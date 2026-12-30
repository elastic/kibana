/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect } from 'react';
import { EuiSelect } from '@elastic/eui';
import type { EuiSelectProps } from '@elastic/eui';
import type { MonitorTypeEnum } from '../../../../../../common/runtime_types';
import { getScheduleOptionSeconds } from '../../../../../../common/constants/monitor_defaults';
import { useMinimumCheckInterval } from '../../../hooks/use_monitor_policy';

export interface ScheduleSelectProps extends Omit<EuiSelectProps, 'options' | 'onChange'> {
  options: Array<{ value: string; text: string }>;
  monitorType: MonitorTypeEnum;
  /** The frequency of the saved monitor, which stays selectable even below the minimum. */
  savedValue?: string;
  value: string;
  onChange: (value: string) => void;
}

/** Frequency dropdown without the intervals that the monitor policy does not allow. */
export const ScheduleSelect = React.forwardRef<HTMLSelectElement, ScheduleSelectProps>(
  (
    {
      options,
      monitorType,
      savedValue,
      value,
      onChange,
      // The form passes these to every controlled field.
      defaultValue,
      checked,
      ...props
    }: ScheduleSelectProps & { checked?: boolean },
    ref
  ) => {
    const minimumSeconds = useMinimumCheckInterval(monitorType);
    const isAllowed = (option: string) =>
      option === savedValue || getScheduleOptionSeconds(option) >= minimumSeconds;
    const allowedOptions = options.filter((option) => isAllowed(option.value));
    const replacement = isAllowed(value) ? undefined : allowedOptions[0]?.value;

    useEffect(() => {
      if (replacement) {
        onChange(replacement);
      }
    }, [replacement, onChange]);

    return (
      <EuiSelect
        data-test-subj="syntheticsScheduleSelectSelect"
        {...props}
        inputRef={ref}
        options={allowedOptions}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }
);
