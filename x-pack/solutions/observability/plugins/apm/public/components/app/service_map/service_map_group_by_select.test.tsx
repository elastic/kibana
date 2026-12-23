/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

    expect(screen.getByLabelText('Grouping')).toBe(getSelect());
    expect(getSelect()).toHaveTextContent('Automatic (service.namespace)');
  });

  it('cannot be changed while the map loads again', () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ isLoading: true })} />);

    expect(getSelect()).toBeDisabled();
    expect(getSelect()).toHaveTextContent('Automatic (service.namespace)');
  });

  it('shows the strategy picked', () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ value: 'namePrefix' })} />);

    expect(getSelect()).toHaveTextContent('Name prefix');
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
    const option = (source: string) =>
      within(listbox).getByTestId(`serviceMapGroupByOption-${source}`);

    expect(option('automatic')).toHaveTextContent(
      'AutomaticChosen for this map: service.namespace'
    );
    expect(option('calls')).toHaveTextContent("Calls between servicesDoesn't group this map well");
    expect(option('service.namespace')).toHaveTextContent(/^service\.namespace$/);
    expect(option('namePrefix')).toHaveTextContent(/^Name prefix$/);
    expect(option('none')).toHaveTextContent(/^None$/);
  });

  it('names strategies by what they group by', async () => {
    render(
      <ServiceMapGroupBySelect
        groupBy={createGroupBy({
          strategies: [
            { source: 'savedGroups', passes: true },
            { source: 'kubernetes.namespace', passes: true },
          ],
        })}
      />
    );

    const listbox = await openSelect();

    expect(within(listbox).getByTestId('serviceMapGroupByOption-savedGroups')).toHaveTextContent(
      'Service groups'
    );
    expect(
      within(listbox).getByTestId('serviceMapGroupByOption-kubernetes.namespace')
    ).toHaveTextContent('kubernetes.namespace');
  });

  it('changes Group by when an option is picked', async () => {
    const groupBy = createGroupBy();
    render(<ServiceMapGroupBySelect groupBy={groupBy} />);

    const listbox = await openSelect();
    await userEvent.click(within(listbox).getByTestId('serviceMapGroupByOption-namePrefix'));

    expect(groupBy.onChange).toHaveBeenCalledWith('namePrefix');
  });

  it('shows none when it is picked', () => {
    render(<ServiceMapGroupBySelect groupBy={createGroupBy({ value: 'none' })} />);

    expect(getSelect()).toHaveTextContent('None');
  });

  it('draws the map ungrouped when none is picked', async () => {
    const groupBy = createGroupBy();
    render(<ServiceMapGroupBySelect groupBy={groupBy} />);

    const listbox = await openSelect();
    await userEvent.click(within(listbox).getByTestId('serviceMapGroupByOption-none'));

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
