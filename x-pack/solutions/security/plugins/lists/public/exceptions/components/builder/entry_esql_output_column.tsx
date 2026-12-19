/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import type { EuiComboBoxOptionOption } from '@elastic/eui';
import {
  EuiComboBox,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiTextColor,
} from '@elastic/eui';
import styled from '@emotion/styled';
import { ListOperatorTypeEnum as OperatorTypeEnum } from '@kbn/securitysolution-io-ts-list-types';
import type { BuilderEntry, OperatorOption } from '@kbn/securitysolution-list-utils';
import {
  ESQL_OUTPUT_COLUMN_OPERATORS,
  getEntryOnEsqlOutputColumnFieldChange,
  getEntryOnEsqlOutputColumnOperatorChange,
  getEntryOnEsqlOutputColumnValueChange,
  getEsqlOutputColumnOperator,
  isEsqlOutputColumnEntryComplete,
} from '@kbn/securitysolution-list-utils';
import {
  MAX_WILDCARD_LENGTH,
  NULL_COLUMN_TYPE,
  getEntryColumnTypeProblem,
} from '@kbn/securitysolution-exceptions-common/rule_result_fields';

import { getEmptyValue } from '../../../common/empty_value';

import type { EsqlOutputColumnOption } from './esql_output_column_option';
import type { EntryFieldError } from './reducer';
import { useReportEntryError } from './use_report_entry_error';
import * as i18n from './translations';

const SINGLE_SELECTION = { asPlainText: true };
const FIXED_WIDTH_STYLE = { width: '150px' };
const NO_COLUMNS: readonly EsqlOutputColumnOption[] = [];
const MAX_VALUES_IN_WARNING = 3;
const MAX_VALUE_LENGTH_IN_WARNING = 30;

const FieldFlexItem = styled(EuiFlexItem)`
  overflow: hidden;
`;

// A value that the warning quotes can be a long word with no place to break, and the item of the field clips what does not fit
const WarningText = styled(EuiTextColor)`
  overflow-wrap: anywhere;
`;

export interface EsqlOutputColumnEntryItemProps {
  entry: BuilderEntry;
  entryIndex: number;
  exceptionItemIndex: number;
  /**
   * The columns that the query of the rule returns. Without this prop the field is a plain text box. With it, even with no columns (the
   * request failed), the field is a combo box where the user can type any name.
   */
  ruleResultFields?: readonly EsqlOutputColumnOption[];
  isDisabled?: boolean;
  isLoadingRuleResultFields?: boolean;
  onChange: (entry: BuilderEntry, entryIndex: number) => void;
  /** Reports whether the entry has an error, which holds the save of the form. Without it, an entry that is not finished has no error. */
  setErrorsExist?: (arg: EntryFieldError) => void;
  showLabel: boolean;
}

const getValues = (entry: BuilderEntry): string[] =>
  'value' in entry && Array.isArray(entry.value) ? entry.value : [];

const getValue = (entry: BuilderEntry): string =>
  'value' in entry && typeof entry.value === 'string' ? entry.value : '';

/**
 * An entry that the user started and did not finish is not saved, which would exclude more rows than the form shows. It has an error that
 * holds the save and says what is missing. An entry with nothing in it has no error, and is not saved either.
 */
const useUnfinishedEntryErrors = (
  entry: BuilderEntry,
  setErrorsExist?: (arg: EntryFieldError) => void
): { fieldError?: string; valueError?: string } => {
  const hasField = (entry.field ?? '') !== '';
  const hasValue = getValue(entry) !== '' || getValues(entry).length > 0;
  const isUnfinished = (hasField || hasValue) && !isEsqlOutputColumnEntryComplete(entry);
  useReportEntryError({ entryId: entry.id, hasError: isUnfinished, setErrorsExist });

  if (!isUnfinished) {
    return {};
  }
  return hasField
    ? { valueError: i18n.ESQL_OUTPUT_COLUMN_VALUE_REQUIRED }
    : { fieldError: i18n.ESQL_OUTPUT_COLUMN_FIELD_REQUIRED };
};

const quoteValueForWarning = (value: string): string =>
  `"${
    value.length > MAX_VALUE_LENGTH_IN_WARNING
      ? `${value.slice(0, MAX_VALUE_LENGTH_IN_WARNING)}...`
      : value
  }"`;

