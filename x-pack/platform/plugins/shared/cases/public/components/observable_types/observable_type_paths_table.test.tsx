/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH,
  MAX_OBSERVABLE_TYPE_PATHS,
} from '../../../common/constants';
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

  it('labels each switch with the state of extraction', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByText('Yes')).toBeInTheDocument();
    expect(screen.getByText('No')).toBeInTheDocument();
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

  it('shows only the add a field input when the type has no fields', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={[]} />);

    expect(screen.queryByTestId('observable-type-paths-observable-type-ipv4')).toBeNull();
    expect(screen.getByTestId('observable-type-path-input-observable-type-ipv4')).toBeVisible();
  });

  describe('add a field', () => {
    const getInput = () => screen.getByTestId('observable-type-path-input-observable-type-ipv4');
    const getAddButton = () => screen.getByTestId('observable-type-add-path-observable-type-ipv4');

    it('adds a field that is on and has no excluded values', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip');
      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith([
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
      expect(getInput()).toHaveValue('');
    });

    it('adds a field when the user presses Enter', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip{Enter}');

      expect(props.onChange).toHaveBeenCalledWith([
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('trims the name of the new field', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), '  client.ip  ');
      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith([
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('does not add an empty name', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), '   ');

      expect(getAddButton()).toBeDisabled();
    });

    it('does not add a field that the type already has', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'source.ip');

      expect(getAddButton()).toBeDisabled();
      expect(screen.getByText('This field is already in the list.')).toBeInTheDocument();

      await userEvent.type(getInput(), '{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
    });

    it('does not add a field when the type has the maximum number of fields', () => {
      const paths = Array.from({ length: MAX_OBSERVABLE_TYPE_PATHS }, (_, index) => ({
        path: `field.${index}`,
        enabled: true,
      }));

      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      expect(getInput()).toBeDisabled();
      expect(getAddButton()).toBeDisabled();
    });
  });

  describe('delete a field', () => {
    it('shows no delete button for a default field and one for an added field', () => {
      renderWithTestingProviders(
        <ObservableTypePathsTable
          {...props}
          paths={[...props.paths, { path: 'client.ip', enabled: true }]}
          defaultPaths={new Set(['source.ip', 'destination.ip'])}
        />
      );

      expect(
        screen.queryByTestId('observable-type-path-remove-observable-type-ipv4-source.ip')
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId('observable-type-path-remove-observable-type-ipv4-client.ip')
      ).toBeInTheDocument();
    });

    it('removes the field and keeps the others', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(
        screen.getByTestId('observable-type-path-remove-observable-type-ipv4-source.ip')
      );

      expect(props.onChange).toHaveBeenCalledWith([
        { path: 'destination.ip', enabled: false, excludedValues: ['127.0.0.1'] },
      ]);
    });
  });

  describe('excluded values', () => {
    const getCombo = (path: string) =>
      within(
        screen.getByTestId(`observable-type-path-excluded-values-observable-type-ipv4-${path}`)
      ).getByRole('combobox');

    it('shows the excluded values of a field', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    });

    it('adds the value exactly as typed, with its spaces, to a field that had none', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getCombo('source.ip'), '  10.0.0.1  {Enter}');

      expect(props.onChange).toHaveBeenCalledWith([
        { path: 'source.ip', enabled: true, excludedValues: ['  10.0.0.1  '] },
        props.paths[1],
      ]);
    });

    it('adds a value that differs only in case from an excluded value', async () => {
      const paths = [{ path: 'user.id', enabled: true, excludedValues: ['Employee-42'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('user.id'), 'employee-42{Enter}');

      expect(props.onChange).toHaveBeenCalledWith([
        { path: 'user.id', enabled: true, excludedValues: ['Employee-42', 'employee-42'] },
      ]);
    });

    it('does not add an empty or duplicate value', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getCombo('destination.ip'), '   {Enter}');
      await userEvent.type(getCombo('destination.ip'), '127.0.0.1{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
    });

    it('does not add a value that is too long', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(getCombo('source.ip'));
      await userEvent.paste('a'.repeat(MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH + 1));
      await userEvent.keyboard('{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
    });

    it('removes the excluded values key when the last value is removed', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(screen.getByTitle('Remove 127.0.0.1 from selection in this group'));

      expect(props.onChange).toHaveBeenCalledWith([
        props.paths[0],
        { path: 'destination.ip', enabled: false },
      ]);
    });
  });
});
