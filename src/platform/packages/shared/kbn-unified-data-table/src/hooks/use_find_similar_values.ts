/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useCallback, useContext } from 'react';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/common';
import type { DataGridCellAction } from '@kbn/discover-data-grid';
import { i18n } from '@kbn/i18n';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import { REVERSE_CATEGORIZE_FIELD_TRIGGER } from '@kbn/ui-actions-plugin/common/trigger_ids';
import { getDataViewFieldFromDataSource, getMessageFieldWithFallbacks } from '@kbn/discover-utils';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { UnifiedDataTableContext } from '../table_context';
import { SOURCE_COLUMN } from '../utils/columns';

const ACTION_REVERSE_CATEGORIZE_FIELD = 'ACTION_REVERSE_CATEGORIZE_FIELD';

export const canFindSimilarValues = (uiActions?: UiActionsStart, dataView?: DataView): boolean =>
  uiActions?.hasAction(ACTION_REVERSE_CATEGORIZE_FIELD) === true &&
  dataView?.isTimeBased() === true;

/** Resolves the action for a text cell or the message in a Summary cell. */
export const useFindSimilarValuesAction = (uiActions?: UiActionsStart) => {
  const { dataSource, dataView, queryContext, onOpenInNewTab } =
    useContext(UnifiedDataTableContext);

  return useCallback(
    (
      row: DataTableRecord | undefined,
      columnId: string,
      field?: DataViewField
    ): DataGridCellAction | undefined => {
      if (!uiActions || !canFindSimilarValues(uiActions, dataView)) {
        return;
      }

      let targetField = field;
      let rawValue = row?.flattened[columnId];
      if (columnId === SOURCE_COLUMN) {
        const message = getMessageFieldWithFallbacks(row?.flattened ?? {});
        targetField = message.field
          ? getDataViewFieldFromDataSource({ dataView, dataSource, fieldName: message.field })
          : undefined;
        rawValue = message.value;
      }
      if (!targetField?.esTypes?.includes('text')) {
        return;
      }

      return {
        id: 'findSimilarValues',
        label: i18n.translate('unifiedDataTable.grid.reverseCategorize', {
          defaultMessage: 'Find similar values',
        }),
        icon: 'magnify',
        'data-test-subj': 'reverseCategorizeButton',
        onExecute: () => {
          // Category regexes must match the indexed value before formatting or clipboard escaping.
          uiActions.executeTriggerActions(REVERSE_CATEGORIZE_FIELD_TRIGGER, {
            field: targetField,
            dataView,
            originatingApp: 'discover',
            fieldValue: rawValue == null ? '' : String(rawValue),
            openInNewTab: onOpenInNewTab,
            query: queryContext?.query,
            filters: queryContext?.filters,
            filterQuery: queryContext?.filterQuery,
            timeRange: queryContext?.timeRange,
          });
        },
      };
    },
    [dataSource, dataView, onOpenInNewTab, queryContext, uiActions]
  );
};
