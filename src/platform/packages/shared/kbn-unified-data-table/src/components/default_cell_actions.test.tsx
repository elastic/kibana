/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { EuiDataGridColumnCellActionProps } from '@elastic/eui';
import type { DataViewField } from '@kbn/data-views-plugin/public';
import React from 'react';
import userEvent from '@testing-library/user-event';
import {
  buildCellActions,
  buildSummaryColumnCellActions,
  buildCopyValueButton,
  FilterInBtn,
  FilterOutBtn,
  ReverseCategorizeBtn,
} from './default_cell_actions';
import { dataTableContextMock } from '../../__mocks__/table_context';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import { EuiButtonEmpty } from '@elastic/eui';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { screen } from '@testing-library/react';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { servicesMock } from '../../__mocks__/services';
import { UnifiedDataTableContext } from '../table_context';
import { SOURCE_COLUMN } from '../utils/columns';

const TestCellActionButton: EuiDataGridColumnCellActionProps['Component'] = EuiButtonEmpty;

const createCellActionProps = (
  props: Partial<EuiDataGridColumnCellActionProps>
): EuiDataGridColumnCellActionProps => ({
  colIndex: 0,
  columnId: 'extension',
  Component: TestCellActionButton,
  isExpanded: false,
  rowIndex: 0,
  ...props,
});

const getField = (fieldName: string): DataViewField => {
  const field = dataTableContextMock.dataView.getFieldByName(fieldName);

  if (!field) throw new Error(`Missing test field "${fieldName}"`);

  return field;
};

