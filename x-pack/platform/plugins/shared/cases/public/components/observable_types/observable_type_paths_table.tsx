/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import type { EuiBasicTableColumn } from '@elastic/eui';
import {
  EuiBasicTable,
  EuiButton,
  EuiButtonIcon,
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIconTip,
  EuiScreenReaderOnly,
  EuiSpacer,
  EuiSwitch,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import {
  MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES,
  MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH,
  MAX_OBSERVABLE_TYPE_PATHS,
  MAX_OBSERVABLE_TYPE_PATH_LENGTH,
} from '../../../common/constants';
import type { ObservableTypePath } from '../../../common/observables/default_observable_types';
import * as i18n from './translations';

export interface ObservableTypePathsTableProps {
  typeKey: string;
  paths: readonly ObservableTypePath[];
  /** The fields that the user cannot delete, because they are the defaults of a built-in type. */
  defaultPaths?: ReadonlySet<string>;
  disabled: boolean;
  onChange: (typeKey: string, paths: ObservableTypePath[]) => void;
}

const fullWidthCss = css`
  inline-size: 100%;
`;

interface ExcludedValuesFieldProps {
  path: string;
  typeKey: string;
  excludedValues: readonly string[];
  enabled: boolean;
  disabled: boolean;
  onChange: (path: string, excludedValues: string[]) => void;
}

const ExcludedValuesField: React.FC<ExcludedValuesFieldProps> = ({
  path,
  typeKey,
  excludedValues,
  enabled,
  disabled,
  onChange,
}) => {
  const [error, setError] = useState<string | undefined>();

  const onCreateOption = useCallback(
    (value: string): boolean | void => {
      // Extraction compares excluded values exactly, so the value keeps its spaces.
      if (value.trim().length === 0) {
        setError(undefined);
        return;
      }
      if (value.length > MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH) {
        setError(i18n.EXCLUDED_VALUE_TOO_LONG(MAX_OBSERVABLE_TYPE_EXCLUDED_VALUE_LENGTH));
        // Returning false keeps the typed text in the input, so the user can edit it.
        return false;
      }
      if (excludedValues.length >= MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES) {
        setError(i18n.EXCLUDED_VALUES_LIMIT(MAX_OBSERVABLE_TYPE_EXCLUDED_VALUES));
        return false;
      }
      setError(undefined);
      onChange(path, [...excludedValues, value]);
    },
    [excludedValues, onChange, path]
  );

  return (
    <EuiFormRow fullWidth css={fullWidthCss} isInvalid={error !== undefined} error={error}>
      <EuiComboBox
        aria-label={i18n.EXCLUDED_VALUES_FOR_FIELD(path)}
        placeholder={i18n.EXCLUDED_VALUES_PLACEHOLDER}
        compressed
        fullWidth
        isDisabled={disabled || !enabled}
        isInvalid={error !== undefined}
        noSuggestions
        isCaseSensitive
        selectedOptions={excludedValues.map((value) => ({ label: value, key: value }))}
        onChange={(options) => {
          setError(undefined);
          onChange(
            path,
            options.map(({ label }) => label)
          );
        }}
        onSearchChange={(searchValue) => {
          // The combo box ignores an exact duplicate, so the message appears while the user types.
          if (searchValue.length > 0) {
            setError(
              excludedValues.includes(searchValue) ? i18n.EXCLUDED_VALUE_DUPLICATE : undefined
            );
          }
        }}
        onCreateOption={onCreateOption}
        data-test-subj={`observable-type-path-excluded-values-${typeKey}-${path}`}
      />
    </EuiFormRow>
  );
};

ExcludedValuesField.displayName = 'ExcludedValuesField';

const ObservableTypePathsTableComponent: React.FC<ObservableTypePathsTableProps> = ({
  typeKey,
  paths,
  defaultPaths,
  disabled,
  onChange,
}) => {
  const [newPath, setNewPath] = useState('');
  const [pendingPath, setPendingPath] = useState<string | undefined>();
  const changePaths = useCallback(
    (nextPaths: ObservableTypePath[]) => onChange(typeKey, nextPaths),
    [onChange, typeKey]
  );

  const trimmedNewPath = newPath.trim();
  const isDuplicate = paths.some(({ path }) => path === trimmedNewPath);
  const isLimitReached = paths.length >= MAX_OBSERVABLE_TYPE_PATHS;
  const canAddPath = trimmedNewPath.length > 0 && !isDuplicate && !isLimitReached;

  const addPath = useCallback(() => {
    if (!canAddPath) {
      return;
    }
    changePaths([...paths, { path: trimmedNewPath, enabled: true }]);
    setPendingPath(trimmedNewPath);
  }, [canAddPath, changePaths, paths, trimmedNewPath]);

  // The input keeps the typed field until the saved field appears in the list, so a failed save loses nothing.
  useEffect(() => {
    if (pendingPath !== undefined && paths.some(({ path }) => path === pendingPath)) {
      setNewPath('');
      setPendingPath(undefined);
    }
  }, [paths, pendingPath]);

  const updateExcludedValues = useCallback(
    (path: string, excludedValues: string[]) =>
      changePaths(
        paths.map((entry) => {
          if (entry.path !== path) {
            return entry;
          }
          const { excludedValues: _previous, ...rest } = entry;
          return excludedValues.length > 0 ? { ...rest, excludedValues } : rest;
        })
      ),
    [changePaths, paths]
  );

  const { euiTheme } = useEuiTheme();
  const cellProps = useMemo(
    () => ({
      css: css`
        border-block: none;
        padding-block: ${euiTheme.size.xs};
      `,
    }),
    [euiTheme.size.xs]
  );

  const columns: Array<EuiBasicTableColumn<ObservableTypePath>> = useMemo(
    () => [
      {
        field: 'path',
        name: i18n.FIELD_NAME_ARIA_LABEL,
        'data-test-subj': 'observable-type-path-name',
      },
      {
        name: i18n.EXTRACT_COLUMN,
        width: '110px',
        render: ({ path, enabled }: ObservableTypePath) => (
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>
              <EuiSwitch
                showLabel={false}
                label={i18n.EXTRACT_FROM_FIELD(path)}
                checked={enabled}
                disabled={disabled}
                compressed
                onChange={(event) =>
                  changePaths(
                    paths.map((entry) =>
                      entry.path === path ? { ...entry, enabled: event.target.checked } : entry
                    )
                  )
                }
                data-test-subj={`observable-type-path-switch-${typeKey}-${path}`}
              />
            </EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiText size="xs" aria-hidden="true">
                {enabled ? i18n.EXTRACTION_ON : i18n.EXTRACTION_OFF}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        ),
      },
      {
        name: (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>{i18n.EXCLUDED_VALUES_COLUMN}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIconTip
                type="question"
                size="s"
                content={i18n.EXCLUDED_VALUES_HINT}
                aria-label={i18n.EXCLUDED_VALUES_HINT}
              />
            </EuiFlexItem>
          </EuiFlexGroup>
        ),
        render: ({ path, enabled, excludedValues = [] }: ObservableTypePath) => (
          <ExcludedValuesField
            path={path}
            typeKey={typeKey}
            excludedValues={excludedValues}
            enabled={enabled}
            disabled={disabled}
            onChange={updateExcludedValues}
          />
        ),
      },
      {
        name: (
          <EuiScreenReaderOnly>
            <span>{i18n.ACTIONS_COLUMN}</span>
          </EuiScreenReaderOnly>
        ),
        width: '48px',
        render: ({ path }: ObservableTypePath) =>
          defaultPaths?.has(path) ? null : (
            <EuiToolTip content={i18n.REMOVE_FIELD(path)} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="trash"
                color="danger"
                aria-label={i18n.REMOVE_FIELD(path)}
                isDisabled={disabled}
                onClick={() => changePaths(paths.filter((entry) => entry.path !== path))}
                data-test-subj={`observable-type-path-remove-${typeKey}-${path}`}
              />
            </EuiToolTip>
          ),
      },
    ],
    [changePaths, defaultPaths, disabled, paths, typeKey, updateExcludedValues]
  );

  return (
    <div css={fullWidthCss}>
      {paths.length > 0 ? (
        <>
          <EuiBasicTable
            tableCaption={i18n.FIELDS_TABLE_CAPTION}
            items={[...paths]}
            itemId="path"
            columns={columns}
            cellProps={cellProps}
            compressed
            hasBackground={false}
            data-test-subj={`observable-type-paths-${typeKey}`}
          />
          <EuiSpacer size="s" />
        </>
      ) : null}
      <EuiFormRow
        fullWidth
        label={i18n.ADD_FIELD_LABEL}
        isInvalid={isDuplicate && trimmedNewPath.length > 0}
        error={i18n.DUPLICATE_FIELD}
        helpText={
          isLimitReached ? i18n.MAX_FIELDS_LIMIT(MAX_OBSERVABLE_TYPE_PATHS) : i18n.ADD_FIELD_HELP
        }
      >
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem>
            <EuiFieldText
              fullWidth
              value={newPath}
              placeholder={i18n.FIELD_NAME_PLACEHOLDER}
              aria-label={i18n.ADD_FIELD_LABEL}
              maxLength={MAX_OBSERVABLE_TYPE_PATH_LENGTH}
              disabled={disabled || isLimitReached}
              isInvalid={isDuplicate && trimmedNewPath.length > 0}
              onChange={(event) => {
                setNewPath(event.target.value);
                setPendingPath(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addPath();
                }
              }}
              data-test-subj={`observable-type-path-input-${typeKey}`}
            />
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButton
              fill
              color="primary"
              iconType="plusCircle"
              isDisabled={disabled || !canAddPath}
              onClick={addPath}
              data-test-subj={`observable-type-add-path-${typeKey}`}
            >
              {i18n.ADD_FIELD}
            </EuiButton>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFormRow>
    </div>
  );
};

ObservableTypePathsTableComponent.displayName = 'ObservableTypePathsTable';

export const ObservableTypePathsTable = memo(ObservableTypePathsTableComponent);
