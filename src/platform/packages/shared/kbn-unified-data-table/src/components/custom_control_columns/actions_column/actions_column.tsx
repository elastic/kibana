/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  EuiDataGridCellValueElementProps,
  EuiDataGridControlColumn,
  RenderCellValue,
} from '@elastic/eui';
import { EuiFlexGroup } from '@elastic/eui';
import React, { useContext } from 'react';
import type { RowControlColumn } from '@kbn/discover-utils';
import { DEFAULT_CONTROL_COLUMN_WIDTH } from '../../../constants';
import { UnifiedDataTableContext } from '../../../table_context';
import {
  AdditionalRowControlCells,
  getAdditionalRowControls,
  type AdditionalRowControls,
} from '../additional_row_control';
import { ActionsHeader } from './actions_header';

const COLUMN_ID = 'actions';

export interface ActionsColumnControls {
  baseColumns: RenderCellValue[];
  additionalRowControls?: AdditionalRowControls;
  width: number;
}

export const getActionsColumnControls = ({
  baseColumns,
  rowAdditionalLeadingControls,
  visibleRowLeadingControls,
}: {
  baseColumns: RenderCellValue[];
  rowAdditionalLeadingControls?: RowControlColumn[];
  visibleRowLeadingControls?: number;
}): ActionsColumnControls | undefined => {
  if (!baseColumns.length && !rowAdditionalLeadingControls?.length) {
    return undefined;
  }

  const { controls, totalWidth } = getAdditionalRowControls(
    rowAdditionalLeadingControls ?? [],
    visibleRowLeadingControls
  );

  return {
    baseColumns,
    additionalRowControls: controls,
    width: baseColumns.length * DEFAULT_CONTROL_COLUMN_WIDTH + totalWidth,
  };
};

// A stable component type keeps the cell (and an open row menu) mounted when the controls change.
const ActionsColumnCell = (props: EuiDataGridCellValueElementProps) => {
  const { actionsColumn } = useContext(UnifiedDataTableContext);

  if (!actionsColumn) {
    return null;
  }

  const { baseColumns, additionalRowControls } = actionsColumn;

  return (
    <EuiFlexGroup
      data-test-subj="unifiedDataTable_actionsColumnCell"
      responsive={false}
      alignItems="center"
      gutterSize="none"
    >
      {baseColumns.map((Action, idx) => (
        <Action key={idx} {...props} />
      ))}
      {additionalRowControls && (
        <AdditionalRowControlCells {...props} controls={additionalRowControls} />
      )}
    </EuiFlexGroup>
  );
};

/** Builds the actions column; its cells read the current controls from `UnifiedDataTableContext`. */
export const getActionsColumn = ({ width }: ActionsColumnControls): EuiDataGridControlColumn => ({
  id: COLUMN_ID,
  width,
  headerCellProps: { className: 'unifiedDataTable__headerCell' },
  rowCellRender: ActionsColumnCell,
  headerCellRender: () => <ActionsHeader maxWidth={width} />,
});
