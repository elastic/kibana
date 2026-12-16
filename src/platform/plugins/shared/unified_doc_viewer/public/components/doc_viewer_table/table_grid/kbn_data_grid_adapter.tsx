/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UseEuiTheme } from '@elastic/eui';
import { EuiSpacer } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type {
  DataGridAppearance,
  DataGridCellAction,
  DataGridCellDensity,
} from '@kbn/discover-data-grid';
import { createDataGridColumnHelper, DataGrid } from '@kbn/discover-data-grid';
import { KbnWarningCallout } from '@kbn/ui-callout';
import React, { useMemo } from 'react';
import { cellActionIcons } from './cell_action_icons';
import type { TableGridCellAction, TableGridModel } from './model';

// The legacy renderer's `cellPadding: 'm'` and `fontSize: 's'`.
const DOC_VIEWER_DENSITY: DataGridCellDensity = { cellPadding: 'm', fontSize: 's' };

const toDataGridCellAction = ({
  id,
  label,
  icon,
  onExecute,
}: TableGridCellAction): DataGridCellAction => ({
  id,
  label,
  icon: cellActionIcons[icon],
  onExecute,
});

export interface KbnDataGridAdapterProps<TRow extends object> {
  model: TableGridModel<TRow>;
}

/**
 * Renders the neutral fields table model with `@kbn/discover-data-grid`.
 *
 * This slice is intentionally incomplete. The leading control column is part of the model but is not
 * rendered yet.
 */
export const KbnDataGridAdapter = <TRow extends object>({
  model,
}: KbnDataGridAdapterProps<TRow>) => {
  const {
    ariaLabel,
    columns: modelColumns,
    getRowId,
    rows,
    appearance: { border, stripes, rowHover, header },
    headerVisibility,
    scroll: { initialAnchor, onAnchorChange },
  } = model;
  const styles = useMemoCss(componentStyles);
  const columns = useMemo(() => {
    const columnHelper = createDataGridColumnHelper<TRow>();

    return modelColumns.map(
      ({
        id,
        label,
        sizing,
        renderCell,
        getTextValue,
        actions,
        renderDetails,
        getDetailsWarning,
      }) =>
        columnHelper.accessor({
          id,
          header: label,
          sizing,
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
      rows={rows}
      getRowId={getRowId}
      initialScrollAnchor={initialAnchor}
      onScrollAnchorChange={onAnchorChange}
      density={DOC_VIEWER_DENSITY}
      appearance={gridAppearance}
      css={styles.fieldContent}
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
};
