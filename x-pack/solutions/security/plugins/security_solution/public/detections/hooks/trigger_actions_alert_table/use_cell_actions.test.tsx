/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMockStore, mockGlobalState, TestProviders } from '../../../common/mock';
import { TableId } from '@kbn/securitysolution-data-table';
import { useCellActionsOptions } from './use_cell_actions';
import { columns as mockColumns, alerts as mockAlerts } from './mock/data';
import type {
  EuiDataGridColumn,
  EuiDataGridColumnCellAction,
  EuiDataGridColumnCellActionProps,
  EuiDataGridRefProps,
} from '@elastic/eui';
import { EuiButtonEmpty } from '@elastic/eui';
import { render, screen, waitFor, renderHook } from '@testing-library/react';
import type { ComponentProps, JSXElementConstructor, PropsWithChildren } from 'react';
import React from 'react';
import type { Alert } from '@kbn/alerting-types';
import { makeAction } from '../../../common/components/cell_actions/mocks';
import { useDataGridColumnsSecurityCellActions } from '../../../common/components/cell_actions';
import { VIEW_SELECTION } from '../../../../common/constants';

// Keeps the real implementation, but lets the tests read the `getCellValue` the hook is given
jest.mock('../../../common/components/cell_actions', () => {
  const actual = jest.requireActual('../../../common/components/cell_actions');
  return {
    ...actual,
    useDataGridColumnsSecurityCellActions: jest.fn(actual.useDataGridColumnsSecurityCellActions),
  };
});

const mockUseDataGridColumnsSecurityCellActions =
  useDataGridColumnsSecurityCellActions as unknown as jest.Mock;

const mockDataGridRef: {
  current: EuiDataGridRefProps;
} = {
  current: {
    closeCellPopover: jest.fn(),
    setIsFullScreen: jest.fn(),
    setFocusedCell: jest.fn(),
    openCellPopover: jest.fn(),
  },
};

const renderCellAction = (
  columnCellAction: EuiDataGridColumnCellAction,
  props: Partial<EuiDataGridColumnCellActionProps> = {}
) => {
  const CellActions = columnCellAction as JSXElementConstructor<EuiDataGridColumnCellActionProps>;
  return render(
    <CellActions
      Component={EuiButtonEmpty}
      colIndex={0}
      rowIndex={0}
      columnId={''}
      isExpanded={false}
      {...props}
    />
  );
};

const compatibleActions = [makeAction('action1')];

const withCustomPropsAndCellActions = (props: ComponentProps<typeof TestProviders>) => {
  const TestProviderWithCustomProps = (_props: PropsWithChildren<Record<string, unknown>>) => (
    <TestProviders {...props}> {_props.children}</TestProviders>
  );
  TestProviderWithCustomProps.displayName = 'TestProviderWithCustomProps';
  return TestProviderWithCustomProps;
};

const TestProviderWithActions = withCustomPropsAndCellActions({ cellActions: compatibleActions });

const mockedStateWithEventRenderedView: typeof mockGlobalState = {
  ...mockGlobalState,
  dataTable: {
    ...mockGlobalState.dataTable,
    tableById: {
      ...mockGlobalState.dataTable.tableById,
      [TableId.test]: {
        ...mockGlobalState.dataTable.tableById[TableId.test],
        viewMode: VIEW_SELECTION.eventRenderedView,
      },
    },
  },
};

const TestProviderWithCustomStateAndActions = withCustomPropsAndCellActions({
  cellActions: compatibleActions,
  store: createMockStore(mockedStateWithEventRenderedView),
});

describe('getUseCellActionsHook', () => {
  it('should render cell actions correctly for gridView view', async () => {
    const { result } = renderHook(
      () =>
        useCellActionsOptions(TableId.test, {
          columns: mockColumns as unknown as EuiDataGridColumn[],
          alerts: mockAlerts,
          dataGridRef: mockDataGridRef,
          pageSize: 10,
          pageIndex: 0,
        }),
      {
        wrapper: TestProviderWithActions,
      }
    );

    await waitFor(() => {
      const cellAction = result.current.getCellActionsForColumn('host.name', 0)[0];

      renderCellAction(cellAction);

      expect(screen.getByTestId('dataGridColumnCellAction-action1')).toBeInTheDocument();
    });
  });

  it('should not render cell actions correctly for eventRendered view', async () => {
    const { result } = renderHook(
      () =>
        useCellActionsOptions(TableId.test, {
          columns: mockColumns as unknown as EuiDataGridColumn[],
          alerts: mockAlerts,
          dataGridRef: mockDataGridRef,
          pageSize: 10,
          pageIndex: 0,
        }),
      {
        wrapper: TestProviderWithCustomStateAndActions,
      }
    );

    const cellAction = result.current.getCellActionsForColumn('host.name', 0);

    await waitFor(() => expect(cellAction).toHaveLength(0));
  });

  describe('getCellValue', () => {
    const renderGetCellValue = (alerts: Alert[], { pageSize = 10, pageIndex = 0 } = {}) => {
      mockUseDataGridColumnsSecurityCellActions.mockClear();
      renderHook(
        () =>
          useCellActionsOptions(TableId.test, {
            columns: mockColumns as unknown as EuiDataGridColumn[],
            alerts,
            dataGridRef: mockDataGridRef,
            pageSize,
            pageIndex,
          }),
        { wrapper: TestProviderWithActions }
      );
      const [{ getCellValue }] = mockUseDataGridColumnsSecurityCellActions.mock.calls.at(-1);
      return getCellValue;
    };

    const alert = {
      _id: 'alert-1',
      _index: '.alerts-security.alerts-default',
      'host.name': ['host-1'],
      'kibana.alert.risk_score': 21,
      'threat.enrichments': [
        { 'matched.atomic': ['a'], 'matched.field': ['source.ip'] },
        { 'matched.atomic': ['b'], 'matched.field': ['source.ip'] },
      ],
    } as unknown as Alert;

    it('returns the values of a nested field leaf', () => {
      const getCellValue = renderGetCellValue([alert]);

      expect(getCellValue('threat.enrichments.matched.atomic', 0)).toEqual(['a', 'b']);
    });

    it('returns the values of the alert fields', () => {
      const getCellValue = renderGetCellValue([alert]);

      expect(getCellValue('host.name', 0)).toEqual(['host-1']);
      expect(getCellValue('kibana.alert.risk_score', 0)).toEqual(['21']);
      expect(getCellValue('_id', 0)).toEqual(['alert-1']);
    });

    it('returns no value for a missing field', () => {
      const getCellValue = renderGetCellValue([alert]);

      expect(getCellValue('threat.enrichments.matched.type', 0)).toEqual([]);
      expect(getCellValue('user.name', 0)).toEqual([]);
    });

    it('reads the row of the current page', () => {
      const getCellValue = renderGetCellValue([mockAlerts[0], alert], {
        pageSize: 2,
        pageIndex: 1,
      });

      expect(getCellValue('threat.enrichments.matched.atomic', 3)).toEqual(['a', 'b']);
      expect(getCellValue('threat.enrichments.matched.atomic', 4)).toEqual([]);
    });
  });
});
