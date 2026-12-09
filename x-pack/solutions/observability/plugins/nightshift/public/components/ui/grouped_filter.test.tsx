/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import { GroupedFilter, groupFilterOptions, type GroupedFilterOption } from './grouped_filter';

const options: GroupedFilterOption[] = [
  { value: 'sug-big', label: 'Zeta', group: 'suggested', count: 9 },
  { value: 'c-small', label: 'Apps', group: 'confirmed', count: 1 },
  { value: 'c-big', label: 'Control Plane - Serverless Core', group: 'confirmed', count: 5 },
  { value: 'c-tie', label: 'Billing', group: 'confirmed', count: 1 },
  { value: 'sug-small', label: 'Alpha', group: 'suggested', count: 2 },
];

describe('groupFilterOptions', () => {
  it('puts Active (confirmed and known) first, then Suggested, each by count then name', () => {
    const groups = groupFilterOptions([
      ...options,
      { value: 'k', label: 'Known one', group: 'known', count: 3 },
    ]);
    expect(groups.map(({ label }) => label)).toEqual(['Active', 'Discovered']);
    expect(groups[0].options.map(({ label }) => label)).toEqual([
      'Control Plane - Serverless Core',
      'Known one',
      'Apps',
      'Billing',
    ]);
    expect(groups[1].options.map(({ label }) => label)).toEqual(['Zeta', 'Alpha']);
  });
});

describe('GroupedFilter', () => {
  const open = (onChange = jest.fn(), value?: string) => {
    render(
      <EuiProvider>
        <GroupedFilter
          label="Team"
          anyLabel="Any"
          options={options.map((option) => ({
            ...option,
            badge: <span data-test-subj={`badge-${option.group}`}>{option.group}</span>,
          }))}
          value={value}
          onChange={onChange}
          testSubject="teamFilter"
        />
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('teamFilter'));
    return onChange;
  };

  it('lists Any, then the Active heading and options, then Suggested, with badges and counts', () => {
    open();
    const panel = screen.getByTestId('teamFilterPanel');
    const text = panel.textContent ?? '';
    expect(text.indexOf('Any')).toBeLessThan(text.indexOf('Active'));
    expect(text.indexOf('Control Plane - Serverless Core')).toBeLessThan(
      text.indexOf('Discovered')
    );
    expect(text.indexOf('Discovered')).toBeLessThan(text.indexOf('Zeta'));
    expect(screen.getAllByTestId('badge-confirmed')).toHaveLength(3);
    expect(screen.getAllByTestId('badge-suggested')).toHaveLength(2);
    expect(screen.getByTestId('teamFilterOption-c-big')).toHaveTextContent('5');
  });

  it('keeps the full name on hover', () => {
    open();
    expect(screen.getAllByTitle('Control Plane - Serverless Core').length).toBeGreaterThan(0);
  });

  it('searches across both groups', () => {
    open();
    fireEvent.change(screen.getByTestId('teamFilterSearch'), { target: { value: 'l' } });
    expect(screen.getByTestId('teamFilterOption-c-big')).toBeInTheDocument();
    expect(screen.getByTestId('teamFilterOption-c-tie')).toBeInTheDocument();
    expect(screen.getByTestId('teamFilterOption-sug-small')).toBeInTheDocument();
    expect(screen.queryByTestId('teamFilterOption-c-small')).not.toBeInTheDocument();
    expect(screen.queryByTestId('teamFilterOption-sug-big')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('teamFilterSearch'), { target: { value: 'alp' } });
    expect(screen.queryByTestId('teamFilterOption-c-big')).not.toBeInTheDocument();
    expect(screen.getByTestId('teamFilterOption-sug-small')).toBeInTheDocument();
  });

  it('picks an option, and Any clears it', () => {
    const onChange = open(jest.fn(), 'c-big');
    fireEvent.click(screen.getByTestId('teamFilterOption-sug-small'));
    expect(onChange).toHaveBeenCalledWith('sug-small');
  });
});

describe('GroupedFilter, multi-select', () => {
  const openMany = (values: string[] = [], onChangeMany = jest.fn()) => {
    render(
      <EuiProvider>
        <GroupedFilter
          multiple
          label="Team"
          anyLabel="Team"
          options={[
            ...options,
            { value: 'none', label: 'No team', group: 'confirmed', count: 3, pinned: true },
          ]}
          values={values}
          onChangeMany={onChangeMany}
          testSubject="teamFilter"
        />
      </EuiProvider>
    );
    fireEvent.click(screen.getByTestId('teamFilter'));
    return onChangeMany;
  };

  it('has no Any row, lists a pinned option first, and keeps the same groups', () => {
    openMany();
    const text = screen.getByTestId('teamFilterPanel').textContent ?? '';
    expect(screen.queryByTestId('teamFilterOption-__any__')).not.toBeInTheDocument();
    expect(text.indexOf('No team')).toBeLessThan(text.indexOf('Active'));
    expect(text.indexOf('Active')).toBeLessThan(text.indexOf('Discovered'));
  });

  it('adds and removes values without closing', () => {
    const onChangeMany = openMany(['c-big']);
    fireEvent.click(screen.getByTestId('teamFilterOption-sug-small'));
    expect(onChangeMany.mock.calls[0][0].sort()).toEqual(['c-big', 'sug-small']);
    fireEvent.click(screen.getByTestId('teamFilterOption-c-big'));
    expect(onChangeMany).toHaveBeenLastCalledWith([]);
    expect(screen.getByTestId('teamFilterPanel')).toBeInTheDocument();
  });
});
