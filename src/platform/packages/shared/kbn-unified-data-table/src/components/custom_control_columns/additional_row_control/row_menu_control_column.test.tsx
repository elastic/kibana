/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { RowMenuControlCell } from './row_menu_control_column';
import { createAvailableControlsGetter } from './row_control_column';
import {
  dataTableContextMock,
  dataTableContextRowsMock,
} from '../../../../__mocks__/table_context';
import { mockRowAdditionalLeadingControls } from '../../../../__mocks__/external_control_columns';
import { UnifiedDataTableContext } from '../../../table_context';
import userEvent from '@testing-library/user-event';

describe('RowMenuControlCell', () => {
  const contextMock = {
    ...dataTableContextMock,
  };

  it('should render the component', async () => {
    const mockClick = jest.fn();
    const props = {
      id: 'test_row_menu_control',
      render: jest.fn((Control, rowProps) => (
        <Control
          label={`test-${rowProps.rowIndex}`}
          tooltipContent={`test-${rowProps.rowIndex}`}
          iconType="heart"
          onClick={mockClick}
        />
      )),
    };
    const getAvailableControls = createAvailableControlsGetter([
      props,
      mockRowAdditionalLeadingControls[0],
      mockRowAdditionalLeadingControls[1],
    ]);
    render(
      <UnifiedDataTableContext.Provider value={contextMock}>
        <RowMenuControlCell
          getAvailableControls={getAvailableControls}
          rowIndex={1}
          setCellProps={jest.fn()}
          columnId={props.id}
          colIndex={0}
          isDetails={false}
          isExpandable={false}
          isExpanded={false}
        />
      </UnifiedDataTableContext.Provider>
    );
    const menuButton = screen.getByTestId(
      'unifiedDataTable_additionalRowControl_test_row_menu_controlMenu'
    );
    expect(menuButton).toBeInTheDocument();

    await userEvent.click(menuButton);

    expect(screen.getByTestId('exampleRowControl-chartBarVerticalStack')).toBeInTheDocument();
    expect(screen.getByTestId('exampleRowControl-heart')).toBeInTheDocument();

    const button = screen.getByTestId('unifiedDataTable_rowMenu_test_row_menu_control');
    expect(button).toBeInTheDocument();

    await userEvent.click(button);

    expect(mockClick).toHaveBeenCalledWith({ record: contextMock.getRowByIndex(1), rowIndex: 1 });
  });

  it('closes the menu when a different record moves into the row', async () => {
    const getAvailableControls = createAvailableControlsGetter(mockRowAdditionalLeadingControls);
    const renderWithContext = (context: typeof contextMock) => (
      <UnifiedDataTableContext.Provider value={context}>
        <RowMenuControlCell
          getAvailableControls={getAvailableControls}
          rowIndex={1}
          setCellProps={jest.fn()}
          columnId="test_row_menu_control"
          colIndex={0}
          isDetails={false}
          isExpandable={false}
          isExpanded={false}
        />
      </UnifiedDataTableContext.Provider>
    );
    const { rerender } = render(renderWithContext(contextMock));

    await userEvent.click(
      screen.getByTestId('unifiedDataTable_additionalRowControl_test_row_menu_controlMenu')
    );
    expect(screen.getByTestId('exampleRowControl-heart')).toBeInTheDocument();

    rerender(renderWithContext(contextMock));
    expect(screen.getByTestId('exampleRowControl-heart')).toBeInTheDocument();

    rerender(
      renderWithContext({
        ...contextMock,
        getRowByIndex: (index: number) => contextMock.getRowByIndex(index === 1 ? 2 : index),
      })
    );
    await waitFor(() => {
      expect(screen.queryByTestId('exampleRowControl-heart')).not.toBeInTheDocument();
    });
  });
});

describe('createAvailableControlsGetter', () => {
  it('re-evaluates availability when a record moves to another row', () => {
    const isAvailable = jest.fn(({ rowIndex }: { rowIndex: number }) => rowIndex === 0);
    const getAvailableControls = createAvailableControlsGetter([
      { ...mockRowAdditionalLeadingControls[0], isAvailable },
    ]);
    const [record] = dataTableContextRowsMock;

    expect(getAvailableControls({ record, rowIndex: 0 })).toHaveLength(1);
    expect(getAvailableControls({ record, rowIndex: 0 })).toHaveLength(1);
    expect(isAvailable).toHaveBeenCalledTimes(1);

    expect(getAvailableControls({ record, rowIndex: 1 })).toHaveLength(0);
    expect(isAvailable).toHaveBeenCalledTimes(2);
  });
});