describe('Default cell actions ', () => {
  const execCommandMock = (global.document.execCommand = jest.fn());
  const dataGridRef = {
    current: {
      setIsFullScreen: jest.fn(),
      setFocusedCell: jest.fn(),
      openCellPopover: jest.fn(),
      closeCellPopover: jest.fn(),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const extensionField = getField('extension');
  const messageField = getField('message');
  const sourceField = getField('_source');
  const bytesField = getField('bytes');

  it('should not show cell actions for unfilterable fields', () => {
    const cellActions = buildCellActions(
      messageField,
      servicesMock.toastNotifications,
      dataTableContextMock.valueToStringConverter,
      'table'
    );

    expect(cellActions.length).toEqual(1);
    expect(
      cellActions[0](
        createCellActionProps({
          colIndex: 1,
          columnId: 'message',
        })
      )!.props['aria-label']
    ).toEqual('Copy value of message');
  });

  it('should show filter actions for filterable fields', () => {
    const cellActions = buildCellActions(
      extensionField,
      servicesMock.toastNotifications,
      dataTableContextMock.valueToStringConverter,
      'table',
      jest.fn()
    );

    expect(cellActions).toHaveLength(3);
  });

  it('should show Copy action for _source field', () => {
    const cellActions = buildCellActions(
      sourceField,
      servicesMock.toastNotifications,
      dataTableContextMock.valueToStringConverter,
      'table'
    );

    expect(
      cellActions[0](
        createCellActionProps({
          colIndex: 1,
          columnId: '_source',
        })
      )!.props['aria-label']
    ).toEqual('Copy value of _source');
  });

  it('should use the field display name in the action labels', () => {
    const cellActions = buildCellActions(
      bytesField,
      servicesMock.toastNotifications,
      dataTableContextMock.valueToStringConverter,
      'table',
      jest.fn()
    );

    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        {cellActions.map((CellAction, index) => (
          <CellAction
            key={index}
            {...createCellActionProps({ colIndex: 1, columnId: 'bytes', rowIndex: 1 })}
          />
        ))}
      </UnifiedDataTableContext.Provider>
    );

    expect(
      screen.getByRole('button', { name: 'Filter for this bytesDisplayName' })
    ).toHaveTextContent(/^Filter for$/);
    expect(
      screen.getByRole('button', { name: 'Filter out this bytesDisplayName' })
    ).toHaveTextContent(/^Filter out$/);
    expect(
      screen.getByRole('button', { name: 'Copy value of bytesDisplayName' })
    ).toHaveTextContent(/^Copy value$/);
  });

  it('keeps the EUI popover open after copying and closes it after filtering', async () => {
    execCommandMock.mockReturnValueOnce(true);
    const cellActions = buildCellActions(
      extensionField,
      servicesMock.toastNotifications,
      dataTableContextMock.valueToStringConverter,
      'table',
      dataTableContextMock.onFilter,
      dataGridRef
    );

    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        {cellActions.map((CellAction, index) => (
          <CellAction key={index} {...createCellActionProps({ rowIndex: 1, isExpanded: true })} />
        ))}
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy value of extension' }));
    expect(execCommandMock).toHaveBeenCalledWith('copy');
    expect(dataGridRef.current.closeCellPopover).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Filter for this extension' }));
    expect(dataGridRef.current.closeCellPopover).toHaveBeenCalledTimes(1);
  });

  it('triggers filter function when FilterInBtn is clicked', async () => {
    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        <FilterInBtn
          cellActionProps={{
            Component: TestCellActionButton,
            rowIndex: 1,
            colIndex: 1,
            columnId: 'extension',
            isExpanded: false,
          }}
          field={extensionField}
        />
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Filter for this extension' }));

    expect(dataTableContextMock.onFilter).toHaveBeenCalledWith(extensionField, 'jpg', '+');
  });

  it('triggers filter function when FilterInBtn is clicked for a non-provided value', async () => {
    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        <FilterInBtn
          cellActionProps={{
            colIndex: 1,
            columnId: 'extension',
            Component: TestCellActionButton,
            isExpanded: false,
            rowIndex: 0,
          }}
          field={extensionField}
        />
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Filter for this extension' }));

    expect(dataTableContextMock.onFilter).toHaveBeenCalledWith(extensionField, undefined, '+');
  });

  it('triggers filter function when FilterInBtn is clicked for an empty string value', async () => {
    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        <FilterInBtn
          cellActionProps={{
            colIndex: 1,
            columnId: 'message',
            Component: TestCellActionButton,
            isExpanded: false,
            rowIndex: 4,
          }}
          field={messageField}
        />
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Filter for this message' }));

    expect(dataTableContextMock.onFilter).toHaveBeenCalledWith(messageField, '', '+');
  });

  it('triggers filter function when FilterOutBtn is clicked', async () => {
    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        <FilterOutBtn
          cellActionProps={{
            colIndex: 1,
            columnId: 'extension',
            Component: TestCellActionButton,
            isExpanded: false,
            rowIndex: 1,
          }}
          field={extensionField}
        />
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Filter out this extension' }));

    expect(dataTableContextMock.onFilter).toHaveBeenCalledWith(extensionField, 'jpg', '-');
  });

  it('triggers clipboard copy when CopyBtn is clicked', async () => {
    execCommandMock.mockImplementationOnce(() => true);

    renderWithI18n(
      <UnifiedDataTableContext.Provider value={dataTableContextMock}>
        {buildCopyValueButton(
          createCellActionProps({
            colIndex: 1,
            columnId: 'extension',
            rowIndex: 1,
          }),
          servicesMock.toastNotifications,
          dataTableContextMock.valueToStringConverter,
          'table'
        )}
      </UnifiedDataTableContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Copy value of extension' }));

    expect(execCommandMock).toHaveBeenCalledWith('copy');
    expect(servicesMock.toastNotifications.addInfo).toHaveBeenCalledWith({
      title: 'Copied to clipboard',
    });
  });

  describe('ReverseCategorizeBtn', () => {
    it('passes the Discover openInNewTab callback in the trigger context', async () => {
      const executeTriggerActions = jest.fn();
      const onOpenInNewTab = jest.fn();
      const textField = {
        name: 'message',
        esTypes: ['text'],
      } as unknown as DataViewField;

      renderWithI18n(
        <UnifiedDataTableContext.Provider
          value={{
            ...dataTableContextMock,
            dataView: { ...dataTableContextMock.dataView, isTimeBased: () => true } as never,
            getRowByIndex: () =>
              buildDataTableRecord(
                { _index: 'i', _id: '0', _source: { message: 'hi' } },
                dataViewMock
              ),
            onOpenInNewTab,
            queryContext: {
              query: { esql: 'FROM logs-*' },
              filters: [],
              filterQuery: { language: 'kuery', query: 'host: a' },
              timeRange: { from: 'now-1h', to: 'now' },
            },
          }}
        >
          <ReverseCategorizeBtn
            cellActionProps={createCellActionProps({ columnId: 'message' })}
            field={textField}
            dataGridRef={dataGridRef}
            uiActions={
              { executeTriggerActions, hasAction: () => true } as unknown as UiActionsStart
            }
          />
        </UnifiedDataTableContext.Provider>
      );

      await userEvent.click(screen.getByTestId('reverseCategorizeButton'));

      expect(dataGridRef.current.closeCellPopover).toHaveBeenCalledTimes(1);
      expect(executeTriggerActions).toHaveBeenCalledWith(
        'REVERSE_CATEGORIZE_FIELD_TRIGGER',
        expect.objectContaining({
          field: textField,
          openInNewTab: onOpenInNewTab,
          query: { esql: 'FROM logs-*' },
          filters: [],
          filterQuery: { language: 'kuery', query: 'host: a' },
          timeRange: { from: 'now-1h', to: 'now' },
        })
      );
    });
  });

  describe('ReverseCategorizeBtn on the summary column', () => {
    const renderSummaryBtn = (messageEsTypes: string[]) => {
      const executeTriggerActions = jest.fn();
      const summaryMessageField = { name: 'message', esTypes: messageEsTypes };

      renderWithI18n(
        <UnifiedDataTableContext.Provider
          value={{
            ...dataTableContextMock,
            dataView: {
              ...dataTableContextMock.dataView,
              isTimeBased: () => true,
              fields: {
                getByName: (name: string) => (name === 'message' ? summaryMessageField : undefined),
              },
            } as never,
            getRowByIndex: () =>
              buildDataTableRecord(
                { _index: 'i', _id: '0', _source: { message: 'a log message' } },
                dataViewMock
              ),
          }}
        >
          <ReverseCategorizeBtn
            cellActionProps={createCellActionProps({ columnId: SOURCE_COLUMN })}
            uiActions={
              { executeTriggerActions, hasAction: () => true } as unknown as UiActionsStart
            }
          />
        </UnifiedDataTableContext.Provider>
      );

      return { executeTriggerActions, summaryMessageField };
    };

    it('analyses the value of the message field when it is a text field', async () => {
      const { executeTriggerActions, summaryMessageField } = renderSummaryBtn(['text']);

      await userEvent.click(screen.getByTestId('reverseCategorizeButton'));

      expect(executeTriggerActions).toHaveBeenCalledWith(
        'REVERSE_CATEGORIZE_FIELD_TRIGGER',
        expect.objectContaining({ field: summaryMessageField, fieldValue: 'a log message' })
      );
    });

    it('is not shown when the message field is not a text field', () => {
      renderSummaryBtn(['keyword']);

      expect(screen.queryByTestId('reverseCategorizeButton')).toBeNull();
    });

    it('is added to the cell actions of the summary column', () => {
      const cellActions = buildSummaryColumnCellActions(
        servicesMock.toastNotifications,
        dataTableContextMock.valueToStringConverter,
        'table',
        undefined,
        { hasAction: () => true } as unknown as UiActionsStart,
        { isTimeBased: () => true } as never
      );

      // copy value + find similar values
      expect(cellActions).toHaveLength(2);
    });
  });

  describe('when a value was ignored by Elasticsearch', () => {
    // Row 0 tripped `ignore_above` on `extension`, row 1 did not. Only row 0 should
    // lose its filter buttons: the mapping is per index, but `_ignored` is per document.
    const contextWithIgnoredValue = {
      ...dataTableContextMock,
      getRowByIndex: (index: number) =>
        buildDataTableRecord(
          index === 0
            ? {
                _index: 'i',
                _id: '0',
                _source: { extension: 'a-very-long-extension' },
                _ignored: ['extension'],
              }
            : { _index: 'i', _id: '1', _source: { extension: 'jpg' } },
          dataViewMock
        ),
    };

    const renderFilterButtons = (rowIndex: number) =>
      renderWithI18n(
        <UnifiedDataTableContext.Provider value={contextWithIgnoredValue}>
          <FilterInBtn
            cellActionProps={createCellActionProps({
              colIndex: 1,
              columnId: 'extension',
              rowIndex,
            })}
            field={extensionField}
          />
          <FilterOutBtn
            cellActionProps={createCellActionProps({
              colIndex: 1,
              columnId: 'extension',
              rowIndex,
            })}
            field={extensionField}
          />
        </UnifiedDataTableContext.Provider>
      );

    it('renders no filter buttons for the document whose value was ignored', () => {
      renderFilterButtons(0);

      expect(screen.queryByRole('button', { name: 'Filter for this extension' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Filter out this extension' })).toBeNull();
    });

    it('still renders filter buttons for a document whose value was indexed', () => {
      renderFilterButtons(1);

      expect(screen.getByRole('button', { name: 'Filter for this extension' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Filter out this extension' })).toBeInTheDocument();
    });
  });
});
