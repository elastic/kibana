/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { MutableRefObject } from 'react';
import React, { useContext } from 'react';
import type { EuiDataGridColumnCellActionProps, EuiDataGridRefProps } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/public';
import type { ToastsStart } from '@kbn/core/public';
import type { DocViewFilterFn } from '@kbn/unified-doc-viewer/types';
import type { UiActionsStart } from '@kbn/ui-actions-plugin/public';
import type { DataGridCellAction } from '@kbn/discover-data-grid';
import type { DataTableRecord } from '@kbn/discover-utils/types';
import { shouldShowFieldFilterInOutActions } from '@kbn/unified-doc-viewer/utils/should_show_field_filter_actions';
import { getIgnoredReason } from '@kbn/discover-utils';
import { useFindSimilarValuesAction, canFindSimilarValues } from '../hooks/use_find_similar_values';
import { UnifiedDataTableContext } from '../table_context';
import { copyValueToClipboard } from '../utils/copy_value_to_clipboard';
import type { DocumentsDisplayMode, ValueToStringConverter } from '../types';

export const getFilterAction = (
  mode: '+' | '-',
  field: DataViewField,
  columnId: string,
  row: DataTableRecord | undefined,
  onFilter?: DocViewFilterFn
): DataGridCellAction | undefined => {
  // Ignored values vary by document, even within a filterable column.
  if (!row || !onFilter || getIgnoredReason(field, row.raw._ignored)) {
    return;
  }
  const include = mode === '+';
  return {
    id: include ? 'filterFor' : 'filterOut',
    label: include
      ? i18n.translate('unifiedDataTable.grid.filterForAria', {
          defaultMessage: 'Filter for this {value}',
          values: { value: field.displayName },
        })
      : i18n.translate('unifiedDataTable.grid.filterOutAria', {
          defaultMessage: 'Filter out this {value}',
          values: { value: field.displayName },
        }),
    icon: include ? 'plusCircle' : 'minusCircle',
    'data-test-subj': include ? 'filterForButton' : 'filterOutButton',
    onExecute: () => onFilter(field, row.flattened[columnId], mode),
  };
};

export const getCopyValueAction = ({
  columnDisplayName,
  ...options
}: Parameters<typeof copyValueToClipboard>[0] & {
  columnDisplayName?: string;
}): DataGridCellAction => ({
  id: 'copy',
  label: i18n.translate('unifiedDataTable.grid.copyClipboardButtonTitle', {
    defaultMessage: 'Copy value of {column}',
    values: { column: columnDisplayName ?? options.columnId },
  }),
  icon: 'copy',
  'data-test-subj': 'copyClipboardButton',
  onExecute: () => {
    copyValueToClipboard(options);
  },
});

type DataGridRef = MutableRefObject<EuiDataGridRefProps | null>;

const renderAction = (
  Component: EuiDataGridColumnCellActionProps['Component'],
  action: DataGridCellAction,
  { text = action.label, dataGridRef }: { text?: string; dataGridRef?: DataGridRef } = {}
) => (
  <Component
    onClick={() => {
      action.onExecute();
      dataGridRef?.current?.closeCellPopover();
    }}
    iconType={action.icon}
    aria-label={action.label}
    title={action.label}
    data-test-subj={action['data-test-subj']}
  >
    {text}
  </Component>
);

interface FilterButtonProps {
  cellActionProps: EuiDataGridColumnCellActionProps;
  field: DataViewField;
  dataGridRef?: DataGridRef;
}

const FilterButton = ({
  cellActionProps: { Component, rowIndex, columnId },
  field,
  dataGridRef,
  mode,
}: FilterButtonProps & { mode: '+' | '-' }) => {
  const { getRowByIndex, onFilter } = useContext(UnifiedDataTableContext);
  const action = getFilterAction(mode, field, columnId, getRowByIndex(rowIndex), onFilter);
  if (!action) {
    return null;
  }

  const text =
    mode === '+'
      ? i18n.translate('unifiedDataTable.grid.filterFor', { defaultMessage: 'Filter for' })
      : i18n.translate('unifiedDataTable.grid.filterOut', { defaultMessage: 'Filter out' });
  return renderAction(Component, action, { text, dataGridRef });
};

