/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useCallback, useState } from 'react';
import type { EuiDataGridSetCellProps } from '@elastic/eui';
import type { CustomCellRenderer, DataGridCellValueElementProps } from '../../types';
import { CELL_CLASS } from '../../utils/get_render_cell_value';

interface CustomCellProps extends Omit<DataGridCellValueElementProps, 'setCellProps'> {
  renderer: CustomCellRenderer[string];
  cellRef?: React.RefObject<HTMLSpanElement>;
}

export const CustomCell = ({ renderer: Renderer, cellRef, ...props }: CustomCellProps) => {
  const { row } = props;
  // A virtualized cell can be reused for a new record or a different profile.
  const [customization, setCustomization] = useState<{
    row: CustomCellProps['row'];
    renderer: CustomCellProps['renderer'];
    attributes: EuiDataGridSetCellProps;
  }>();
  const setCellProps = useCallback(
    (attributes: EuiDataGridSetCellProps = {}) =>
      setCustomization({ row, renderer: Renderer, attributes }),
    [Renderer, row]
  );
  const cellProps =
    customization?.row === row && customization.renderer === Renderer
      ? customization.attributes
      : {};

  // Expansion is a column capability in Discover Data Grid, not a DOM attribute.
  const { isExpandable: _isExpandable, css, ...attributes } = cellProps;
  return (
    <div {...attributes} css={[{ height: '100%' }, css]}>
      <span className={CELL_CLASS} ref={cellRef}>
        <Renderer {...props} setCellProps={setCellProps} />
      </span>
    </div>
  );
};
