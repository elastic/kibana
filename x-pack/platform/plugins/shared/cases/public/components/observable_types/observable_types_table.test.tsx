/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OBSERVABLE_TYPE_AGENT_ID } from '../../../common/constants/observables';
import { IPV4_VALUE_PATTERN } from '../../../common/observables/default_observable_types';
import { renderWithTestingProviders } from '../../common/mock';
import type { ObservableTypesTableProps } from './observable_types_table';
import { ObservableTypesTable } from './observable_types_table';
import type { ObservableTypeRow } from './observable_type_rows';
import { toObservableTypeRows } from './observable_type_rows';

const customType = { key: 'employee-id', label: 'Employee ID' };

describe('ObservableTypesTable', () => {
  const props: ObservableTypesTableProps = {
    rows: toObservableTypeRows({
      observableTypes: [customType],
      observableTypeSettings: [
        { key: 'employee-id', paths: [{ path: 'user.employee_id', enabled: true }] },
      ],
    }),
    disabled: false,
    showFields: true,
    onChangeRows: jest.fn(),
    onEditObservableType: jest.fn(),
    onDeleteObservableType: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the built-in and the custom types', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(screen.getByTestId('observable-types-list')).toBeInTheDocument();
    expect(
      screen.getByTestId(`observable-type-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).toBeInTheDocument();
    expect(screen.getByTestId('observable-type-employee-id')).toBeInTheDocument();
  });

  it('lists the extracted fields of a type', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(
      screen.getByTestId(`observable-type-fields-count-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).toHaveTextContent('agent.id');
  });

  it('shows the built-in value pattern of IPv4 and All values for a built-in type without one', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(
      screen.getByTestId('observable-type-value-pattern-observable-type-ipv4')
    ).toHaveTextContent(IPV4_VALUE_PATTERN);
    expect(
      screen.getByTestId(`observable-type-value-pattern-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).toHaveTextContent('All values');
  });

  it('shows the match pattern of a type, or All values', () => {
    renderWithTestingProviders(
      <ObservableTypesTable
        {...props}
        rows={toObservableTypeRows({
          observableTypes: [customType],
          observableTypeSettings: [{ key: 'employee-id', valuePattern: '^EMP-\\d+$' }],
        })}
      />
    );

    expect(screen.getByTestId('observable-type-value-pattern-employee-id')).toHaveTextContent(
      '^EMP-\\d+$'
    );
    expect(
      screen.getByTestId('observable-type-value-pattern-observable-type-url')
    ).toHaveTextContent('All values');
  });

  it('says that a type has no fields to extract from', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(
      screen.getByTestId('observable-type-fields-count-observable-type-url')
    ).toHaveTextContent('No fields to extract from');
  });

  it('says that extraction is off or runs for some fields', () => {
    const rows = props.rows.map((row) =>
      row.key === 'employee-id'
        ? {
            ...row,
            paths: [
              { path: 'user.employee_id', enabled: true },
              { path: 'user.badge', enabled: false },
            ],
          }
        : { ...row, paths: row.paths.map((path) => ({ ...path, enabled: false })) }
    );
    renderWithTestingProviders(<ObservableTypesTable {...props} rows={rows} />);

    expect(screen.getByTestId('observable-type-fields-count-employee-id')).toHaveTextContent(
      'user.employee_id'
    );
    expect(
      screen.getByTestId(`observable-type-fields-count-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).toHaveTextContent('Extraction is off');
    expect(screen.getByTestId('observable-type-fields-count-employee-id')).not.toHaveTextContent(
      'user.badge'
    );
  });

  it('shows the first 3 extracted fields and the number of the others', () => {
    const rows = props.rows.map((row) =>
      row.key === 'employee-id'
        ? {
            ...row,
            paths: ['a.one', 'a.two', 'a.three', 'a.four', 'a.five'].map((path) => ({
              path,
              enabled: true,
            })),
          }
        : row
    );
    renderWithTestingProviders(<ObservableTypesTable {...props} rows={rows} />);

    expect(screen.getByTestId('observable-type-fields-count-employee-id')).toHaveTextContent(
      'a.one, a.two, a.three +2 more'
    );
  });

  it('lists all extracted fields in a tooltip when some are hidden', async () => {
    const rows = props.rows.map((row) =>
      row.key === 'employee-id'
        ? {
            ...row,
            paths: ['a.one', 'a.two', 'a.three', 'a.four'].map((path) => ({
              path,
              enabled: true,
            })),
          }
        : row
    );
    renderWithTestingProviders(<ObservableTypesTable {...props} rows={rows} />);

    await userEvent.hover(screen.getByTestId('observable-type-fields-count-employee-id'));

    expect(
      await screen.findByTestId('observable-type-fields-tooltip-employee-id')
    ).toHaveTextContent('a.onea.twoa.threea.four');
  });

  it('shows no tooltip when all extracted fields are visible', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.hover(screen.getByTestId('observable-type-fields-count-employee-id'));

    expect(
      screen.queryByTestId('observable-type-fields-tooltip-employee-id')
    ).not.toBeInTheDocument();
  });

  it('shows the fields of a type when the user expands the row', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(screen.queryByTestId('observable-type-path-name')).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    );

    expect(screen.getByTestId('observable-type-path-name')).toHaveTextContent('agent.id');
  });

  it('hides the fields again when the user collapses the row', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);
    const expander = screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`);

    await userEvent.click(expander);
    await userEvent.click(expander);

    expect(screen.queryByTestId('observable-type-path-name')).not.toBeInTheDocument();
  });

  it('returns all rows with the changed field when the user turns a field off', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.click(
      screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    );
    await userEvent.click(
      screen.getByTestId(`observable-type-path-switch-${OBSERVABLE_TYPE_AGENT_ID.key}-agent.id`)
    );

    const [[rows]] = (props.onChangeRows as jest.Mock).mock.calls;
    expect(rows).toHaveLength(props.rows.length);
    expect(
      rows.find(({ key }: { key: string }) => key === OBSERVABLE_TYPE_AGENT_ID.key).paths
    ).toEqual([{ path: 'agent.id', enabled: false }]);
  });

  it('has no edit or delete action for a built-in type', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    expect(
      screen.queryByTestId(`${OBSERVABLE_TYPE_AGENT_ID.key}-observable-type-delete`)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`${OBSERVABLE_TYPE_AGENT_ID.key}-observable-type-edit`)
    ).not.toBeInTheDocument();
  });

  describe('Delete', () => {
    it('asks for a confirmation before it deletes a custom type', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} />);

      await userEvent.click(screen.getByTestId('employee-id-observable-type-delete'));

      expect(screen.getByTestId('confirm-delete-modal')).toBeInTheDocument();
      expect(props.onDeleteObservableType).not.toHaveBeenCalled();
    });

    it('calls onDeleteObservableType when the user confirms', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} />);

      await userEvent.click(screen.getByTestId('employee-id-observable-type-delete'));
      await userEvent.click(within(screen.getByTestId('confirm-delete-modal')).getByText('Delete'));

      expect(screen.queryByTestId('confirm-delete-modal')).not.toBeInTheDocument();
      expect(props.onDeleteObservableType).toHaveBeenCalledWith('employee-id');
    });

    it('does not call onDeleteObservableType when the user cancels', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} />);

      await userEvent.click(screen.getByTestId('employee-id-observable-type-delete'));
      await userEvent.click(screen.getByText('Cancel'));

      expect(screen.queryByTestId('confirm-delete-modal')).not.toBeInTheDocument();
      expect(props.onDeleteObservableType).not.toHaveBeenCalled();
    });
  });

  it('calls onEditObservableType for a custom type', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.click(screen.getByTestId('employee-id-observable-type-edit'));

    expect(props.onEditObservableType).toHaveBeenCalledWith('employee-id');
  });

  it('shows no delete button for a default field of a built-in type', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.click(
      screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    );

    expect(
      screen.queryByTestId(`observable-type-path-remove-${OBSERVABLE_TYPE_AGENT_ID.key}-agent.id`)
    ).not.toBeInTheDocument();
  });

  it('adds a field to a built-in type and keeps the other rows', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.click(
      screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    );
    await userEvent.type(
      within(
        screen.getByTestId(`observable-type-path-input-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      ).getByRole('combobox'),
      'host.id{Enter}'
    );

    const [[rows]] = (props.onChangeRows as jest.Mock).mock.calls;
    expect(rows).toHaveLength(props.rows.length);
    expect(
      rows.find(({ key }: { key: string }) => key === OBSERVABLE_TYPE_AGENT_ID.key).paths
    ).toEqual([
      { path: 'agent.id', enabled: true },
      { path: 'host.id', enabled: true },
    ]);
  });

  it('deletes a field of a custom type', async () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} />);

    await userEvent.click(screen.getByTestId('observable-type-expand-employee-id'));
    await userEvent.click(
      screen.getByTestId('observable-type-path-remove-employee-id-user.employee_id')
    );

    const [[rows]] = (props.onChangeRows as jest.Mock).mock.calls;
    expect(rows.find(({ key }: { key: string }) => key === 'employee-id').paths).toEqual([]);
  });

  describe('reset to defaults', () => {
    const changedRows = (): ObservableTypeRow[] =>
      toObservableTypeRows({
        observableTypes: props.rows.filter(({ isBuiltin }) => !isBuiltin),
        observableTypeSettings: [
          {
            key: OBSERVABLE_TYPE_AGENT_ID.key,
            paths: [
              { path: 'agent.id', enabled: false },
              { path: 'host.id', enabled: true },
            ],
          },
        ],
      });

    it('shows no reset button for a type with the default fields', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} />);

      await userEvent.click(
        screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      );

      expect(
        screen.queryByTestId(`observable-type-reset-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      ).not.toBeInTheDocument();
    });

    it('shows no reset button for a custom type', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} rows={changedRows()} />);

      await userEvent.click(screen.getByTestId('observable-type-expand-employee-id'));

      expect(screen.queryByTestId('observable-type-reset-employee-id')).not.toBeInTheDocument();
    });

    it('restores the default fields after the user confirms', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} rows={changedRows()} />);

      await userEvent.click(
        screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      );
      await userEvent.click(
        screen.getByTestId(`observable-type-reset-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      );
      await userEvent.click(screen.getByText('Reset'));

      const [[rows]] = (props.onChangeRows as jest.Mock).mock.calls;
      expect(
        rows.find(({ key }: { key: string }) => key === OBSERVABLE_TYPE_AGENT_ID.key).paths
      ).toEqual([{ path: 'agent.id', enabled: true }]);
    });

    it('keeps the fields when the user cancels', async () => {
      renderWithTestingProviders(<ObservableTypesTable {...props} rows={changedRows()} />);

      await userEvent.click(
        screen.getByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      );
      await userEvent.click(
        screen.getByTestId(`observable-type-reset-${OBSERVABLE_TYPE_AGENT_ID.key}`)
      );
      await userEvent.click(screen.getByText('Cancel'));

      expect(props.onChangeRows).not.toHaveBeenCalled();
      expect(screen.queryByTestId('confirm-reset-modal')).not.toBeInTheDocument();
    });
  });

  it('shows the match pattern column when showFields is true', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} showFields />);

    expect(screen.getByText('Match pattern')).toBeInTheDocument();
    expect(screen.getByTestId('observable-type-value-pattern-employee-id')).toBeInTheDocument();
  });

  it('hides the value pattern column when showFields is false', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} showFields={false} />);

    expect(screen.queryByText('Match pattern')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('observable-type-value-pattern-employee-id')
    ).not.toBeInTheDocument();
  });

  it('shows no expander and no extraction status when showFields is false', () => {
    renderWithTestingProviders(<ObservableTypesTable {...props} showFields={false} />);

    expect(
      screen.queryByTestId(`observable-type-expand-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId(`observable-type-fields-count-${OBSERVABLE_TYPE_AGENT_ID.key}`)
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('employee-id-observable-type-edit')).toBeInTheDocument();
  });

  it('expands a custom type with the key __proto__', async () => {
    const rows = toObservableTypeRows({
      observableTypes: [{ key: '__proto__', label: 'Proto' }],
      observableTypeSettings: [{ key: '__proto__', paths: [{ path: 'user.id', enabled: true }] }],
    });
    renderWithTestingProviders(<ObservableTypesTable {...props} rows={rows} />);

    await userEvent.click(screen.getByTestId('observable-type-expand-__proto__'));

    const expandedPaths = within(screen.getByTestId('observable-types-list')).getAllByTestId(
      'observable-type-path-name'
    );
    expect(expandedPaths.map(({ textContent }) => textContent)).toContain('user.id');
  });
});
