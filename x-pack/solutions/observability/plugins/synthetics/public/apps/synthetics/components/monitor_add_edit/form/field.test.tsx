/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent } from '@testing-library/react';
import { FormProvider } from 'react-hook-form';
import { render } from '../../../utils/testing/rtl_helpers';
import { useFormWrapped } from '../../../../../hooks/use_form_wrapped';
import { useMonitorName } from '../../../hooks/use_monitor_name';
import type { FormConfig } from '../types';
import { ConfigKey, ScheduleUnit } from '../types';
import { FIELD } from './field_config';
import { Field } from './field';

jest.mock('../../../hooks/use_monitor_name', () => ({
  useMonitorName: jest.fn().mockReturnValue({ nameAlreadyExists: false }),
}));

jest.mock('../../../../../hooks/use_kibana_space', () => ({
  useKibanaSpace: jest.fn().mockReturnValue({ space: { id: 'default' } }),
}));

const MonitorNameField = () => {
  const methods = useFormWrapped<FormConfig>({
    mode: 'onSubmit',
    reValidateMode: 'onSubmit',
    defaultValues: { [ConfigKey.NAME]: '' },
    shouldFocusError: false,
  });

  return (
    <FormProvider {...methods}>
      <Field {...FIELD()[ConfigKey.NAME]} />
    </FormProvider>
  );
};

const RequiredField = ({
  fieldConfigKey,
  defaultValues,
}: {
  fieldConfigKey: keyof ReturnType<typeof FIELD>;
  defaultValues: Partial<FormConfig>;
}) => {
  const methods = useFormWrapped<FormConfig>({
    mode: 'onSubmit',
    reValidateMode: 'onSubmit',
    defaultValues,
    shouldFocusError: false,
  });

  return (
    <FormProvider {...methods}>
      <form onSubmit={methods.handleSubmit(() => {})}>
        <Field {...FIELD()[fieldConfigKey]} />
        <button type="submit">submit</button>
      </form>
    </FormProvider>
  );
};

const CronField = ({ trigger }: { trigger: jest.Mock }) => {
  const methods = useFormWrapped<FormConfig>({
    mode: 'onSubmit',
    reValidateMode: 'onSubmit',
    defaultValues: {
      [ConfigKey.SCHEDULE]: { number: '10', unit: ScheduleUnit.MINUTES },
    } as Partial<FormConfig>,
    shouldFocusError: false,
  });

  return (
    <FormProvider {...methods} trigger={trigger}>
      <Field {...FIELD()['schedule.cron']} />
    </FormProvider>
  );
};

describe('Field', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([true, false])(
    'shows duplicate error when "nameAlreadyExists" is %s',
    async (nameAlreadyExists) => {
      (useMonitorName as jest.Mock).mockReturnValue({ nameAlreadyExists });

      const { getByTestId, getByText, queryByText } = render(<MonitorNameField />);

      const inputField = getByTestId('syntheticsMonitorConfigName');
      fireEvent.focus(inputField);
      fireEvent.change(inputField, { target: { value: 'any value' } });
      fireEvent.blur(inputField);

      await act(async () => {
        jest.advanceTimersByTime(1000);
      });

      if (nameAlreadyExists) {
        expect(getByText('Monitor name already exists')).toBeInTheDocument();
      } else {
        expect(queryByText('Monitor name already exists')).not.toBeInTheDocument();
      }
    }
  );

  it.each([
    [ConfigKey.LOCATIONS, { [ConfigKey.LOCATIONS]: [] }, 'At least one location is required'],
    ['urls__http', { [ConfigKey.URLS]: '' }, 'URL is required'],
    ['hosts__tcp', { [ConfigKey.HOSTS]: '' }, 'Host is required'],
  ])(
    'shows a required error message for empty "%s"',
    async (fieldConfigKey, defaultValues, error) => {
      const { getByText } = render(
        <RequiredField
          fieldConfigKey={fieldConfigKey as keyof ReturnType<typeof FIELD>}
          defaultValues={defaultValues as Partial<FormConfig>}
        />
      );

      await act(async () => {
        fireEvent.click(getByText('submit'));
      });

      expect(getByText(error)).toBeInTheDocument();
    }
  );

  it.each([
    ['0 9 * *', 'UTC', /A cron expression has 5 fields/],
    ['* 9 * * *', 'Asia/Kolkata', /cannot run in Asia\/Kolkata/],
  ] as const)('shows a single form error for %s in %s', async (cron, timezone, error) => {
    const { getByText } = render(
      <RequiredField
        fieldConfigKey="schedule.cron"
        defaultValues={{
          [ConfigKey.SCHEDULE]: { number: '10', unit: ScheduleUnit.MINUTES, cron, timezone },
        }}
      />
    );
    await act(async () => {
      fireEvent.click(getByText('submit'));
    });
    expect(getByText(error)).toBeInTheDocument();
  });

  it('shows an error when only the time zone of a saved schedule changes', async () => {
    const EditSchedule = () => {
      const methods = useFormWrapped<FormConfig>({
        defaultValues: { schedule: { cron: '* 9 * * *', timezone: 'UTC' } },
      });
      return (
        <FormProvider {...methods}>
          <Field {...FIELD()['schedule.cron']} />
          <button onClick={() => methods.setValue('schedule.timezone', 'Asia/Kolkata')}>
            Change zone
          </button>
          <button onClick={() => methods.trigger()}>Validate</button>
        </FormProvider>
      );
    };
    const { getByText } = render(<EditSchedule />);
    fireEvent.click(getByText('Change zone'));
    await act(async () => {
      fireEvent.click(getByText('Validate'));
    });
    expect(getByText(/cannot run in Asia\/Kolkata/)).toBeInTheDocument();
  });

  it('revalidates the whole form when the cron schedule changes', async () => {
    // Fields such as the timeout are validated against the schedule, so they need validating again.
    const trigger = jest.fn().mockResolvedValue(true);
    const { getByTestId } = render(<CronField trigger={trigger} />);

    await act(async () => {
      fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(trigger).toHaveBeenCalled();
  });
});
