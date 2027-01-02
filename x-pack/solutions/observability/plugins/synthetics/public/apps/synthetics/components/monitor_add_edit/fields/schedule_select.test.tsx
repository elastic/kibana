/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '../../../utils/testing/rtl_helpers';
import { MonitorTypeEnum } from '../../../../../../common/runtime_types';
import * as monitorPolicy from '../../../hooks/use_monitor_policy';
import { ScheduleSelect } from './schedule_select';

describe('<ScheduleSelect />', () => {
  const onChange = jest.fn();
  const options = ['30s', '1', '3', '5'].map((value) => ({ value, text: value }));

  const renderSelect = (value: string, savedValue?: string) =>
    render(
      <ScheduleSelect
        data-test-subj="schedule"
        options={options}
        monitorType={MonitorTypeEnum.HTTP}
        value={value}
        savedValue={savedValue}
        onChange={onChange}
      />
    );

  const getOptionValues = (select: HTMLElement) =>
    Array.from(select.querySelectorAll('option')).map((option) => option.value);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(monitorPolicy, 'useMinimumCheckInterval').mockReturnValue(180);
  });

  it('hides shorter intervals and replaces a selected one', () => {
    const { getByTestId } = renderSelect('1');

    expect(getOptionValues(getByTestId('schedule'))).toEqual(['3', '5']);
    expect(onChange).toHaveBeenCalledWith('3');
  });

  it('keeps the saved frequency of a monitor', () => {
    const { getByTestId } = renderSelect('1', '1');

    expect(getOptionValues(getByTestId('schedule'))).toEqual(['1', '3', '5']);
    expect(onChange).not.toHaveBeenCalled();
  });
});
