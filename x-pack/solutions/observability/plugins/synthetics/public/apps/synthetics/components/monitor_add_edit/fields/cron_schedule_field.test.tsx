/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';
import moment from 'moment-timezone';
import { useController, useForm } from 'react-hook-form';
import { render } from '../../../utils/testing/rtl_helpers';
import { getCronScheduleError } from '../../../../../../common/lib/cron_schedule';
import { CRON_PRESETS, CronScheduleField, CronTimezoneField } from './cron_schedule_field';

describe('<CronScheduleField />', () => {
  const onChange = jest.fn();

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('is off by default and turns on with an every 5 minutes schedule', () => {
    const { getByTestId, queryByTestId } = render(<CronScheduleField onChange={onChange} />);

    expect(queryByTestId('syntheticsCronScheduleExpression')).not.toBeInTheDocument();
    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));

    expect(onChange).toHaveBeenCalledWith('*/5 * * * *');
  });

  it('turns off with null', () => {
    const { getByTestId } = render(<CronScheduleField cron="*/5 * * * *" onChange={onChange} />);

    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('stays off when a saved cron schedule is turned off in the form', () => {
    // The form falls back to the saved value for `undefined`, so turning off has to use `null`.
    const FormField = () => {
      const { control } = useForm({ defaultValues: { schedule: { cron: '0 9 * * 1-5' } } });
      const { field } = useController({ control, name: 'schedule.cron' });
      return <CronScheduleField cron={field.value} onChange={field.onChange} />;
    };
    const { getByTestId, queryByTestId } = render(<FormField />);

    fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    expect(getByTestId('syntheticsCronScheduleSwitch')).toHaveAttribute('aria-checked', 'false');
    expect(queryByTestId('syntheticsCronScheduleExpression')).not.toBeInTheDocument();
  });

  it('picks a preset', () => {
    const { getByTestId } = render(<CronScheduleField cron="*/5 * * * *" onChange={onChange} />);

    fireEvent.change(getByTestId('syntheticsCronSchedulePreset'), {
      target: { value: '0 9 * * 1-5' },
    });
    expect(onChange).toHaveBeenCalledWith('0 9 * * 1-5');
  });

  it('edits the expression', () => {
    const { getByTestId } = render(<CronScheduleField cron="*/5 * * * *" onChange={onChange} />);

    fireEvent.change(getByTestId('syntheticsCronScheduleExpression'), {
      target: { value: '30 6 * * *' },
    });
    expect(onChange).toHaveBeenCalledWith('30 6 * * *');
  });

  it('shows why an expression is invalid', () => {
    const { getByTestId } = render(<CronScheduleField cron="0 9 * *" onChange={onChange} />);

    expect(getByTestId('syntheticsCronScheduleError')).toHaveTextContent(
      'A cron expression has 5 fields'
    );
  });

  it('checks the expression against the time zone', () => {
    const { getByTestId } = render(
      <CronScheduleField cron="* 9 * * *" timezone="Asia/Kolkata" onChange={onChange} />
    );

    expect(getByTestId('syntheticsCronScheduleError')).toHaveTextContent(
      'cannot run in Asia/Kolkata'
    );
  });
});

describe('<CronTimezoneField />', () => {
  it('shows the next planned runs and the UTC cron expression that is sent to Heartbeat', () => {
    const { getByTestId } = render(
      <CronTimezoneField cron="0 9 * * *" timezone="Asia/Kolkata" onChange={jest.fn()} />
    );

    expect(getByTestId('syntheticsCronScheduleNextRuns')).toHaveTextContent('30 3 * * * UTC cron');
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