export const FilterInBtn = (props: FilterButtonProps) => <FilterButton {...props} mode="+" />;
export const FilterOutBtn = (props: FilterButtonProps) => <FilterButton {...props} mode="-" />;

export const ReverseCategorizeBtn = ({
  cellActionProps: { Component, columnId, rowIndex },
  field,
  dataGridRef,
  uiActions,
}: {
  cellActionProps: EuiDataGridColumnCellActionProps;
  field?: DataViewField;
  dataGridRef?: DataGridRef;
  uiActions?: UiActionsStart;
}) => {
  const { getRowByIndex } = useContext(UnifiedDataTableContext);
  const getFindSimilarValuesAction = useFindSimilarValuesAction(uiActions);
  const action = getFindSimilarValuesAction(getRowByIndex(rowIndex), columnId, field);
  return action ? renderAction(Component, action, { dataGridRef }) : null;
};

export function buildCopyValueButton(
  { Component, rowIndex, columnId }: EuiDataGridColumnCellActionProps,
  toastNotifications: ToastsStart,
  valueToStringConverter: ValueToStringConverter,
  documentsDisplayMode: DocumentsDisplayMode,
  columnDisplayName?: string
) {
  const action = getCopyValueAction({
    rowIndex,
    columnId,
    columnDisplayName,
    toastNotifications,
    valueToStringConverter,
  });
  return renderAction(Component, action, {
    text: i18n.translate('unifiedDataTable.grid.copyCellValueButton', {
      defaultMessage: 'Copy value',
    }),
  });
}

export function buildSummaryColumnCellActions(
  toastNotifications: ToastsStart,
  valueToStringConverter: ValueToStringConverter,
  documentsDisplayMode: DocumentsDisplayMode,
  dataGridRef?: DataGridRef,
  uiActions?: UiActionsStart,
  dataView?: DataView
) {
  const showReverseCategorize = canFindSimilarValues(uiActions, dataView);

  return [
    (cellActionProps: EuiDataGridColumnCellActionProps) =>
      buildCopyValueButton(
        cellActionProps,
        toastNotifications,
        valueToStringConverter,
        documentsDisplayMode
      ),
    ...(showReverseCategorize
      ? [
          (cellActionProps: EuiDataGridColumnCellActionProps) => (
            <ReverseCategorizeBtn
              cellActionProps={cellActionProps}
              dataGridRef={dataGridRef}
              uiActions={uiActions}
            />
          ),
        ]
      : []),
  ];
}

export function buildCellActions(
  field: DataViewField,
  toastNotifications: ToastsStart,
  valueToStringConverter: ValueToStringConverter,
  documentsDisplayMode: DocumentsDisplayMode,
  onFilter?: DocViewFilterFn,
  dataGridRef?: DataGridRef,
  hideFilteringOnComputedColumns?: boolean,
  uiActions?: UiActionsStart,
  dataView?: DataView
) {
  const shouldShowFilters = shouldShowFieldFilterInOutActions({
    dataViewField: field,
    hideFilteringOnComputedColumns,
    onFilter,
  });

  const showReverseCategorize =
    field.esTypes?.includes('text') === true && canFindSimilarValues(uiActions, dataView);

  return [
    ...(shouldShowFilters
      ? [
          (cellActionProps: EuiDataGridColumnCellActionProps) => (
            <FilterInBtn
              cellActionProps={cellActionProps}
              field={field}
              dataGridRef={dataGridRef}
            />
          ),
          (cellActionProps: EuiDataGridColumnCellActionProps) => (
            <FilterOutBtn
              cellActionProps={cellActionProps}
              field={field}
              dataGridRef={dataGridRef}
            />
          ),
        ]
      : []),
    (cellActionProps: EuiDataGridColumnCellActionProps) =>
      buildCopyValueButton(
        cellActionProps,
        toastNotifications,
        valueToStringConverter,
        documentsDisplayMode,
        field.displayName
      ),
    ...(showReverseCategorize
      ? [
          (cellActionProps: EuiDataGridColumnCellActionProps) => (
            <ReverseCategorizeBtn
              cellActionProps={cellActionProps}
              field={field}
              dataGridRef={dataGridRef}
              uiActions={uiActions}
            />
          ),
        ]
      : []),
  ];
}
