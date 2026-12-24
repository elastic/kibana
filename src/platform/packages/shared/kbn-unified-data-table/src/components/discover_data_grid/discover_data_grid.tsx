/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useContext, useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiTablePagination, type EuiDataGridPaginationProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  createDataGridColumnHelper,
  DataGrid,
  type DataGridControlColumn,
} from '@kbn/discover-data-grid';
import {
  getDataViewFieldFromDataSource,
  MAX_RENDERED_FIELD_VALUE_LENGTH,
} from '@kbn/discover-utils';
import { formatFieldValueReact } from '@kbn/discover-utils/components';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { FieldFormatsStart } from '@kbn/field-formats-plugin/public';
import { UnifiedDataTableContext } from '../../table_context';
import type { UnifiedDataTableSettings } from '../../types';
import { SOURCE_COLUMN } from '../../utils/columns';
import { CELL_CLASS } from '../../utils/get_render_cell_value';
import { getColumnDisplayName, OPEN_DETAILS, SELECT_ROW } from '../data_table_columns';
import { DocumentSelectionCheckbox } from '../data_table_document_selection';
import { DocumentExpandButton } from '../data_table_expand_button';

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

interface DiscoverDataGridProps {
  sourceRows: DataTableRecord[];
  displayedRows: DataTableRecord[];
  visibleColumns: string[];
  settings?: UnifiedDataTableSettings;
  fieldFormats: FieldFormatsStart;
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
  settings,
  fieldFormats,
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

  const columns = useMemo(
    () =>
      visibleColumns.map((columnId) => {
        const field = getDataViewFieldFromDataSource({ dataView, dataSource, fieldName: columnId });
        const columnSettings = settings?.columns?.[columnId];
        const getText = (index: number) =>
          valueToStringConverter(offset + index, columnId).formattedString;
        return columnHelper.accessor({
          // A field can have the same name as a control column.
          id: `field:${columnId}`,
          header: getColumnDisplayName(
            columnId,
            field?.displayName,
            columnSettings?.display,
            documentsDisplayMode
          ),
          sizing: {
            defaultWidth: columnSettings?.width,
            grow: columnSettings?.width ? 0 : 1,
            resizable: isInteractive,
          },
          getValue: (row) => row.flattened[columnId],
          getTextValue: ({ displayIndex }) => getText(displayIndex),
          renderCell: ({ row, value, displayIndex }) => (
            <span className={CELL_CLASS}>
              {columnId === SOURCE_COLUMN
                ? getText(displayIndex)
                : formatFieldValueReact({
                    value,
                    hit: row.raw,
                    fieldFormats,
                    dataView,
                    field,
                    options: { isInteractive },
                    maxDisplayLength: MAX_RENDERED_FIELD_VALUE_LENGTH,
                  })}
            </span>
          ),
        });
      }),
    [
      visibleColumns,
      dataView,
      dataSource,
      settings,
      documentsDisplayMode,
      offset,
      valueToStringConverter,
      fieldFormats,
      isInteractive,
    ]
  );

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
  }, [showSelection, showExpand, offset]);

  return (
    <div css={container}>
      <DataGrid
        ariaLabel={i18n.translate('unifiedDataTable.grid.documents', {
          defaultMessage: 'Documents',
        })}
        data-test-subj="unifiedDataTableDiscoverGrid"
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
