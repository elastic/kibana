/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent } from '@testing-library/react';
import { render } from '../../../utils/testing/rtl_helpers';
import { WallClockScheduleField } from './wall_clock_schedule_field';

describe('<WallClockScheduleField />', () => {
  const onChange = jest.fn();

  afterEach(() => {
    jest.resetAllMocks();
  });

  it('is off by default and turns on with a one minute, on the clock schedule', () => {
    const { getByTestId, queryByTestId } = render(<WallClockScheduleField onChange={onChange} />);

    expect(queryByTestId('syntheticsWallClockScheduleType')).not.toBeInTheDocument();
    fireEvent.click(getByTestId('syntheticsWallClockScheduleSwitch'));

    expect(onChange).toHaveBeenCalledWith({
      type: 'every_minutes',
      every_minutes: 1,
      timezone: 'UTC',
    });
  });

  it('turns off by clearing the schedule', () => {
    const { getByTestId } = render(
      <WallClockScheduleField
        value={{ type: 'every_minutes', every_minutes: 5, timezone: 'UTC' }}
        onChange={onChange}
      />
    );

    fireEvent.click(getByTestId('syntheticsWallClockScheduleSwitch'));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it('switches to a daily schedule', () => {
    const { getByTestId } = render(
      <WallClockScheduleField
        value={{ type: 'every_minutes', every_minutes: 5, timezone: 'UTC' }}
        onChange={onChange}
      />
    );

    fireEvent.change(getByTestId('syntheticsWallClockScheduleType'), {
      target: { value: 'daily' },
    });
    expect(onChange).toHaveBeenCalledWith({ type: 'daily', time: '09:00', timezone: 'UTC' });
  });

  it('shows the next planned runs and the cron expression that is sent to Heartbeat', () => {
    const { getByTestId } = render(
      <WallClockScheduleField
        value={{ type: 'daily', time: '09:00', timezone: 'UTC' }}
        onChange={onChange}
      />
    );

    expect(getByTestId('syntheticsWallClockScheduleNextRuns')).toHaveTextContent('0 9 * * * UTC');
  });

  it('shows an error for an invalid time', () => {
    const { getByTestId } = render(
      <WallClockScheduleField
        value={{ type: 'daily', time: '9am', timezone: 'UTC' }}
        onChange={onChange}
      />
    );

    expect(getByTestId('syntheticsWallClockScheduleError')).toHaveTextContent('HH:mm');
  });

  it('asks to remove managed locations when one is selected', () => {
    const { getByTestId } = render(
      <WallClockScheduleField
        value={{ type: 'every_minutes', every_minutes: 5, timezone: 'UTC' }}
        onChange={onChange}
        hasManagedLocation
      />
    );

    expect(getByTestId('syntheticsWallClockScheduleNotice')).toHaveTextContent(
      'Remove Elastic managed locations'
    );
  });
});
