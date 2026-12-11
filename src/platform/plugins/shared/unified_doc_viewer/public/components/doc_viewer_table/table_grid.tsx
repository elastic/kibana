/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useMemo } from 'react';
import { KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY } from '@kbn/discover-utils';
import { getUnifiedDocViewerServices } from '../../plugin';
import { EuiDataGridAdapter } from './table_grid/eui_data_grid_adapter';
import { KbnDataGridAdapter } from './table_grid/kbn_data_grid_adapter';
import {
  GRID_COLUMN_FIELD_NAME,
  GRID_COLUMN_FIELD_VALUE,
  useTableGridModel,
  type UseTableGridModelParams,
} from './table_grid/use_table_grid_model';

export interface TableGridProps extends UseTableGridModelParams {
  /** Width of the table's container, which the legacy renderer sizes its columns from. */
  containerWidth: number;
}

export { GRID_COLUMN_FIELD_NAME, GRID_COLUMN_FIELD_VALUE };

export function TableGrid({ containerWidth, ...props }: TableGridProps) {
  const { core } = getUnifiedDocViewerServices();
  const isKbnDataGridEnabled = core.featureFlags.useBooleanValue(
    KBN_DATA_GRID_ENABLED_FEATURE_FLAG_KEY,
    false
  );
  const model = useTableGridModel(props);

  const kbnDataGrid = useMemo(() => <KbnDataGridAdapter model={model} />, [model]);

  return isKbnDataGridEnabled ? (
    kbnDataGrid
  ) : (
    <EuiDataGridAdapter model={model} containerWidth={containerWidth} />
  );
}
