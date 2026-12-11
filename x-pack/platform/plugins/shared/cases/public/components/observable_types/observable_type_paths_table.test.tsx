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
  MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES,
  MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH,
  MAX_OBSERVABLE_TYPE_PATHS,
  MAX_OBSERVABLE_TYPE_PATH_LENGTH,
} from '../../../common/constants';
import { renderWithTestingProviders } from '../../common/mock';
import type { ObservableTypePathsTableProps } from './observable_type_paths_table';
import { ObservableTypePathsTable } from './observable_type_paths_table';

jest.mock('@elastic/ecs', () => ({
  EcsFlat: { 'client.ip': {}, 'destination.ip': {}, 'source.ip': {} },
}));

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

  it('shows the auto-extract column header', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByRole('columnheader', { name: 'Auto-extract' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Extracted' })).not.toBeInTheDocument();
  });

  it('labels each switch with the state of extraction', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByText('Yes')).toBeInTheDocument();
    expect(screen.getByText('No')).toBeInTheDocument();
  });

  it('names each switch with the field and shows the state as text', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByRole('switch', { name: 'Extract values from source.ip' })).toBeChecked();
    expect(
      screen.getByRole('switch', { name: 'Extract values from destination.ip' })
    ).not.toBeChecked();
  });

  it('gives the actions column a name for screen readers', () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });

  it('turns a field off and keeps the other fields as they are', async () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    await userEvent.click(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-source.ip')
    );

    expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
      { path: 'source.ip', enabled: false },
      { path: 'destination.ip', enabled: false, excludedValues: ['127.0.0.1'] },
    ]);
  });

  it('turns a field on and keeps its excluded values', async () => {
    renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

    await userEvent.click(
      screen.getByTestId('observable-type-path-switch-observable-type-ipv4-destination.ip')
    );

    expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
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
    const getInput = () =>
      within(screen.getByTestId('observable-type-path-input-observable-type-ipv4')).getByRole(
        'combobox'
      );
    const getAddButton = () => screen.getByTestId('observable-type-add-path-observable-type-ipv4');
    const findSuggestion = (name: string) => screen.findByRole('option', { name });

    it('suggests an ECS field and adds the selected suggestion', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client');
      await userEvent.click(await findSuggestion('client.ip'));

      expect(getInput()).toHaveValue('client.ip');

      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('adds a selected suggestion when the user presses Enter again', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client');
      await findSuggestion('client.ip');
      await userEvent.keyboard('{ArrowDown}{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(getInput()).toHaveValue('client.ip');

      await userEvent.keyboard('{Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('adds a custom field that is not in ECS', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'my_team.custom_field{Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'my_team.custom_field', enabled: true },
      ]);
    });

    it('does not suggest a field that the type already has', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), '.ip');

      expect(await findSuggestion('client.ip')).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'source.ip' })).not.toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'destination.ip' })).not.toBeInTheDocument();
    });

    it('does not add a field name that is too long and says why', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(getInput());
      await userEvent.paste('a'.repeat(MAX_OBSERVABLE_TYPE_PATH_LENGTH + 1));
      await userEvent.keyboard('{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(getAddButton()).toBeDisabled();
      expect(
        screen.getByText(
          `A field name can have at most ${MAX_OBSERVABLE_TYPE_PATH_LENGTH} characters.`
        )
      ).toBeInTheDocument();
    });

    it('adds a name of the maximum length that has a trailing space', async () => {
      const { rerender } = renderWithTestingProviders(<ObservableTypePathsTable {...props} />);
      const name = 'a'.repeat(MAX_OBSERVABLE_TYPE_PATH_LENGTH);

      await userEvent.click(getInput());
      await userEvent.paste(`${name} `);
      await userEvent.keyboard('{Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: name, enabled: true },
      ]);

      rerender(
        <ObservableTypePathsTable
          {...props}
          paths={[...props.paths, { path: name, enabled: true }]}
        />
      );

      expect(getInput()).toHaveValue('');
    });

    it('keeps a suggestion that the user picks from the list without typing', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(getInput());
      await userEvent.click(await findSuggestion('client.ip'));

      expect(getInput()).toHaveValue('client.ip');
      expect(getAddButton()).toBeEnabled();
    });

    it('clears the selected field when the user deletes its text', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client');
      await userEvent.click(await findSuggestion('client.ip'));
      expect(getInput()).toHaveValue('client.ip');

      await userEvent.clear(getInput());

      expect(getInput()).toHaveValue('');
      expect(getAddButton()).toBeDisabled();
    });

    it('only clears the selected field when Enter is pressed on the clear button', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client');
      await userEvent.click(await findSuggestion('client.ip'));
      screen.getByTestId('comboBoxClearButton').focus();
      await userEvent.keyboard('{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(getInput()).toHaveValue('');
    });

    it('saves the typed text and clears the input when Add is clicked while a suggestion is highlighted', async () => {
      const { rerender } = renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client');
      await findSuggestion('client.ip');
      await userEvent.keyboard('{ArrowDown}');
      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'client', enabled: true },
      ]);

      rerender(
        <ObservableTypePathsTable
          {...props}
          paths={[...props.paths, { path: 'client', enabled: true }]}
        />
      );

      expect(getInput()).toHaveValue('');
    });

    it('adds a field that is on and has no excluded values', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip');
      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('keeps the typed name until the saved field is in the list', async () => {
      const { rerender } = renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip');
      await userEvent.click(getAddButton());

      expect(getInput()).toHaveValue('client.ip');

      rerender(
        <ObservableTypePathsTable
          {...props}
          paths={[...props.paths, { path: 'client.ip', enabled: true }]}
        />
      );

      expect(getInput()).toHaveValue('');
    });

    it('clears the input after Enter saves an exact ECS name', async () => {
      const { rerender } = renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip{Enter}');

      expect(props.onChange).toHaveBeenCalledTimes(1);

      rerender(
        <ObservableTypePathsTable
          {...props}
          paths={[...props.paths, { path: 'client.ip', enabled: true }]}
        />
      );

      expect(getInput()).toHaveValue('');
    });

    it('adds a field when the user presses Enter', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), 'client.ip{Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...props.paths,
        { path: 'client.ip', enabled: true },
      ]);
    });

    it('trims the name of the new field', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getInput(), '  client.ip  ');
      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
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

    it('adds a field when the type has one field less than the maximum', async () => {
      const paths = Array.from({ length: MAX_OBSERVABLE_TYPE_PATHS - 1 }, (_, index) => ({
        path: `field.${index}`,
        enabled: true,
      }));

      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getInput(), 'client.ip');

      expect(getAddButton()).toBeEnabled();

      await userEvent.click(getAddButton());

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        ...paths,
        { path: 'client.ip', enabled: true },
      ]);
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

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        { path: 'destination.ip', enabled: false, excludedValues: ['127.0.0.1'] },
      ]);
    });
  });

  describe('excluded values', () => {
    const getCombo = (path: string) =>
      within(
        screen.getByTestId(`observable-type-path-excluded-values-observable-type-ipv4-${path}`)
      ).getByRole('combobox');

    it('shows one hint in the excluded values header', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      const header = screen.getByRole('columnheader', { name: /Excluded values/ });

      expect(within(header).getByText('Values listed here are not extracted.')).toBeInTheDocument();
      expect(screen.getAllByText('Values listed here are not extracted.')).toHaveLength(1);
    });

    it('shows the placeholder of an enabled field', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      expect(getCombo('source.ip')).toHaveAttribute('placeholder', 'Add a value to exclude');
    });

    it('disables the combo box of a field that is off and keeps its values', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      expect(getCombo('destination.ip')).toBeDisabled();
      expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
      expect(screen.queryByTitle('Remove 127.0.0.1 from selection in this group')).toBeNull();
      expect(props.onChange).not.toHaveBeenCalled();
    });

    it('keeps the combo box of a field that is on enabled', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      expect(getCombo('source.ip')).toBeEnabled();
    });

    it('disables the combo box of a field that is on when the table is disabled', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} disabled />);

      expect(getCombo('source.ip')).toBeDisabled();
    });

    it('enables the combo box when the field is turned on', () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      expect(getCombo('destination.ip')).toBeEnabled();
    });

    it('shows the excluded values of a field', () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    });

    it('adds the value exactly as typed, with its spaces, to a field that had none', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.type(getCombo('source.ip'), '  10.0.0.1  {Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        { path: 'source.ip', enabled: true, excludedValues: ['  10.0.0.1  '] },
        props.paths[1],
      ]);
    });

    it('adds a value that differs only in case from an excluded value', async () => {
      const paths = [{ path: 'user.id', enabled: true, excludedValues: ['Employee-42'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('user.id'), 'employee-42{Enter}');

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        { path: 'user.id', enabled: true, excludedValues: ['Employee-42', 'employee-42'] },
      ]);
    });

    it('keeps one pill for each value when values differ only in case', async () => {
      const paths = [
        { path: 'user.id', enabled: true, excludedValues: ['Employee-42', 'employee-42'] },
      ];
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      const { rerender } = renderWithTestingProviders(
        <ObservableTypePathsTable {...props} paths={paths} />
      );

      // React reports two children with the same key when the pills share a key.
      expect(consoleError).not.toHaveBeenCalledWith(
        expect.stringContaining('same key'),
        expect.anything(),
        expect.anything()
      );
      consoleError.mockRestore();

      expect(screen.getByText('Employee-42')).toBeInTheDocument();
      expect(screen.getByText('employee-42')).toBeInTheDocument();

      await userEvent.click(screen.getByTitle('Remove Employee-42 from selection in this group'));

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        { path: 'user.id', enabled: true, excludedValues: ['employee-42'] },
      ]);

      rerender(
        <ObservableTypePathsTable
          {...props}
          paths={[{ path: 'user.id', enabled: true, excludedValues: ['employee-42'] }]}
        />
      );

      expect(screen.queryByText('Employee-42')).not.toBeInTheDocument();
      expect(screen.getAllByText('employee-42')).toHaveLength(1);
    });

    it('does not add an empty value and shows no message', async () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('destination.ip'), '   {Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(screen.queryByText('This value is already excluded.')).not.toBeInTheDocument();
    });

    it('does not add a duplicate value and says why', async () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('destination.ip'), '127.0.0.1{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(screen.getByText('This value is already excluded.')).toBeInTheDocument();
    });

    it('does not add a value that is too long and says why', async () => {
      renderWithTestingProviders(<ObservableTypePathsTable {...props} />);

      await userEvent.click(getCombo('source.ip'));
      await userEvent.paste('a'.repeat(MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH + 1));
      await userEvent.keyboard('{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(getCombo('source.ip')).toHaveValue(
        'a'.repeat(MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH + 1)
      );
      expect(
        screen.getByText(
          `A value can have at most ${MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH} characters.`
        )
      ).toBeInTheDocument();
    });

    it('does not add a value when the field has the maximum number of values and says why', async () => {
      const excludedValues = Array.from(
        { length: MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES },
        (_, index) => `value-${index}`
      );
      const paths = [{ path: 'user.id', enabled: true, excludedValues }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('user.id'), 'one-more{Enter}');

      expect(props.onChange).not.toHaveBeenCalled();
      expect(getCombo('user.id')).toHaveValue('one-more');
      expect(
        screen.getByText(
          `Maximum number of ${MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES} excluded values reached.`
        )
      ).toBeInTheDocument();
    });

    it('clears the message when the user types again', async () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('destination.ip'), '127.0.0.1{Enter}');
      await userEvent.type(getCombo('destination.ip'), '1');

      expect(screen.queryByText('This value is already excluded.')).not.toBeInTheDocument();
    });

    it('clears the message when the user empties the input', async () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.type(getCombo('destination.ip'), '127.0.0.1');
      expect(screen.getByText('This value is already excluded.')).toBeInTheDocument();

      await userEvent.clear(getCombo('destination.ip'));

      expect(getCombo('destination.ip')).toHaveValue('');
      expect(screen.queryByText('This value is already excluded.')).not.toBeInTheDocument();
    });

    it('removes the excluded values key when the last value is removed', async () => {
      const paths = [{ path: 'destination.ip', enabled: true, excludedValues: ['127.0.0.1'] }];
      renderWithTestingProviders(<ObservableTypePathsTable {...props} paths={paths} />);

      await userEvent.click(screen.getByTitle('Remove 127.0.0.1 from selection in this group'));

      expect(props.onChange).toHaveBeenCalledWith('observable-type-ipv4', [
        { path: 'destination.ip', enabled: true },
      ]);
    });
  });
});
