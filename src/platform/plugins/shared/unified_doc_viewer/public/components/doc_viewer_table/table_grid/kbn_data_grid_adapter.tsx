/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UseEuiTheme } from '@elastic/eui';
import { EuiIconTip, EuiSpacer } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type {
  DataGridApi,
  DataGridAppearance,
  DataGridCellAction,
  DataGridCellDensity,
  DataGridControlColumn,
} from '@kbn/discover-data-grid';
import { createDataGridColumnHelper, DATA_GRID_REVEAL, DataGrid } from '@kbn/discover-data-grid';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { cellActionIcons } from './cell_action_icons';
import type { TableGridCellAction, TableGridCellAddress, TableGridModel } from './model';

// The legacy renderer's `cellPadding: 'm'` and `fontSize: 's'`.
const DOC_VIEWER_DENSITY: DataGridCellDensity = { cellPadding: 'm', fontSize: 's' };

const toDataGridCellAction = ({
  id,
  label,
  icon,
  dataTestSubj,
  onExecute,
}: TableGridCellAction): DataGridCellAction => ({
  id,
  label,
  icon: cellActionIcons[icon],
  'data-test-subj': dataTestSubj,
  onExecute,
});

export interface KbnDataGridAdapterProps<TRow extends object> {
  model: TableGridModel<TRow>;
}

/**
 * Renders the neutral fields table model with `@kbn/discover-data-grid`.
 */
export const KbnDataGridAdapter = <TRow extends object>({
  model,
}: KbnDataGridAdapterProps<TRow>) => {
  const {
    ariaLabel,
    columns: modelColumns,
    leadingControlColumns: modelControlColumns,
    getRowId,
    rows,
    appearance: { border, stripes, rowHover, header },
    headerVisibility,
    scroll: { initialAnchor, onAnchorChange },
  } = model;
  const styles = useMemoCss(componentStyles);
  const apiRef = useRef<DataGridApi | null>(null);
  // The cell a control asked to focus once its rows change, such as the pin cell of a field pinned
  // with the keyboard.
  const pendingFocusRef = useRef<TableGridCellAddress | null>(null);
  const requestFocus = useCallback((address: TableGridCellAddress) => {
    pendingFocusRef.current = address;
  }, []);

  // Focus moves to the requested cell once the reordered rows render, which scrolls it into view. A
  // request for a row the change removed is dropped: the grid keeps focus on the row now at its
  // position.
  useLayoutEffect(() => {
    const address = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (address && rows.some((row) => getRowId(row) === address.rowId)) {
      void apiRef.current?.focusCell(address);
    }
  }, [getRowId, rows]);

  const leadingControlColumns = useMemo(
    () =>
      modelControlColumns.map(
        ({ id, label, width, renderCell, onActivate }): DataGridControlColumn<TRow> => ({
          id,
          ariaLabel: label,
          // Decorative, as the grid names the header with `ariaLabel`. The icon has no tab stop, so
          // its tooltip opens on hover only.
          header: <EuiIconTip type="info" content={label} iconProps={{ tabIndex: undefined }} />,
          width,
          renderCell: ({ row, rowId, columnId }) => (
            <div css={styles.controlContent}>
              {renderCell({ row, rowId, columnId, requestFocus })}
            </div>
          ),
          onActivate:
            onActivate &&
            (({ row, rowId, columnId }) => onActivate({ row, rowId, columnId, requestFocus })),
        })
      ),
    [modelControlColumns, requestFocus, styles.controlContent]
  );
  const columns = useMemo(() => {
    const columnHelper = createDataGridColumnHelper<TRow>();

    return modelColumns.map(
      ({
        id,
        label,
        sizing,
        rowHeader,
        renderCell,
        getTextValue,
        actions,
        visibleCellActions,
        renderDetails,
        getDetailsWarning,
      }) =>
        columnHelper.accessor({
          id,
          header: label,
          sizing,
          rowHeader,
          getValue: (row) => row,
          getTextValue: ({ row, rowId, columnId }) => getTextValue({ row, rowId, columnId }),
          renderCell: ({ row, rowId, columnId }) => renderCell({ row, rowId, columnId }),
          getActions:
            actions &&
            (({ row, rowId, columnId }) =>
              actions.flatMap(({ resolve }) => {
                const action = resolve({ row, rowId, columnId });
                return action ? [toDataGridCellAction(action)] : [];
              })),
          visibleActions: visibleCellActions,
          renderDetails: ({ row, rowId, columnId }) => {
            const context = { row, rowId, columnId };
            const warning = getDetailsWarning?.(context);
            return (
              <div css={styles.fieldContent}>
                {renderDetails(context)}
                {warning && (
                  <>
                    <EuiSpacer size="xs" />
                    <KbnWarningCallout announceOnMount={false} title={warning} size="s" />
                  </>
                )}
              </div>
            );
          },
        })
    );
  }, [modelColumns, styles.fieldContent]);
  const gridAppearance = useMemo<DataGridAppearance>(
    () => ({
      border,
      stripes,
      rowHover,
      header: headerVisibility === false ? 'hidden' : header,
    }),
    [border, header, headerVisibility, rowHover, stripes]
  );

  return (
    <DataGrid
      ariaLabel={ariaLabel}
      columns={columns}
      leadingControlColumns={leadingControlColumns}
      rows={rows}
      getRowId={getRowId}
      apiRef={apiRef}
      initialScrollAnchor={initialAnchor}
      onScrollAnchorChange={onAnchorChange}
      density={DOC_VIEWER_DENSITY}
      appearance={gridAppearance}
      css={[styles.fieldContent, styles.pinControl]}
      data-test-subj="UnifiedDocViewerTableGrid"
    />
  );
};

const componentStyles = {
  // Field names and values, in the grid's cells and in their details.
  fieldContent: ({ euiTheme }: UseEuiTheme) =>
    css({
      '.kbnDocViewer__fieldName': {
        lineHeight: euiTheme.font.lineHeightMultiplier,
      },
      '.kbnDocViewer__fieldName_multiFieldBadge': {
        fontWeight: euiTheme.font.weight.regular,
      },
    }),
  controlContent: css({ position: 'relative', insetBlockStart: '1px' }),
  // An unpinned field's pin control shows while its row is hovered or its cell has focus.
  pinControl: css({
    '.kbnDocViewer__fieldsGrid__pinAction': {
      opacity: DATA_GRID_REVEAL,
    },
  }),
};
