/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ReactNode } from 'react';
import { css } from '@emotion/react';
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButtonEmpty,
  EuiButtonIcon,
  EuiCode,
  EuiConfirmModal,
  EuiFlexGroup,
  EuiFlexItem,
  EuiScreenReaderOnly,
  EuiSpacer,
  useGeneratedHtmlId,
  EuiToolTip,
  useEuiTheme,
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
  showFields: boolean;
}

const ObservableTypesTableComponent: React.FC<ObservableTypesTableProps> = ({
  rows,
  disabled,
  onChangeRows,
  onEditObservableType,
  onDeleteObservableType,
  showFields,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());
  const [typeToReset, setTypeToReset] = useState<ObservableTypeRow | null>(null);
  const { euiTheme } = useEuiTheme();
  const expandedContentCss = useMemo(
    () => css`
      padding-block: ${euiTheme.size.s};
    `,
    [euiTheme.size.s]
  );
  // The expanded row follows its parent row and gets no hover color, no background, and no border.
  const rowCss = css`
    &[aria-owns] + tr {
      background-color: transparent;

      &:hover {
        background-color: transparent;
      }

      > td {
        border-block: none;
      }
    }
  `;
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

  // The ref keeps `onChangePaths` stable, so a paths table re-renders only when its own props change.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const onChangePaths = useCallback(
    (changedKey: string, paths: ObservableTypePath[]) =>
      onChangeRows(
        rowsRef.current.map((row) => (row.key === changedKey ? { ...row, paths } : row))
      ),
    [onChangeRows]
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

  const columns: Array<EuiBasicTableColumn<ObservableTypeRow>> = useMemo(() => {
    const expanderColumn: EuiBasicTableColumn<ObservableTypeRow> = {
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
    };

    const nameColumn: EuiBasicTableColumn<ObservableTypeRow> = {
      field: 'label',
      name: i18n.NAME_COLUMN,
    };

    const valuePatternColumn: EuiBasicTableColumn<ObservableTypeRow> = {
      name: i18n.VALUE_PATTERN_COLUMN,
      render: (row: ObservableTypeRow) => (
        <span data-test-subj={`observable-type-value-pattern-${row.key}`}>
          {row.valuePattern ? <EuiCode>{row.valuePattern}</EuiCode> : i18n.NO_VALUE_PATTERN}
        </span>
      ),
    };

    const fieldsColumn: EuiBasicTableColumn<ObservableTypeRow> = {
      name: i18n.FIELDS_COLUMN,
      render: (row: ObservableTypeRow) => (
        <span data-test-subj={`observable-type-fields-count-${row.key}`}>
          {i18n.EXTRACTION_STATUS(
            row.paths.filter(({ enabled }) => enabled).length,
            row.paths.length
          )}
        </span>
      ),
    };

    const actionsColumn: EuiBasicTableColumn<ObservableTypeRow> = {
      name: (
        <EuiScreenReaderOnly>
          <span>{i18n.ACTIONS_COLUMN}</span>
        </EuiScreenReaderOnly>
      ),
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
    };

    return showFields
      ? [expanderColumn, nameColumn, valuePatternColumn, fieldsColumn, actionsColumn]
      : [nameColumn, valuePatternColumn, actionsColumn];
  }, [disabled, expandedKeys, onEditObservableType, showFields, toggleRow]);

  const itemIdToExpandedRowMap = useMemo(
    () =>
      // `Object.fromEntries` defines own properties, so a key such as `__proto__` still expands.
      Object.fromEntries<ReactNode>(
        rows
          .filter((row) => showFields && expandedKeys.has(row.key))
          .map((row) => [
            row.key,
            <div css={expandedContentCss}>
              {row.isBuiltin && toObservableTypeSettings([row]).length > 0 ? (
                <>
                  <EuiFlexGroup justifyContent="flexEnd" gutterSize="s" responsive={false}>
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
                  </EuiFlexGroup>
                  <EuiSpacer size="s" />
                </>
              ) : null}
              <ObservableTypePathsTable
                typeKey={row.key}
                paths={row.paths}
                defaultPaths={DEFAULT_PATHS_BY_KEY.get(row.key)}
                disabled={disabled}
                onChange={onChangePaths}
              />
            </div>,
          ])
      ),
    [disabled, expandedContentCss, expandedKeys, onChangePaths, rows, showFields]
  );

  return (
    <div data-test-subj="observable-types-list">
      <EuiBasicTable
        tableCaption={i18n.OBSERVABLE_TYPES_TABLE_CAPTION}
        items={[...rows]}
        itemId="key"
        columns={columns}
        hasBackground={false}
        itemIdToExpandedRowMap={itemIdToExpandedRowMap}
        rowProps={(row: ObservableTypeRow) => ({
          'data-test-subj': `observable-type-${row.key}`,
          css: rowCss,
        })}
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
