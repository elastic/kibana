/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderWithTestingProviders } from '../../common/mock';
import type { ObservableTypePathsTableProps } from './observable_type_paths_table';
import { ObservableTypePathsTable } from './observable_type_paths_table';

describe('ObservableTypePathsTable', () => {
  const props: ObservableTypePathsTableProps = {
    typeKey: 'observable-type-ipv4',
    paths: [
      { path: 'source.ip', enabled: true },
      { path: 'destination.ip', enabled: false, excludedValues: ['127.0.0.1'] },
    ],
    disabled: false,
    onChange: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders a field name and a switch for each field', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByText('source.ip')).toBeInTheDocument();
    expect(screen.getByText('destination.ip')).toBeInTheDocument();
    expect(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-source.ip')
    ).toBeChecked();
    expect(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-destination.ip')
    ).not.toBeChecked();
  });

  it('turns a field off and keeps the other fields as they are', async () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    await userEvent.click(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-source.ip')
    );

    expect(props.onChange).toHaveBeenCalledWith([
      { path: 'source.ip', enabled: false },
      { path: 'destination.ip', enabled: false, excludedValues: ['127.0.0.1'] },
    ]);
  });

  it('turns a field on and keeps its excluded values', async () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    await userEvent.click(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-destination.ip')
    );

    expect(props.onChange).toHaveBeenCalledWith([
      { path: 'source.ip', enabled: true },
      { path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] },
    ]);
  });

  it('disables the switches when the table is disabled', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} disabled />);

    expect(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-source.ip')
    ).toBeDisabled();
  });

  it('shows a message when the type has no fields', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={[]} />);

    expect(screen.getByText('No fields')).toBeInTheDocument();
  });
});
