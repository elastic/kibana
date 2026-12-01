/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForEuiPopoverOpen } from '@elastic/eui/lib/test/rtl';
import {
  OBSERVABLE_TYPE_DOMAIN,
  OBSERVABLE_TYPE_IPV4,
  OBSERVABLE_TYPE_URL,
} from '../../../common/constants';
import { renderWithTestingProviders } from '../../common/mock';
import { ObservableTypeFilter, type ObservableTypeFilterProps } from './observable_type_filter';

const CUSTOM_TYPE = { key: '6b2a4c1e-9d3f-4e8a-b7c5-0f1e2d3c4b5a', label: 'Tenant ID' };

describe('ObservableTypeFilter', () => {
  const onChange = jest.fn();

  const renderFilter = (props: Partial<ObservableTypeFilterProps> = {}) =>
    renderWithTestingProviders(
      <ObservableTypeFilter
        customTypes={[CUSTOM_TYPE]}
        selectedTypeKeys={[]}
        onChange={onChange}
        {...props}
      />
    );

  const openFilter = async () => {
    await userEvent.click(screen.getByTestId('cases-observables-type-filter-button'));
    await waitForEuiPopoverOpen();
    return screen.getByTestId('cases-observables-type-filter-panel');
  };

  const option = (key: string) => screen.getByTestId(`cases-observables-type-filter-option-${key}`);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads "Type: All" while no type is picked', () => {
    renderFilter();

    expect(screen.getByTestId('cases-observables-type-filter-button')).toHaveTextContent(
      'Type: All'
    );
  });

  it('names the picked types in the order they are listed', () => {
    renderFilter({ selectedTypeKeys: [OBSERVABLE_TYPE_DOMAIN.key, OBSERVABLE_TYPE_IPV4.key] });

    expect(screen.getByTestId('cases-observables-type-filter-button')).toHaveTextContent(
      'Type: IPv4, Domain'
    );
  });

  it('counts the picked types past the first two', () => {
    renderFilter({
      selectedTypeKeys: [
        OBSERVABLE_TYPE_IPV4.key,
        OBSERVABLE_TYPE_DOMAIN.key,
        OBSERVABLE_TYPE_URL.key,
        CUSTOM_TYPE.key,
      ],
    });

    expect(screen.getByTestId('cases-observables-type-filter-button')).toHaveTextContent(
      'Type: IPv4, URL +2'
    );
  });

  it('lists the built-in types and then the custom types, each under its own label', async () => {
    renderFilter();

    const panel = await openFilter();
    const text = panel.textContent ?? '';

    expect(within(panel).getByText('Built-in')).toBeInTheDocument();
    expect(within(panel).getByText('Custom')).toBeInTheDocument();
    expect(text.indexOf('Built-in')).toBeLessThan(text.indexOf(OBSERVABLE_TYPE_IPV4.label));
    expect(text.indexOf(OBSERVABLE_TYPE_DOMAIN.label)).toBeLessThan(text.indexOf('Custom'));
    expect(text.indexOf('Custom')).toBeLessThan(text.indexOf(CUSTOM_TYPE.label));
  });

  it('leaves out the custom label when the case settings have no custom types', async () => {
    renderFilter({ customTypes: [] });

    const panel = await openFilter();

    expect(within(panel).getByText('Built-in')).toBeInTheDocument();
    expect(within(panel).queryByText('Custom')).not.toBeInTheDocument();
  });

  it('adds a picked type to the filter', async () => {
    renderFilter({ selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key] });

    await openFilter();
    await userEvent.click(option(OBSERVABLE_TYPE_DOMAIN.key));

    expect(onChange).toHaveBeenCalledWith([OBSERVABLE_TYPE_IPV4.key, OBSERVABLE_TYPE_DOMAIN.key]);
  });

  it('removes an unpicked type from the filter', async () => {
    renderFilter({ selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key, OBSERVABLE_TYPE_DOMAIN.key] });

    await openFilter();
    await userEvent.click(option(OBSERVABLE_TYPE_IPV4.key));

    expect(onChange).toHaveBeenCalledWith([OBSERVABLE_TYPE_DOMAIN.key]);
  });

  it('searches the types and keeps only the labels of groups with a match', async () => {
    renderFilter();

    const panel = await openFilter();
    await userEvent.type(screen.getByTestId('cases-observables-type-filter-search'), 'tenant');

    expect(option(CUSTOM_TYPE.key)).toBeInTheDocument();
    expect(within(panel).getByText('Custom')).toBeInTheDocument();
    expect(within(panel).queryByText('Built-in')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`cases-observables-type-filter-option-${OBSERVABLE_TYPE_IPV4.key}`)
    ).not.toBeInTheDocument();
  });

  it('keeps the earlier picks when a type is picked from search results', async () => {
    renderFilter({ selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key] });

    await openFilter();
    await userEvent.type(screen.getByTestId('cases-observables-type-filter-search'), 'tenant');
    await userEvent.click(option(CUSTOM_TYPE.key));

    expect(onChange).toHaveBeenCalledWith([OBSERVABLE_TYPE_IPV4.key, CUSTOM_TYPE.key]);
  });

  it('clears the filter', async () => {
    renderFilter({ selectedTypeKeys: [OBSERVABLE_TYPE_IPV4.key] });

    await openFilter();
    await userEvent.click(screen.getByTestId('cases-observables-type-filter-clear'));

    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('disables Clear while no type is picked', async () => {
    renderFilter();

    await openFilter();

    expect(screen.getByTestId('cases-observables-type-filter-clear')).toBeDisabled();
  });

  it('drops a picked type that is no longer in the case settings', () => {
    renderFilter({ selectedTypeKeys: ['a-deleted-custom-type', OBSERVABLE_TYPE_IPV4.key] });

    expect(onChange).toHaveBeenCalledWith([OBSERVABLE_TYPE_IPV4.key]);
  });
});
