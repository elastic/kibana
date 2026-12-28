/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext, useImperativeHandle, useMemo, useRef } from 'react';
import useLatest from 'react-use/lib/useLatest';
import { css } from '@emotion/react';
import {
  EuiTablePagination,
  type EuiDataGridPaginationProps,
  type EuiDataGridStyle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  createDataGridColumnHelper,
  DataGrid,
  type DataGridCellRenderContext,
  type DataGridControlColumn,
} from '@kbn/discover-data-grid';
import {
  getDataViewFieldFromDataSource,
  MAX_RENDERED_FIELD_VALUE_LENGTH,
  tryPrettyPrintJsonBlocks,
} from '@kbn/discover-utils';
import { formatFieldValueReact } from '@kbn/discover-utils/components';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { UseDataGridColumnsCellActionsProps } from '@kbn/cell-actions';
import { UnifiedDataTableContext } from '../../table_context';
import type { UnifiedDataTableSettings } from '../../types';
import { SOURCE_COLUMN } from '../../utils/columns';
import { CELL_CLASS } from '../../utils/get_render_cell_value';
import {
  deserializeHeaderRowHeight,
  getColumnHeader,
  OPEN_DETAILS,
  SELECT_ROW,
} from '../data_table_columns';
import { DocumentSelectionCheckbox } from '../data_table_document_selection';
import { DocumentExpandButton } from '../data_table_expand_button';
import type { UnifiedDataTableProps } from '../data_table';
import { SourceDocument } from '../source_document';
import {
  SourceDocumentJsonMode,
  type SourceDocumentJsonModeProps,
} from '../source_document_json_mode';
import { SourcePopoverContent } from '../source_popover_content';
import { CustomCell } from './custom_cell';
import { useDefaultCellActions } from './use_default_cell_actions';
import { useTriggerActions } from './use_trigger_actions';

const columnHelper = createDataGridColumnHelper<DataTableRecord>();
const getDocumentId = (row: DataTableRecord) => row.id;
const container = css({ display: 'flex', flexDirection: 'column', height: '100%' });

// ES|QL can return multiple results for one document. Reserve every document ID before
// assigning suffixes in source order so sorting, filtering and paging keep the same keys.
const createGetRowId = (sourceRows: DataTableRecord[]) => {
  const nextSuffix = new Map<string, number>();
  for (const { id } of sourceRows) {
    nextSuffix.set(id, 0);
  }
  if (nextSuffix.size === sourceRows.length) {
    return getDocumentId;
  }

  const duplicateIds = new Map<DataTableRecord, string>();
  for (const row of sourceRows) {
    let suffix = nextSuffix.get(row.id) ?? 0;
    if (suffix > 0) {
      while (nextSuffix.has(`${row.id}:${suffix}`)) {
        suffix++;
      }
      duplicateIds.set(row, `${row.id}:${suffix}`);
    }
    nextSuffix.set(row.id, suffix + 1);
  }
  return (row: DataTableRecord) => duplicateIds.get(row) ?? row.id;
};

// The grid gives its close callback to the renderer, while filter actions run in the footer.
const CellDetails = ({
  closeRef,
  closePopover,
  children,
}: {
  closeRef: React.RefObject<() => void>;
  closePopover: () => void;
  children: React.ReactNode;
}) => {
  useImperativeHandle(closeRef, () => closePopover, [closePopover]);
  return <>{children}</>;
};

interface DiscoverDataGridProps
  extends
    Pick<
      UnifiedDataTableProps,
      | 'cellActionsTriggerId'
      | 'cellActionsMetadata'
      | 'cellActionsHandling'
      | 'visibleCellActions'
      | 'externalCustomRenderers'
      | 'customGridColumnsConfiguration'
      | 'showColumnTokens'
    >,
    Pick<
      SourceDocumentJsonModeProps,
      'selectedColumns' | 'shouldShowFieldHandler' | 'jsonModeSettings'
    > {
  headerRowHeightLines: number;
  sortedColumns?: Array<{ id: string }>;
  maxDocFieldsDisplayed: number;
  gridStyle: Pick<EuiDataGridStyle, 'cellPadding' | 'fontSize'>;
  rowLineHeight?: string;
  isCompressed: boolean;
  sourceRows: DataTableRecord[];
  displayedRows: DataTableRecord[];
  visibleColumns: string[];
  settings?: UnifiedDataTableSettings;
  services: Pick<
    UnifiedDataTableProps['services'],
    'fieldFormats' | 'toastNotifications' | 'uiActions'
  >;
  getCellValue: UseDataGridColumnsCellActionsProps['getCellValue'];
  isInteractive: boolean;
  showSelection: boolean;
  showExpand: boolean;
  pagination?: Required<EuiDataGridPaginationProps>;
  pageCount: number;
}

