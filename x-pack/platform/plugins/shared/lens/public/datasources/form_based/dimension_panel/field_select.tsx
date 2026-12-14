/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { partition } from 'lodash';
import React, { useMemo, type FC } from 'react';
import { i18n } from '@kbn/i18n';
import type { EuiComboBoxOptionOption, EuiComboBoxProps } from '@elastic/eui';
import { useExistingFieldsReader } from '@kbn/unified-field-list/src/hooks/use_existing_fields';
import type {
  FieldOption as VisFieldOption,
  FieldOptionValue,
} from '@kbn/visualization-ui-components';
import { FieldPicker } from '@kbn/visualization-ui-components';
import { getFieldIconType } from '@kbn/field-utils';
import type { IndexPattern } from '@kbn/lens-common';
import type { OperationType } from '../form_based';
import type { OperationSupportMatrix } from './operation_support';
import { getFirstValue } from '../pure_utils';
import { fieldContainsData } from '../../../shared_components/dataview_picker/helpers';

export type FieldChoiceWithOperationType = FieldOptionValue & {
  operationType: OperationType;
};

export interface FieldSelectProps extends EuiComboBoxProps<EuiComboBoxOptionOption['value']> {
  currentIndexPattern: IndexPattern;
  selectedOperationType?: OperationType;
  selectedField?: string;
  incompleteOperation?: OperationType;
  operationByField: OperationSupportMatrix['operationByField'];
  onChoose: (choice: FieldChoiceWithOperationType) => void;
  onDeleteColumn?: () => void;
  fieldIsInvalid: boolean;
  markAllFieldsCompatible?: boolean;
  'data-test-subj'?: string;
  showTimeSeriesDimensions: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
}

