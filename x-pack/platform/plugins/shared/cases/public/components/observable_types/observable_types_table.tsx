/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import React, { memo, useCallback, useMemo, useState } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiTitle,
  useGeneratedHtmlId,
  EuiToolTip,
} from '@elastic/eui';
import type { ObservableTypePath } from '../../../common/observables/default_observable_types';
import { DEFAULT_OBSERVABLE_TYPES } from '../../../common/observables/default_observable_types';
import { DeleteConfirmationModal } from '../configure_cases/delete_confirmation_modal';
import * as configureCasesI18n from '../configure_cases/translations';
import type { ObservableTypeRow } from './observable_type_rows';
import { toObservableTypeSettings } from './observable_type_rows';
import { ObservableTypePathsTable } from './observable_type_paths_table';
import * as i18n from './translations';

const DEFAULT_PATHS_BY_KEY: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.values(DEFAULT_OBSERVABLE_TYPES).map(({ key, paths }) => [
    key,
    new Set(paths.map(({ path }) => path)),
  ])
);

export interface ObservableTypesTableProps {
  rows: readonly ObservableTypeRow[];
  disabled: boolean;
  onChangeRows: (rows: ObservableTypeRow[]) => void;
  onEditObservableType: (key: string) => void;
  onDeleteObservableType: (key: string) => void;
  /** Shows the fields of each type. An owner without auto-extraction has no use for them. */
  showFields?: boolean;
}