export const DiscoverDataGrid = ({
  sourceRows,
  displayedRows,
  visibleColumns,
  selectedColumns,
  shouldShowFieldHandler,
  maxDocFieldsDisplayed,
  jsonModeSettings,
  settings,
  services,
  cellActionsTriggerId,
  cellActionsMetadata,
  cellActionsHandling,
  visibleCellActions,
  externalCustomRenderers,
  customGridColumnsConfiguration,
  headerRowHeightLines,
  showColumnTokens,
  sortedColumns,
  gridStyle: { cellPadding = 's', fontSize = 's' },
  rowLineHeight,
  isCompressed,
  getCellValue,
  isInteractive,
  showSelection,
  showExpand,
  pagination,
  pageCount,
}: DiscoverDataGridProps) => {
  const {
    dataSource,
    dataView,
    documentsDisplayMode = 'table',
    selectedDocsState,
    valueToStringConverter,
  } = useContext(UnifiedDataTableContext);

  const getRowId = useMemo(() => createGetRowId(sourceRows), [sourceRows]);

  // The grid's display indexes are page-relative. UDT's copy and row controls use absolute indexes.
  const offset = pagination ? pagination.pageIndex * pagination.pageSize : 0;
  const pageSize = pagination?.pageSize;
  const pageRows = useMemo(
    () => (pageSize === undefined ? displayedRows : displayedRows.slice(offset, offset + pageSize)),
    [displayedRows, offset, pageSize]
  );

  const { fieldFormats, uiActions, toastNotifications } = services;
  const fields = useMemo(
    () =>
      visibleColumns.map((fieldName) =>
        getDataViewFieldFromDataSource({ dataView, dataSource, fieldName })
      ),
    [dataView, dataSource, visibleColumns]
  );
  const allowActions = isInteractive && documentsDisplayMode !== 'json';
  const closeDetailsRef = useRef<() => void>(null);
  const getDefaultActions = useDefaultCellActions(services, closeDetailsRef);
  const triggerActions = useTriggerActions({
    fields,
    triggerId: allowActions ? cellActionsTriggerId : undefined,
    metadata: cellActionsMetadata,
    uiActions,
    toastNotifications,
  });

  // Read the latest selection without rebuilding the grid columns on every toggle.
  const selectionRef = useLatest(selectedDocsState);
  const controls = useMemo(() => {
    const result: Array<DataGridControlColumn<DataTableRecord>> = [];
    if (showSelection) {
      result.push({
        id: SELECT_ROW,
        ariaLabel: i18n.translate('unifiedDataTable.selectColumnHeader', {
          defaultMessage: 'Select column',
        }),
        width: 32,
        renderCell: ({ row, displayIndex }) => (
          <DocumentSelectionCheckbox record={row} rowIndex={offset + displayIndex} />
        ),
        onActivate: ({ row, displayIndex }) => {
          const { isDocSelected, toggleDocSelection } = selectionRef.current;
          const wasSelected = isDocSelected(row.id);
          toggleDocSelection(row.id);

          const values = { rowNumber: offset + displayIndex + 1 };
          return wasSelected
            ? i18n.translate('unifiedDataTable.grid.documentDeselected', {
                defaultMessage: 'Document {rowNumber} deselected.',
                values,
              })
            : i18n.translate('unifiedDataTable.grid.documentSelected', {
                defaultMessage: 'Document {rowNumber} selected.',
                values,
              });
        },
      });
    }
    if (showExpand) {
      result.push({
        id: OPEN_DETAILS,
        ariaLabel: i18n.translate('unifiedDataTable.grid.documentDetailsHeader', {
          defaultMessage: 'Document details',
        }),
        width: 32,
        renderCell: ({ row, displayIndex }) => (
          <DocumentExpandButton record={row} rowNumber={offset + displayIndex + 1} />
        ),
      });
    }
    return result;
  }, [showSelection, showExpand, offset, selectionRef]);

  const columns = useMemo(
    () =>
      visibleColumns.map((columnId, columnIndex) => {
        const field = fields[columnIndex];
        const registered = triggerActions?.[columnIndex];
        const columnSettings = settings?.columns?.[columnId];
        const renderer =
          externalCustomRenderers && Object.hasOwn(externalCustomRenderers, columnId)
            ? externalCustomRenderers[columnId]
            : undefined;
        const headerRowHeight = deserializeHeaderRowHeight(headerRowHeightLines);
        const { display, displayAsText } = getColumnHeader({
          columnName: columnId,
          columnDisplay: columnSettings?.display,
          dataView,
          dataViewField: field,
          dataSource,
          documentsDisplayMode,
          isInteractive,
          showColumnTokens,
          headerRowHeight,
          sortedColumns,
        });
        const configure =
          documentsDisplayMode !== 'json' &&
          customGridColumnsConfiguration &&
          Object.hasOwn(customGridColumnsConfiguration, columnId)
            ? customGridColumnsConfiguration[columnId]
            : undefined;
        const configured = configure?.({
          column: {
            id: columnId,
            display,
            displayAsText,
            initialWidth: columnSettings?.width,
            isResizable: isInteractive,
            visibleCellActions,
          },
          headerRowHeight,
        });
        const width = configured?.initialWidth ?? columnSettings?.width;
        const visibleActions = configured?.visibleCellActions ?? visibleCellActions;
        const isExpandable =
          allowActions &&
          (configured?.isExpandable ?? (visibleActions !== undefined || Boolean(renderer)));
        // Profiles can clear actions without supplying EUI action components to the new grid.
        const hasActions = allowActions && configured?.cellActions?.length !== 0;
        const renderValue = (
          {
            row,
            value,
            displayIndex,
            isExpanded,
            closePopover,
          }: DataGridCellRenderContext<DataTableRecord, unknown>,
          isDetails: boolean
        ) => {
          if (columnId === SOURCE_COLUMN && documentsDisplayMode === 'json') {
            return (
              <SourceDocumentJsonMode
                row={row}
                dataView={dataView}
                dataSource={dataSource}
                shouldShowFieldHandler={shouldShowFieldHandler}
                fieldFormats={fieldFormats}
                jsonModeSettings={jsonModeSettings}
                selectedColumns={selectedColumns}
              />
            );
          }

          const cellRef = isDetails ? undefined : registered?.getCellRef(row);
          if (renderer) {
            return (
              <CustomCell
                renderer={renderer}
                cellRef={cellRef}
                row={row}
                rowIndex={offset + displayIndex}
                columnId={columnId}
                colIndex={controls.length + columnIndex}
                isDetails={isDetails}
                isExpanded={isExpanded}
                closePopover={closePopover}
                isExpandable={isExpandable}
                isCompressed={isCompressed}
                dataView={dataView}
                dataSource={dataSource}
                fieldFormats={fieldFormats}
              />
            );
          }
          const useTopLevelObjectColumns = Boolean(
            columnId !== SOURCE_COLUMN &&
            value === undefined &&
            !field &&
            row.raw.fields &&
            !Object.hasOwn(row.raw.fields, columnId)
          );
          if (columnId === SOURCE_COLUMN || useTopLevelObjectColumns) {
            if (isDetails) {
              return (
                <SourcePopoverContent
                  row={row}
                  columnId={columnId}
                  useTopLevelObjectColumns={useTopLevelObjectColumns}
                  width="100%"
                />
              );
            }
            const summary = (
              <SourceDocument
                row={row}
                columnId={columnId}
                dataView={dataView}
                dataSource={dataSource}
                fieldFormats={fieldFormats}
                shouldShowFieldHandler={shouldShowFieldHandler}
                maxEntries={maxDocFieldsDisplayed}
                isCompressed={isCompressed}
                isInteractive={isInteractive}
                useTopLevelObjectColumns={useTopLevelObjectColumns}
              />
            );
            return cellRef ? <span ref={cellRef}>{summary}</span> : summary;
          }

          const content = formatFieldValueReact({
            value:
              isDetails && field?.type === 'string' && typeof value === 'string'
                ? (tryPrettyPrintJsonBlocks(value) ?? value)
                : value,
            hit: row.raw,
            fieldFormats,
            dataView,
            field,
            options: { isInteractive },
            maxDisplayLength: isDetails ? undefined : MAX_RENDERED_FIELD_VALUE_LENGTH,
          });
          return isDetails ? (
            <div css={{ whiteSpace: 'pre-wrap' }}>{content}</div>
          ) : (
            <span className={CELL_CLASS} ref={cellRef}>
              {content}
            </span>
          );
        };
        return columnHelper.accessor({
          // A field can have the same name as a control column.
          id: `field:${columnId}`,
          header: configured?.display ?? configured?.displayAsText ?? display ?? displayAsText,
          sizing: {
            defaultWidth: width,
            grow: width ? 0 : 1,
            resizable: isInteractive && configured?.isResizable !== false,
          },
          getValue: (row) => row.flattened[columnId],
          getTextValue: ({ displayIndex }) =>
            valueToStringConverter(offset + displayIndex, columnId).formattedString,
          getActions: hasActions
            ? ({ row, displayIndex }) => {
                const rowIndex = offset + displayIndex;
                const extra = registered?.getActions(row, getCellValue(columnId, rowIndex));
                if (extra && cellActionsHandling === 'replace') {
                  return extra;
                }
                const defaults = getDefaultActions(columnId, field, row, rowIndex);
                return extra ? [...defaults, ...extra] : defaults;
              }
            : undefined,
          visibleActions,
          // The grid only limits inline actions when the rest are available in cell details.
          renderDetails: isExpandable
            ? (context) => (
                <CellDetails closeRef={closeDetailsRef} closePopover={context.closePopover}>
                  {renderValue(context, true)}
                </CellDetails>
              )
            : undefined,
          renderCell: (context) => renderValue(context, false),
        });
      }),
    [
      visibleColumns,
      selectedColumns,
      shouldShowFieldHandler,
      maxDocFieldsDisplayed,
      jsonModeSettings,
      dataView,
      dataSource,
      controls.length,
      externalCustomRenderers,
      customGridColumnsConfiguration,
      headerRowHeightLines,
      showColumnTokens,
      sortedColumns,
      isCompressed,
      fields,
      allowActions,
      cellActionsHandling,
      visibleCellActions,
      getCellValue,
      getDefaultActions,
      triggerActions,
      settings,
      documentsDisplayMode,
      offset,
      valueToStringConverter,
      fieldFormats,
      isInteractive,
    ]
  );

  return (
    <div css={container}>
      <DataGrid
        ariaLabel={i18n.translate('unifiedDataTable.grid.documents', {
          defaultMessage: 'Documents',
        })}
        data-test-subj="unifiedDataTableDiscoverGrid"
        density={{ cellPadding, fontSize: fontSize === 'l' ? 'm' : fontSize }}
        css={{
          '[role="gridcell"]': {
            lineHeight: rowLineHeight,
            // Keep the minimum cell height and row controls aligned with the first line.
            '--kbn-data-grid-line-height': '1lh',
          },
        }}
        columns={columns}
        leadingControlColumns={controls}
        rows={pageRows}
        getRowId={getRowId}
      />
      {pagination && (
        <EuiTablePagination
          activePage={pagination.pageIndex}
          pageCount={pageCount}
          itemsPerPage={pagination.pageSize}
          itemsPerPageOptions={pagination.pageSizeOptions}
          showPerPageOptions={pagination.pageSizeOptions.length > 0}
          onChangePage={pagination.onChangePage}
          onChangeItemsPerPage={pagination.onChangeItemsPerPage}
        />
      )}
    </div>
  );
};
