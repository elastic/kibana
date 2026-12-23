/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getStrategyLabel } from './service_grouping_source_labels';
import { ServiceMapGroupBySelect } from './service_map_group_by_select';
import type { ServiceMapGroupBy } from './use_service_map_groups';

const createGroupBy = (overrides: Partial<ServiceMapGroupBy> = {}): ServiceMapGroupBy => ({
  value: 'automatic',
  automatic: 'service.namespace',
  // Not in the order they are listed in.
  strategies: [
    { source: 'calls', passes: false },
    { source: 'namePrefix', passes: true },
    { source: 'service.namespace', passes: true },
  ],
  isLoading: false,
  onChange: jest.fn(),
  ...overrides,
});

const getSelect = () => screen.getByTestId('serviceMapGroupBySelect');

const getOption = (listbox: HTMLElement, value: string) =>
  within(listbox).getByTestId(`serviceMapGroupByOption-${value}`);

/** Opens the list, and waits until it can be used: the focus moves to an option once it is open. */
const openSelect = async () => {
  await userEvent.click(getSelect());
  const listbox = screen.getByRole('listbox');
  await waitFor(() => expect(listbox).toContainElement(document.activeElement as HTMLElement));
  return listbox;
};

describe('ServiceMapGroupBySelect', () => {
  it('is a control labelled Grouping, showing the strategy automatic resolved to', () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy()} />);

    // The row's visible label names the control, together with the value it shows.
    const label = screen.getByTestId('serviceMapGroupByRow').querySelector('label');
    expect(label).toBeVisible();
    expect(label).not.toBeEmptyDOMElement();
    expect(getSelect()).toHaveAccessibleName(expect.stringContaining(label?.textContent ?? ''));
    expect(getSelect()).toHaveTextContent(getStrategyLabel('service.namespace'));
  });

  it('cannot be changed while the map loads again', () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ isLoading: true })} />);

    expect(getSelect()).toBeDisabled();
    expect(getSelect()).toHaveTextContent(getStrategyLabel('service.namespace'));
  });

  it('shows the strategy picked', async () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ value: 'namePrefix' })} />);

    const listbox = await openSelect();

    expect(within(listbox).getByRole('option', { selected: true })).toBe(
      getOption(listbox, 'namePrefix')
    );
  });

  it('lists automatic first, then the strategies of the response in a fixed order', async () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy()} />);

    const listbox = await openSelect();

    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.getAttribute('data-test-subj'))
    ).toEqual([
      'serviceMapGroupByOption-automatic',
      'serviceMapGroupByOption-service.namespace',
      'serviceMapGroupByOption-namePrefix',
      'serviceMapGroupByOption-calls',
      'serviceMapGroupByOption-none',
    ]);
  });

  it('describes automatic and the strategies that do not group the map well, and no others', async () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy()} />);

    const listbox = await openSelect();
    const description = (value: string) =>
      within(getOption(listbox, value)).queryByTestId('serviceMapGroupByOptionDescription');

    expect(description('automatic')).toHaveTextContent(getStrategyLabel('service.namespace'));
    expect(description('calls')).toBeInTheDocument();
    expect(description('service.namespace')).not.toBeInTheDocument();
    expect(description('namePrefix')).not.toBeInTheDocument();
    expect(description('none')).not.toBeInTheDocument();
  });

  it('gives each strategy its own name', async () => {
    const sources = [
      'savedGroups',
      'service.namespace',
      'kubernetes.namespace',
      'namePrefix',
      'calls',
    ] as const;
    render(
      <ServiceMapGroupBySelect
        groupBy={createGroupBy({
          // All of them group the map well, so the options show only their names.
          strategies: sources.map((source) => ({ source, passes: true })),
        })}
      />
    );

    const listbox = await openSelect();
    const names = sources.map((source) => getOption(listbox, source).textContent);

    expect(names).not.toContain('');
    expect(new Set(names).size).toBe(sources.length);
  });

  it('changes Group by when an option is picked', async () => {
    const groupBy = createGroupBy();
    render(<ServiceMapGroupBySelect groupBy={groupBy} />);

    const listbox = await openSelect();
    await userEvent.click(getOption(listbox, 'namePrefix'));

    expect(groupBy.onChange).toHaveBeenCalledWith('namePrefix');
  });

  it('shows none when it is picked', async () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ value: 'none' })} />);

    const listbox = await openSelect();

    expect(within(listbox).getByRole('option', { selected: true })).toBe(
      getOption(listbox, 'none')
    );
  });

  it('draws the map ungrouped when none is picked', async () => {
    const groupBy = createGroupBy();
    render(<ServiceMapGroupBySelect groupBy={groupBy} />);

    const listbox = await openSelect();
    await userEvent.click(getOption(listbox, 'none'));

    expect(groupBy.onChange).toHaveBeenCalledWith('none');
  });

  it('changes Group by from the keyboard', async () => {
    const groupBy = createGroupBy();
    render(<ServiceMapGroupBySelect groupBy={groupBy} />);

    getSelect().focus();
    await userEvent.keyboard('{Enter}');
    // The list opens with the focus on the option selected.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByTestId('serviceMapGroupByOption-automatic'))
    );
    // Down past service.namespace to name prefix.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(groupBy.onChange).toHaveBeenCalledWith('namePrefix');
  });
});
