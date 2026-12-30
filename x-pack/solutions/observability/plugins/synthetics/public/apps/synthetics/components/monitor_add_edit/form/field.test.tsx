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
import { CRON_PRIVATE_LOCATIONS_ONLY, FIELD } from './field_config';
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
      const methods = useFormWrapped({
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

  it('blocks saving a cron schedule on a managed location until cron is turned off', async () => {
    const managed = { id: 'eu', label: 'EU', isServiceManaged: true };
    const onSave = jest.fn();
    const EditMonitor = () => {
      const methods = useFormWrapped<FormConfig>({
        mode: 'onSubmit',
        reValidateMode: 'onSubmit',
        defaultValues: {
          [ConfigKey.LOCATIONS]: [managed],
          [ConfigKey.SCHEDULE]: {
            number: '10',
            unit: ScheduleUnit.MINUTES,
            cron: '0 9 * * *',
            timezone: 'UTC',
          },
        } as Partial<FormConfig>,
        shouldFocusError: false,
      });
      return (
        <FormProvider {...methods}>
          <form onSubmit={methods.handleSubmit(() => onSave())}>
            <Field {...FIELD()[ConfigKey.LOCATIONS]} />
            <Field {...FIELD()['schedule.cron']} />
            <button type="submit">submit</button>
          </form>
        </FormProvider>
      );
    };
    const { getByText, getByTestId, queryByText } = render(<EditMonitor />);
    const submit = () =>
      act(async () => {
        fireEvent.click(getByText('submit'));
      });

    await submit();
    expect(getByText(CRON_PRIVATE_LOCATIONS_ONLY)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(getByTestId('syntheticsCronScheduleSwitch'));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });
    expect(queryByText(CRON_PRIVATE_LOCATIONS_ONLY)).not.toBeInTheDocument();
    await submit();
    expect(onSave).toHaveBeenCalledTimes(1);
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