/**
 * What the rule does with the entry, when the type of its column is known: the rule fails before the query runs for a column of a type that
 * is not supported, an operator that the type does not support and a value that cannot be written for the type. A column that the query does
 * not output, or that holds no value (type null), makes no warning, because the rule does not apply the entry and does not fail on it.
 */
const getFieldWarning = ({
  entry,
  columns,
  operatorMessage,
}: {
  entry: BuilderEntry;
  columns: readonly EsqlOutputColumnOption[];
  operatorMessage: string;
}): string | undefined => {
  // The API refuses a pattern that is too long when the item is saved, whatever the column is
  if (entry.type === OperatorTypeEnum.WILDCARD && getValue(entry).length > MAX_WILDCARD_LENGTH) {
    return i18n.ESQL_OUTPUT_COLUMN_WILDCARD_TOO_LONG_WARNING(MAX_WILDCARD_LENGTH);
  }
  const column =
    entry.field == null || entry.field === ''
      ? undefined
      : columns.find(({ name }) => name === entry.field);
  if (column == null || column.type === NULL_COLUMN_TYPE) {
    return undefined;
  }
  const type = column.type ?? 'unknown';
  if (!column.supported) {
    return i18n.ESQL_OUTPUT_COLUMN_TYPE_NOT_SUPPORTED_WARNING(type);
  }
  const problem = getEntryColumnTypeProblem({
    columnType: type,
    entryType: entry.type,
    value: 'value' in entry ? entry.value : undefined,
  });
  if (problem?.kind === 'operator_not_supported') {
    return i18n.ESQL_OUTPUT_COLUMN_OPERATOR_NOT_SUPPORTED_WARNING(operatorMessage, type);
  }
  if (problem?.kind === 'value_not_supported') {
    return i18n.ESQL_OUTPUT_COLUMN_VALUE_NOT_SUPPORTED_WARNING({
      count: problem.values.length,
      more: Math.max(problem.values.length - MAX_VALUES_IN_WARNING, 0),
      type,
      values: problem.values.slice(0, MAX_VALUES_IN_WARNING).map(quoteValueForWarning).join(', '),
    });
  }
  return undefined;
};

/**
 * An entry of an item that applies to the ES|QL output columns. The field is the name of a column that the query returns.
 * It is a combo box that suggests the columns of the rule query when the form can read them, and a text box otherwise. Either way,
 * the user can enter any name. The type of the column is only known when the rule runs, and the rule fails then if the value cannot be written for it.
 */
