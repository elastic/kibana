/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import type { DataGridAppearance, DataGridCellDensity } from '@kbn/discover-data-grid';
import { createDataGridColumnHelper, DataGrid } from '@kbn/discover-data-grid';
import React, { useMemo } from 'react';
import type { TableGridModel } from './model';

// The legacy renderer's `cellPadding: 'm'` and `fontSize: 's'`.
const DOC_VIEWER_DENSITY: DataGridCellDensity = { cellPadding: 'm', fontSize: 's' };

export interface KbnDataGridAdapterProps<TRow extends object> {
  model: TableGridModel<TRow>;
}

/**
 * Renders the neutral fields table model with `@kbn/discover-data-grid`.
 *
 * This slice is intentionally incomplete. Cell actions and details, and the leading control column,
 * are part of the model but are not rendered yet.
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

    return modelColumns.map(({ id, label, sizing, renderCell, getTextValue }) =>
      columnHelper.accessor({
        id,
        header: label,
        sizing,
        getValue: (row) => row,
        getTextValue: ({ row, rowId, columnId }) => getTextValue({ row, rowId, columnId }),
        renderCell: ({ row, rowId, columnId }) => renderCell({ row, rowId, columnId }),
      })
    );
  }, [modelColumns]);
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
      css={styles.fieldsGrid}
      data-test-subj="UnifiedDocViewerTableGrid"
    />
  );
};

const componentStyles = {
  fieldsGrid: ({ euiTheme }: UseEuiTheme) =>
    css({
      '.kbnDocViewer__fieldName': {
        lineHeight: euiTheme.font.lineHeightMultiplier,
      },
      '.kbnDocViewer__fieldName_multiFieldBadge': {
        fontWeight: euiTheme.font.weight.regular,
      },
    }),
};