export const FieldSelect: FC<FieldSelectProps> = ({
  currentIndexPattern,
  incompleteOperation,
  selectedOperationType,
  selectedField,
  operationByField,
  onChoose,
  onDeleteColumn,
  fieldIsInvalid,
  markAllFieldsCompatible,
  ['data-test-subj']: dataTestSub,
  showTimeSeriesDimensions,
  ['aria-describedby']: ariaDescribedby,
  ['aria-label']: ariaLabel,
}) => {
  const { hasFieldData } = useExistingFieldsReader();
  const memoizedFieldOptions = useMemo(() => {
    const fields = [...operationByField.keys()].sort();

    const currentOperationType = incompleteOperation ?? selectedOperationType;

    function isCompatibleWithCurrentOperation(fieldName: string) {
      return !currentOperationType || operationByField.get(fieldName)?.has(currentOperationType);
    }

    const [specialFields, normalFields] = partition(
      fields,
      (field) => currentIndexPattern.getFieldByName(field)?.type === 'document'
    );

    function containsData(fieldName: string) {
      return fieldContainsData(fieldName, currentIndexPattern, hasFieldData);
    }

    interface FieldOption {
      label: string;
      value: { type: 'field'; field: string; dataType: string | undefined; operationType: string };
      exists: boolean;
      compatible: number;
      'data-test-subj': string;
    }

    function fieldNamesToOptions(items: string[]): FieldOption[] {
      return (
        items
          // using .reduce() here instead of .filter().map() for better type handling
          .reduce<FieldOption[]>((fieldOptions, field) => {
            const fieldInstance = currentIndexPattern.getFieldByName(field);
            const fallbackOperationType = getFirstValue(operationByField.get(field));

            if (fieldInstance?.displayName && fallbackOperationType !== undefined) {
              const compatible =
                markAllFieldsCompatible || isCompatibleWithCurrentOperation(field) ? 1 : 0;
              const exists = containsData(field);

              fieldOptions.push({
                label: fieldInstance.displayName,
                value: {
                  type: 'field' as const,
                  field,
                  dataType: getFieldIconType(fieldInstance),
                  // Use the operation directly, or choose the first compatible operation.
                  // All fields are guaranteed to have at least one operation because they
                  // won't appear in the list otherwise
                  operationType:
                    currentOperationType && isCompatibleWithCurrentOperation(field)
                      ? currentOperationType
                      : fallbackOperationType,
                },
                exists,
                compatible,
                'data-test-subj': `lns-fieldOption${compatible ? '' : 'Incompatible'}-${field}`,
              });
            }

            return fieldOptions;
          }, [])
          .sort((a, b) => b.compatible - a.compatible)
      );
    }

    const [metaFields, nonMetaFields] = partition(
      normalFields,
      (field) => currentIndexPattern.getFieldByName(field)?.meta
    );
    const [availableFields, emptyFields] = partition(nonMetaFields, containsData);

    const constructFieldsOptions = (
      fieldsArr: string[],
      label: string
    ): { label: string; options: FieldOption[] } | false =>
      fieldsArr.length > 0 && {
        label,
        options: fieldNamesToOptions(fieldsArr),
      };

    const isTimeSeriesFields = (field: string) => {
      return (
        showTimeSeriesDimensions && currentIndexPattern.getFieldByName(field)?.timeSeriesDimension
      );
    };

    const [availableTimeSeriesFields, availableNonTimeseriesFields] = partition(
      availableFields,
      isTimeSeriesFields
    );
    const [emptyTimeSeriesFields, emptyNonTimeseriesFields] = partition(
      emptyFields,
      isTimeSeriesFields
    );

    const timeSeriesFieldsOptions = constructFieldsOptions(
      // This group includes both available and empty fields
      availableTimeSeriesFields.concat(emptyTimeSeriesFields),
      i18n.translate('xpack.lens.indexPattern.timeSeriesFieldsLabel', {
        defaultMessage: 'Time series dimensions',
      })
    );

    const availableFieldsOptions = constructFieldsOptions(
      availableNonTimeseriesFields,
      i18n.translate('xpack.lens.indexPattern.availableFieldsLabel', {
        defaultMessage: 'Available fields',
      })
    );

    const emptyFieldsOptions = constructFieldsOptions(
      emptyNonTimeseriesFields,
      i18n.translate('xpack.lens.indexPattern.emptyFieldsLabel', {
        defaultMessage: 'Empty fields',
      })
    );

    const metaFieldsOptions = constructFieldsOptions(
      metaFields,
      i18n.translate('xpack.lens.indexPattern.metaFieldsLabel', {
        defaultMessage: 'Meta fields',
      })
    );

    return [
      ...fieldNamesToOptions(specialFields),
      timeSeriesFieldsOptions,
      availableFieldsOptions,
      emptyFieldsOptions,
      metaFieldsOptions,
    ].filter(Boolean);
  }, [
    operationByField,
    incompleteOperation,
    selectedOperationType,
    currentIndexPattern,
    hasFieldData,
    markAllFieldsCompatible,
    showTimeSeriesDimensions,
  ]);

  const selectedFieldLabel = selectedField
    ? (currentIndexPattern.getFieldByName(selectedField)?.displayName ?? selectedField)
    : undefined;

  const activeField: EuiComboBoxOptionOption<FieldChoiceWithOperationType> | undefined =
    selectedOperationType && selectedField
      ? {
          label: selectedFieldLabel ?? selectedField,
          value: {
            type: 'field',
            field: selectedField,
            operationType: selectedOperationType,
          },
        }
      : undefined;

  return (
    <FieldPicker<FieldChoiceWithOperationType>
      activeField={activeField}
      options={memoizedFieldOptions as Array<VisFieldOption<FieldChoiceWithOperationType>>}
      onChoose={(choice) => {
        if (choice && choice.field !== selectedField) {
          onChoose(choice);
        }
      }}
      onDelete={onDeleteColumn}
      fieldIsInvalid={Boolean(incompleteOperation || fieldIsInvalid)}
      data-test-subj={dataTestSub ?? 'indexPattern-dimension-field'}
      // Functional tests wait on the committed combo label, not the input value
      // (setElement types the filter before the option click lands).
      data-selected-field={selectedFieldLabel}
      aria-describedby={ariaDescribedby}
      aria-label={ariaLabel}
    />
  );
};