export const BuilderEsqlOutputColumnEntryItem: React.FC<EsqlOutputColumnEntryItemProps> = ({
  entry,
  entryIndex,
  exceptionItemIndex,
  ruleResultFields,
  isDisabled = false,
  isLoadingRuleResultFields = false,
  onChange,
  setErrorsExist,
  showLabel,
}): JSX.Element => {
  const operator = getEsqlOutputColumnOperator(entry);
  const { fieldError, valueError } = useUnfinishedEntryErrors(entry, setErrorsExist);
  const ariaLabel = useCallback(
    (name: string): string => i18n.EXCEPTION_ITEM_ARIA_LABEL(name, exceptionItemIndex, entryIndex),
    [exceptionItemIndex, entryIndex]
  );

  const handleFieldChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      onChange(getEntryOnEsqlOutputColumnFieldChange(entry, event.target.value), entryIndex);
    },
    [entry, entryIndex, onChange]
  );
  // The name of a column has no leading or trailing spaces, and typing them in the text box would only make an entry that never matches
  const handleFieldTextBlur = useCallback((): void => {
    const field = entry.field ?? '';
    if (field !== field.trim()) {
      onChange(getEntryOnEsqlOutputColumnFieldChange(entry, field.trim()), entryIndex);
    }
  }, [entry, entryIndex, onChange]);

  const hasFieldSuggestions = ruleResultFields != null;
  const columns = ruleResultFields ?? NO_COLUMNS;
  const hasColumnsToSuggest = isLoadingRuleResultFields || columns.length > 0;
  const fieldOptions = useMemo(
    (): EuiComboBoxOptionOption[] =>
      columns.map(({ name, type, supported }) => ({
        // A column of a type that is not supported is listed with a note and can be selected. The field then warns about what the rule does.
        append:
          type == null ? undefined : (
            <EuiTextColor color="subdued">
              {supported || type === NULL_COLUMN_TYPE
                ? type
                : i18n.ESQL_OUTPUT_COLUMN_TYPE_NOT_SUPPORTED(type)}
            </EuiTextColor>
          ),
        key: name,
        label: name,
      })),
    [columns]
  );
  const fieldWarning = useMemo(
    (): string | undefined =>
      getFieldWarning({ columns, entry, operatorMessage: operator.message }),
    [entry, columns, operator.message]
  );
  const selectedFieldOptions = useMemo((): EuiComboBoxOptionOption[] => {
    const field = entry.field ?? '';
    if (field === '') {
      return [];
    }
    // The selected column shows its type without the note, because the warning under the field says what the rule does with it.
    // A name that is not in the suggestions stays selected, because any column name is accepted.
    const column = columns.find(({ name }) => name === field);
    return [
      column?.type == null
        ? { label: field }
        : {
            append: <EuiTextColor color="subdued">{column.type}</EuiTextColor>,
            key: field,
            label: field,
          },
    ];
  }, [entry.field, columns]);
  const handleFieldSelect = useCallback(
    ([selected]: EuiComboBoxOptionOption[]): void => {
      onChange(getEntryOnEsqlOutputColumnFieldChange(entry, selected?.label ?? ''), entryIndex);
    },
    [entry, entryIndex, onChange]
  );
  // The combo box also calls this when the user leaves it with text that was not entered, so the text becomes the name of the column
  const handleCreateField = useCallback(
    (searchValue: string): void => {
      const field = searchValue.trim();
      if (field !== '') {
        onChange(getEntryOnEsqlOutputColumnFieldChange(entry, field), entryIndex);
      }
    },
    [entry, entryIndex, onChange]
  );

  const operatorOptions = useMemo(
    (): Array<EuiComboBoxOptionOption<OperatorOption>> =>
      ESQL_OUTPUT_COLUMN_OPERATORS.map((option) => ({ label: option.message, value: option })),
    []
  );
  const selectedOperatorOptions = useMemo(
    () => operatorOptions.filter(({ value }) => value === operator),
    [operatorOptions, operator]
  );
  const handleOperatorChange = useCallback(
    ([selected]: Array<EuiComboBoxOptionOption<OperatorOption>>): void => {
      if (selected?.value) {
        onChange(getEntryOnEsqlOutputColumnOperatorChange(entry, selected.value), entryIndex);
      }
    },
    [entry, entryIndex, onChange]
  );

  const handleValueChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>): void => {
      onChange(getEntryOnEsqlOutputColumnValueChange(entry, event.target.value), entryIndex);
    },
    [entry, entryIndex, onChange]
  );
  const handleValuesChange = useCallback(
    (selected: EuiComboBoxOptionOption[]): void => {
      onChange(
        getEntryOnEsqlOutputColumnValueChange(
          entry,
          selected.map(({ label }) => label)
        ),
        entryIndex
      );
    },
    [entry, entryIndex, onChange]
  );
  const handleCreateValue = useCallback(
    (searchValue: string): void => {
      const value = searchValue.trim();
      if (value !== '' && !getValues(entry).includes(value)) {
        onChange(
          getEntryOnEsqlOutputColumnValueChange(entry, [...getValues(entry), value]),
          entryIndex
        );
      }
    },
    [entry, entryIndex, onChange]
  );

  const selectedValueOptions = useMemo(
    (): EuiComboBoxOptionOption[] => getValues(entry).map((label) => ({ label })),
    [entry]
  );

  const renderValue = (): JSX.Element => {
    switch (entry.type) {
      case OperatorTypeEnum.MATCH_ANY:
        return (
          <EuiComboBox
            noSuggestions
            fullWidth
            isDisabled={isDisabled}
            placeholder={i18n.ESQL_OUTPUT_COLUMN_VALUES_PLACEHOLDER}
            selectedOptions={selectedValueOptions}
            onChange={handleValuesChange}
            onCreateOption={handleCreateValue}
            aria-label={ariaLabel(i18n.VALUE)}
            data-test-subj="exceptionBuilderEsqlEntryValueMatchAny"
          />
        );
      case OperatorTypeEnum.EXISTS:
        return (
          <EuiFieldText
            fullWidth
            disabled
            placeholder={getEmptyValue()}
            aria-label={ariaLabel(i18n.VALUE)}
            data-test-subj="exceptionBuilderEsqlEntryValueExists"
          />
        );
      default:
        return (
          <EuiFieldText
            fullWidth
            disabled={isDisabled}
            placeholder={i18n.ESQL_OUTPUT_COLUMN_VALUE_PLACEHOLDER}
            value={getValue(entry)}
            onChange={handleValueChange}
            aria-label={ariaLabel(i18n.VALUE)}
            data-test-subj="exceptionBuilderEsqlEntryValue"
          />
        );
    }
  };

  const renderFieldHelpText = (): React.ReactNode => {
    if (fieldWarning != null) {
      return (
        <WarningText color="warning" data-test-subj="exceptionBuilderEsqlEntryFieldWarning">
          {fieldWarning}
        </WarningText>
      );
    }
    if (!showLabel) {
      return undefined;
    }
    return hasFieldSuggestions && hasColumnsToSuggest
      ? i18n.ESQL_OUTPUT_COLUMN_FIELD_SUGGESTIONS_HELP_TEXT
      : i18n.ESQL_OUTPUT_COLUMN_FIELD_HELP_TEXT;
  };

  return (
    <EuiFlexGroup
      direction="row"
      gutterSize="s"
      alignItems="flexStart"
      data-test-subj="exceptionItemEntryContainer"
    >
      <FieldFlexItem grow={4}>
        <EuiFormRow
          fullWidth
          label={showLabel ? i18n.FIELD : ''}
          isInvalid={fieldError != null}
          error={fieldError}
          helpText={renderFieldHelpText()}
        >
          {hasFieldSuggestions ? (
            <EuiComboBox
              fullWidth
              isClearable
              isDisabled={isDisabled}
              isCaseSensitive
              isLoading={isLoadingRuleResultFields}
              noSuggestions={!hasColumnsToSuggest}
              placeholder={
                hasColumnsToSuggest
                  ? i18n.ESQL_OUTPUT_COLUMN_FIELD_SELECT_PLACEHOLDER
                  : i18n.ESQL_OUTPUT_COLUMN_FIELD_PLACEHOLDER
              }
              options={fieldOptions}
              selectedOptions={selectedFieldOptions}
              singleSelection={SINGLE_SELECTION}
              onChange={handleFieldSelect}
              onCreateOption={handleCreateField}
              aria-label={ariaLabel(i18n.FIELD)}
              data-test-subj="exceptionBuilderEsqlEntryFieldComboBox"
            />
          ) : (
            <EuiFieldText
              fullWidth
              disabled={isDisabled}
              placeholder={i18n.ESQL_OUTPUT_COLUMN_FIELD_PLACEHOLDER}
              value={entry.field ?? ''}
              onChange={handleFieldChange}
              onBlur={handleFieldTextBlur}
              aria-label={ariaLabel(i18n.FIELD)}
              data-test-subj="exceptionBuilderEsqlEntryField"
            />
          )}
        </EuiFormRow>
      </FieldFlexItem>
      <EuiFlexItem grow={false}>
        <EuiFormRow label={showLabel ? i18n.OPERATOR : ''}>
          <EuiComboBox
            isClearable={false}
            isDisabled={isDisabled}
            options={operatorOptions}
            selectedOptions={selectedOperatorOptions}
            singleSelection={SINGLE_SELECTION}
            onChange={handleOperatorChange}
            style={FIXED_WIDTH_STYLE}
            aria-label={ariaLabel(i18n.OPERATOR)}
            data-test-subj="exceptionBuilderEsqlEntryOperator"
          />
        </EuiFormRow>
      </EuiFlexItem>
      <FieldFlexItem grow={5}>
        <EuiFormRow
          fullWidth
          label={showLabel ? i18n.VALUE : ''}
          isInvalid={valueError != null}
          error={valueError}
        >
          {renderValue()}
        </EuiFormRow>
      </FieldFlexItem>
    </EuiFlexGroup>
  );
};

BuilderEsqlOutputColumnEntryItem.displayName = 'BuilderEsqlOutputColumnEntryItem';
