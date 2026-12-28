/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { type RefObject, useCallback, useContext } from 'react';
import type { DataGridCellAction } from '@kbn/discover-data-grid';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import type { DataViewField } from '@kbn/data-views-plugin/public';
import type { DocViewFilterFn } from '@kbn/unified-doc-viewer/types';
import { shouldShowFieldFilterInOutActions } from '@kbn/unified-doc-viewer/utils/should_show_field_filter_actions';
import { useFindSimilarValuesAction } from '../../hooks/use_find_similar_values';
import { UnifiedDataTableContext } from '../../table_context';
import { SOURCE_COLUMN } from '../../utils/columns';
import type { UnifiedDataTableProps } from '../data_table';
import { getCopyValueAction, getFilterAction } from '../default_cell_actions';

export const useDefaultCellActions = (
  {
    toastNotifications,
    uiActions,
  }: Pick<UnifiedDataTableProps['services'], 'toastNotifications' | 'uiActions'>,
  closeDetailsRef: RefObject<() => void>
) => {
  const { onFilter, hideFilteringOnComputedColumns, valueToStringConverter } =
    useContext(UnifiedDataTableContext);
  const getFindSimilarValuesAction = useFindSimilarValuesAction(uiActions);

  return useCallback(
    (
      columnId: string,
      field: DataViewField | undefined,
      row: DataTableRecord,
      rowIndex: number
    ): DataGridCellAction[] => {
      const isSummary = columnId === SOURCE_COLUMN;
      if (!field && !isSummary) {
        return [];
      }
      const actions: DataGridCellAction[] = [];
      if (
        !isSummary &&
        field &&
        shouldShowFieldFilterInOutActions({
          dataViewField: field,
          hideFilteringOnComputedColumns,
          onFilter,
        })
      ) {
        const filterAndClose: DocViewFilterFn = (...args) => {
          onFilter?.(...args);
          closeDetailsRef.current?.();
        };
        for (const mode of ['+', '-'] as const) {
          const action = getFilterAction(mode, field, columnId, row, filterAndClose);
          if (action) actions.push(action);
        }
      }
      actions.push(
        getCopyValueAction({
          rowIndex,
          columnId,
          toastNotifications,
          valueToStringConverter,
        })
      );
      const similar = getFindSimilarValuesAction(row, columnId, field);
      if (similar) {
        actions.push(similar);
      }
      return actions;
    },
    [
      closeDetailsRef,
      getFindSimilarValuesAction,
      hideFilteringOnComputedColumns,
      onFilter,
      toastNotifications,
      valueToStringConverter,
    ]
  );
};
