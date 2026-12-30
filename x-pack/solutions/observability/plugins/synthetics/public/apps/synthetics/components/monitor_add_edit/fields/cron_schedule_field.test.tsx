/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { act, fireEvent } from '@testing-library/react';
import moment from 'moment-timezone';
import { useController, useForm } from 'react-hook-form';
import { render } from '../../../utils/testing/rtl_helpers';
import { MonitorTypeEnum } from '../../../../../../common/runtime_types';
import { getCronScheduleError } from '../../../../../../common/lib/cron_schedule';
import { formatRunTime, NextPlannedRun } from '../../common/components/cron_schedule_summary';
import * as monitorPolicy from '../../../hooks/use_monitor_policy';
import { CRON_PRESETS, CronScheduleField, CronTimezoneField } from './cron_schedule_field';

describe('<CronScheduleField monitorType={MonitorTypeEnum.HTTP} />', () => {
  const onChange = jest.fn();

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('is off by default and turns on with an every 5 minutes schedule', () => {
    const { getByTestId, queryByTestId } = render(
      <CronScheduleField monitorType={MonitorTypeEnum.HTTP} onChange={onChange} />
    );

    expect(queryByTestId('syntheticsCronScheduleExpression')).not.toBeInTheDocument();
    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));

    expect(onChange).toHaveBeenCalledWith('*/5 * * * *');
  });

  it('only offers presets that respect the minimum check interval', () => {
    jest.spyOn(monitorPolicy, 'useMinimumCheckInterval').mockReturnValue(600);
    const { getByTestId, rerender } = render(
      <CronScheduleField monitorType={MonitorTypeEnum.HTTP} onChange={onChange} />
    );

    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(onChange).toHaveBeenCalledWith('*/10 * * * *');

    rerender(
      <CronScheduleField
        monitorType={MonitorTypeEnum.HTTP}
        cron="*/10 * * * *"
        onChange={onChange}
      />
    );
    const select = getByTestId('syntheticsCronSchedulePreset') as HTMLSelectElement;
    const presets = Array.from(select.options, (option) => option.value);
    expect(presets).not.toContain('*/5 * * * *');
    expect(presets).toContain('*/15 * * * *');
    jest.restoreAllMocks();
  });

  it('turns off with null', () => {
    const { getByTestId } = render(
      <CronScheduleField
        monitorType={MonitorTypeEnum.HTTP}
        cron="*/5 * * * *"
        onChange={onChange}
      />
    );

    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('stays off when a saved cron schedule is turned off in the form', () => {
    // The form falls back to the saved value for `undefined`, so turning off has to use `null`.
    const FormField = () => {
      const { control } = useForm({ defaultValues: { schedule: { cron: '0 9 * * 1-5' } } });
      const { field } = useController({ control, name: 'schedule.cron' });
      return (
        <CronScheduleField
          monitorType={MonitorTypeEnum.HTTP}
          cron={field.value}
          onChange={field.onChange}
        />
      );
    };
    const { getByTestId, queryByTestId } = render(<FormField />);

    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(getByTestId('syntheticsCronScheduleSwitch')).toHaveAttribute('aria-checked', 'false');
    expect(queryByTestId('syntheticsCronScheduleExpression')).not.toBeInTheDocument();
  });

  it('picks a preset', () => {
    const { getByTestId } = render(
      <CronScheduleField
        monitorType={MonitorTypeEnum.HTTP}
        cron="*/5 * * * *"
        onChange={onChange}
      />
    );

    fireEvent.change(getByTestId('syntheticsCronSchedulePreset'), {
      target: { value: '0 9 * * 1-5' },
    });
    expect(onChange).toHaveBeenCalledWith('0 9 * * 1-5');
  });

  it('keeps "Custom" selected until a preset is picked or the schedule is turned off', () => {
    const FormField = () => {
      const [cron, setCron] = useState<string | null>('*/5 * * * *');
      return (
        <CronScheduleField monitorType={MonitorTypeEnum.HTTP} cron={cron} onChange={setCron} />
      );
    };
    const { getByTestId } = render(<FormField />);
    const pick = (value: string) =>
      fireEvent.change(getByTestId('syntheticsCronSchedulePreset'), { target: { value } });

    pick('custom');
    expect(getByTestId('syntheticsCronSchedulePreset')).toHaveValue('custom');
    expect(getByTestId('syntheticsCronScheduleExpression')).toHaveValue('*/5 * * * *');

    pick('0 9 * * 1-5');
    expect(getByTestId('syntheticsCronSchedulePreset')).toHaveValue('0 9 * * 1-5');

    pick('custom');
    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(getByTestId('syntheticsCronSchedulePreset')).toHaveValue('*/5 * * * *');
  });

  it('edits the expression', () => {
    const { getByTestId } = render(
      <CronScheduleField
        monitorType={MonitorTypeEnum.HTTP}
        cron="*/5 * * * *"
        onChange={onChange}
      />
    );

    fireEvent.change(getByTestId('syntheticsCronScheduleExpression'), {
      target: { value: '30 6 * * *' },
    });
    expect(onChange).toHaveBeenCalledWith('30 6 * * *');
  });

  it('marks the expression invalid when the form rejects it', () => {
    const { getByTestId } = render(
      <CronScheduleField
        monitorType={MonitorTypeEnum.HTTP}
        cron="0 9 * *"
        isInvalid
        onChange={onChange}
      />
    );
    expect(getByTestId('syntheticsCronScheduleExpression')).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('<CronTimezoneField />', () => {
  it('shows the next planned runs and the UTC cron expression that is sent to Heartbeat', () => {
    const { getByTestId } = render(
      <CronTimezoneField cron="0 9 * * *" timezone="Asia/Kolkata" onChange={jest.fn()} />
    );

    expect(getByTestId('syntheticsCronScheduleNextRuns')).toHaveTextContent('30 3 * * * UTC cron');
  });

  it.each([
    ['*/5 * * * *', 'UTC', '*/5 * * * *'],
    ['0 */6 * * *', 'UTC', '0 */6 * * *'],
    ['0 */6 * * *', 'Asia/Kolkata', '30 */6 * * *'],
    // Not evenly spaced across the hour, so a step would describe other minutes.
    ['*/7 * * * *', 'UTC', '0,7,14,21,28,35,42,49,56 * * * *'],
    ['5,25,45 * * * *', 'UTC', '5,25,45 * * * *'],
    ['0 9 * * 0,2,4', 'UTC', '0 9 * * 0,2,4'],
  ])('previews %s in %s as %s', (cron, timezone, expected) => {
    const { getByTestId } = render(
      <CronTimezoneField cron={cron} timezone={timezone} onChange={jest.fn()} />
    );
    expect(getByTestId('syntheticsCronScheduleNextRuns')).toHaveTextContent(
      `(${expected} UTC cron)`
    );
  });

  it('advances both previews at the next minute without editing the schedule', () => {
    const start = Date.UTC(2026, 0, 15, 9, 0, 45);
    jest.useFakeTimers().setSystemTime(start);
    try {
      const schedule = { cron: '* * * * *', timezone: 'UTC' };
      const { getByTestId, unmount } = render(
        <>
          <CronTimezoneField {...schedule} onChange={jest.fn()} />
          <NextPlannedRun schedule={schedule} />
        </>
      );
      const form = getByTestId('syntheticsCronScheduleNextRuns');
      const details = getByTestId('syntheticsNextPlannedRun');
      const first = start + 15_000;
      expect(details).toHaveTextContent(formatRunTime(first, 'UTC', 'medium'));
      expect(form).toHaveTextContent(formatRunTime(first, 'UTC', 'short'));
      act(() => {
        jest.advanceTimersByTime(15_000);
      });
      expect(details).toHaveTextContent(formatRunTime(first + 60_000, 'UTC', 'medium'));
      expect(form).not.toHaveTextContent(formatRunTime(first, 'UTC', 'short'));
      expect(form).toHaveTextContent(formatRunTime(first + 180_000, 'UTC', 'short'));
      act(() => {
        jest.advanceTimersByTime(60_000);
      });
      expect(details).toHaveTextContent(formatRunTime(first + 120_000, 'UTC', 'medium'));
      unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it('hides the next runs for an invalid expression', () => {
    const { queryByTestId } = render(
      <CronTimezoneField cron="0 9 * *" timezone="UTC" onChange={jest.fn()} />
    );

    expect(queryByTestId('syntheticsCronScheduleNextRuns')).not.toBeInTheDocument();
  });

  it('tells the user to remove managed locations', () => {
    const { getByTestId } = render(
      <CronTimezoneField cron="0 9 * * *" timezone="UTC" onChange={jest.fn()} hasManagedLocation />
    );

    expect(getByTestId('syntheticsCronScheduleNotice')).toHaveTextContent(
      'Remove Elastic managed locations'
    );
  });
});

describe('CRON_PRESETS', () => {
  it.each(CRON_PRESETS.map(({ cron }) => cron))(
    '%s is valid in every time zone of the picker',
    (cron) => {
      const failing = moment.tz
        .names()
        .filter((timezone) => getCronScheduleError({ cron, timezone }) !== undefined);
      expect(failing).toEqual([]);
    }
  );
});