const ObservableTypesTableComponent: React.FC<ObservableTypesTableProps> = ({
  rows,
  disabled,
  onChangeRows,
  onEditObservableType,
  onDeleteObservableType,
  showFields = true,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
  const [typeToReset, setTypeToReset] = useState<ObservableTypeRow | null>(null);
  const resetTitleId = useGeneratedHtmlId();
  const [typeToDelete, setTypeToDelete] = useState<ObservableTypeRow | null>(null);

  const toggleRow = useCallback((key: string) => {
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const onChangePaths = useCallback(
    (changedKey: string, paths: ObservableTypePath[]) =>
      onChangeRows(rows.map((row) => (row.key === changedKey ? { ...row, paths } : row))),
    [onChangeRows, rows]
  );

  const onConfirmDelete = useCallback(() => {
    if (typeToDelete) {
      onDeleteObservableType(typeToDelete.key);
    }
    setTypeToDelete(null);
  }, [onDeleteObservableType, typeToDelete]);

  const onConfirmReset = useCallback(() => {
    if (typeToReset) {
      onChangePaths(
        typeToReset.key,
        DEFAULT_OBSERVABLE_TYPES[typeToReset.key].paths.map((path) => ({ ...path }))
      );
    }
    setTypeToReset(null);
  }, [onChangePaths, typeToReset]);

  const allColumns: Array<EuiBasicTableColumn<ObservableTypeRow>> = useMemo(
    () => [
      {
        isExpander: true,
        width: '40px',
        name: (
          <EuiScreenReaderOnly>
            <span>{i18n.FIELDS_COLUMN}</span>
          </EuiScreenReaderOnly>
        ),
        render: (row: ObservableTypeRow) => {
          const isExpanded = expandedKeys.has(row.key);
          const ariaLabel = isExpanded ? i18n.HIDE_FIELDS(row.label) : i18n.SHOW_FIELDS(row.label);

          return (
            <EuiToolTip content={ariaLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType={isExpanded ? 'chevronSingleDown' : 'chevronSingleRight'}
                aria-label={ariaLabel}
                aria-expanded={isExpanded}
                onClick={() => toggleRow(row.key)}
                data-test-subj={`observable-type-expand-${row.key}`}
              />
            </EuiToolTip>
          );
        },
      },
      {
        field: 'label',
        name: i18n.NAME_COLUMN,
      },
      {
        name: i18n.FIELDS_COLUMN,
        render: (row: ObservableTypeRow) => (
          <span data-test-subj={`observable-type-fields-count-${row.key}`}>
            {i18n.EXTRACTION_STATUS(
              row.paths.filter(({ enabled }) => enabled).length,
              row.paths.length
            )}
          </span>
        ),
      },
      {
        name: '',
        width: '80px',
        render: (row: ObservableTypeRow) =>
          row.isBuiltin ? null : (
            <EuiFlexGroup gutterSize="xs" responsive={false} justifyContent="flexEnd">
              <EuiFlexItem grow={false}>
                <EuiToolTip
                  content={configureCasesI18n.EDIT_OBSERVABLE_TYPE}
                  disableScreenReaderOutput
                >
                  <EuiButtonIcon
                    iconType="pencil"
                    aria-label={configureCasesI18n.EDIT_OBSERVABLE_TYPE}
                    isDisabled={disabled}
                    onClick={() => onEditObservableType(row.key)}
                    data-test-subj={`${row.key}-observable-type-edit`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiToolTip content={i18n.DELETE} disableScreenReaderOutput>
                  <EuiButtonIcon
                    iconType="minusCircle"
                    color="danger"
                    aria-label={i18n.DELETE}
                    isDisabled={disabled}
                    onClick={() => setTypeToDelete(row)}
                    data-test-subj={`${row.key}-observable-type-delete`}
                  />
                </EuiToolTip>
              </EuiFlexItem>
            </EuiFlexGroup>
          ),
      },
    ],
    [disabled, expandedKeys, onEditObservableType, toggleRow]
  );

  const columns = useMemo(
    () =>
      showFields
        ? allColumns
        : allColumns.filter(
            (column) =>
              !('isExpander' in column && column.isExpander) && column.name !== i18n.FIELDS_COLUMN
          ),
    [allColumns, showFields]
  );

  const itemIdToExpandedRowMap = useMemo(
    () =>
      // `Object.fromEntries` defines own properties, so a key such as `__proto__` still expands.
      Object.fromEntries<ReactNode>(
        rows
          .filter((row) => showFields && expandedKeys.has(row.key))
          .map((row) => [
            row.key,
            <div>
              <EuiFlexGroup
                alignItems="center"
                justifyContent="spaceBetween"
                gutterSize="s"
                responsive={false}
              >
                <EuiFlexItem grow={false}>
                  <EuiTitle size="xxs">
                    <h3>{i18n.FIELDS_OF_TYPE(row.label)}</h3>
                  </EuiTitle>
                </EuiFlexItem>
                {row.isBuiltin && toObservableTypeSettings([row]).length > 0 ? (
                  <EuiFlexItem grow={false}>
                    <EuiButtonEmpty
                      size="s"
                      iconType="refresh"
                      isDisabled={disabled}
                      onClick={() => setTypeToReset(row)}
                      data-test-subj={`observable-type-reset-${row.key}`}
                    >
                      {i18n.RESET_TO_DEFAULTS}
                    </EuiButtonEmpty>
                  </EuiFlexItem>
                ) : null}
              </EuiFlexGroup>
              <EuiSpacer size="xs" />
              <ObservableTypePathsTable
                typeKey={row.key}
                paths={row.paths}
                defaultPaths={DEFAULT_PATHS_BY_KEY.get(row.key)}
                disabled={disabled}
                onChange={(paths) => onChangePaths(row.key, paths)}
              />
            </div>,
          ])
      ),
    [disabled, expandedKeys, onChangePaths, rows, showFields]
  );

  return (
    <div data-test-subj="observable-types-list">
      <EuiBasicTable
        tableCaption={i18n.OBSERVABLE_TYPES_TABLE_CAPTION}
        items={[...rows]}
        itemId="key"
        columns={columns}
        itemIdToExpandedRowMap={itemIdToExpandedRowMap}
        rowProps={(row: ObservableTypeRow) => ({ 'data-test-subj': `observable-type-${row.key}` })}
      />
      {typeToReset ? (
        <EuiConfirmModal
          title={i18n.RESET_OBSERVABLE_TYPE_TITLE(typeToReset.label)}
          titleProps={{ id: resetTitleId }}
          aria-labelledby={resetTitleId}
          onCancel={() => setTypeToReset(null)}
          onConfirm={onConfirmReset}
          cancelButtonText={i18n.CANCEL}
          confirmButtonText={i18n.RESET}
          defaultFocusedButton="confirm"
          data-test-subj="confirm-reset-modal"
        >
          {i18n.RESET_OBSERVABLE_TYPE_DESCRIPTION}
        </EuiConfirmModal>
      ) : null}
      {typeToDelete ? (
        <DeleteConfirmationModal
          title={i18n.DELETE_OBSERVABLE_TYPE_TITLE(typeToDelete.label)}
          message={i18n.DELETE_OBSERVABLE_TYPE_DESCRIPTION}
          onCancel={() => setTypeToDelete(null)}
          onConfirm={onConfirmDelete}
        />
      ) : null}
    </div>
  );
};

ObservableTypesTableComponent.displayName = 'ObservableTypesTable';

export const ObservableTypesTable = memo(ObservableTypesTableComponent);
