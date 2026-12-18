/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MutableRefObject } from 'react';
import React, { useCallback, useRef, useState } from 'react';
import {
  EuiButton,
  EuiButtonIcon,
  EuiFieldPassword,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiSpacer,
  EuiToolTip,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { FieldHook } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import { UseField } from '@kbn/es-ui-shared-plugin/static/forms/hook_form_lib';
import type { z } from '@kbn/zod/v4';
import type { BaseWidgetProps } from '../types';

type KeyValueWidgetProps = BaseWidgetProps<z.ZodType>;

interface Row {
  id: number;
  key: string;
  value: string;
}

const translations = {
  keyLabel: i18n.translate('responseOpsFormGenerator.keyValue.keyLabel', {
    defaultMessage: 'Key',
  }),
  valueLabel: i18n.translate('responseOpsFormGenerator.keyValue.valueLabel', {
    defaultMessage: 'Value',
  }),
  addButton: i18n.translate('responseOpsFormGenerator.keyValue.addButton', {
    defaultMessage: 'Add',
  }),
  deleteButton: i18n.translate('responseOpsFormGenerator.keyValue.deleteButton', {
    defaultMessage: 'Delete',
  }),
  duplicateKey: i18n.translate('responseOpsFormGenerator.keyValue.duplicateKey', {
    defaultMessage: 'Keys must be unique',
  }),
  missingKey: i18n.translate('responseOpsFormGenerator.keyValue.missingKey', {
    defaultMessage: 'A key is required',
  }),
};

const DEFAULT_MAX_ITEMS = 50;

// The field value is a plain record; rows with an empty key are kept in the editor only.
const toRecord = (rows: Row[]): Record<string, string> =>
  Object.fromEntries(rows.filter(({ key }) => key !== '').map(({ key, value }) => [key, value]));

const toRows = (value: unknown): Row[] =>
  Object.entries(value && typeof value === 'object' ? (value as Record<string, string>) : {}).map(
    ([key, itemValue], id) => ({ id, key, value: String(itemValue) })
  );

interface KeyValueEditorProps {
  field: FieldHook<Record<string, string> | undefined>;
  readOnly: boolean;
  sensitive: boolean;
  maxItems: number;
  label?: string;
  helpText?: string;
  /** The row problem that blocks saving, read by the field's validation. */
  rowError: MutableRefObject<string | undefined>;
}

const getRowError = (rows: Row[]): string | undefined => {
  const keys = rows.map(({ key }) => key).filter((key) => key !== '');
  if (new Set(keys).size < keys.length) return translations.duplicateKey;
  return rows.some(({ key, value }) => key === '' && value !== '')
    ? translations.missingKey
    : undefined;
};

const KeyValueEditor: React.FC<KeyValueEditorProps> = ({
  field,
  readOnly,
  sensitive,
  maxItems,
  label,
  helpText,
  rowError,
}) => {
  const [rows, setRows] = useState<Row[]>(() => toRows(field.value));
  const nextId = useRef(rows.length);

  const update = useCallback(
    (next: Row[]) => {
      setRows(next);
      rowError.current = getRowError(next);
      const record = toRecord(next);
      field.setValue(Object.keys(record).length > 0 ? record : undefined);
    },
    [field, rowError]
  );

  const setRowPart = (id: number, part: Partial<Pick<Row, 'key' | 'value'>>) =>
    update(rows.map((item) => (item.id === id ? { ...item, ...part } : item)));

  const errorMessage = field.errors[0]?.message;
  const keyCounts = rows.reduce<Record<string, number>>(
    (counts, { key }) => ({ ...counts, [key]: (counts[key] ?? 0) + 1 }),
    {}
  );

  return (
    <EuiFormRow
      label={label}
      helpText={helpText}
      isInvalid={Boolean(errorMessage)}
      error={errorMessage}
      fullWidth
      data-test-subj={`${field.path}-keyValue`}
    >
      <>
        {rows.map((row, index) => {
          const isDuplicate = row.key !== '' && keyCounts[row.key] > 1;
          const isMissingKey = row.key === '' && row.value !== '';
          const isRowInvalid = isDuplicate || isMissingKey;
          return (
            <React.Fragment key={row.id}>
              {index > 0 ? <EuiSpacer size="s" /> : null}
              <EuiFlexGroup gutterSize="s" alignItems="flexStart" responsive={false}>
                <EuiFlexItem>
                  <EuiFormRow
                    isInvalid={isRowInvalid}
                    error={isDuplicate ? translations.duplicateKey : translations.missingKey}
                    fullWidth
                  >
                    <EuiFieldText
                      aria-label={translations.keyLabel}
                      placeholder={translations.keyLabel}
                      value={row.key}
                      readOnly={readOnly}
                      isInvalid={isRowInvalid}
                      fullWidth
                      onChange={(event) => setRowPart(row.id, { key: event.target.value })}
                      data-test-subj={`${field.path}-key-${index}`}
                    />
                  </EuiFormRow>
                </EuiFlexItem>
                <EuiFlexItem>
                  <EuiFormRow fullWidth>
                    {sensitive ? (
                      <EuiFieldPassword
                        type="dual"
                        aria-label={translations.valueLabel}
                        placeholder={translations.valueLabel}
                        value={row.value}
                        readOnly={readOnly}
                        fullWidth
                        onChange={(event) => setRowPart(row.id, { value: event.target.value })}
                        data-test-subj={`${field.path}-value-${index}`}
                      />
                    ) : (
                      <EuiFieldText
                        aria-label={translations.valueLabel}
                        placeholder={translations.valueLabel}
                        value={row.value}
                        readOnly={readOnly}
                        fullWidth
                        onChange={(event) => setRowPart(row.id, { value: event.target.value })}
                        data-test-subj={`${field.path}-value-${index}`}
                      />
                    )}
                  </EuiFormRow>
                </EuiFlexItem>
                {readOnly ? null : (
                  <EuiFlexItem grow={false}>
                    <EuiToolTip content={translations.deleteButton} disableScreenReaderOutput>
                      <EuiButtonIcon
                        iconType="minusCircle"
                        color="danger"
                        aria-label={translations.deleteButton}
                        onClick={() => update(rows.filter((item) => item.id !== row.id))}
                        data-test-subj={`${field.path}-remove-${index}`}
                      />
                    </EuiToolTip>
                  </EuiFlexItem>
                )}
              </EuiFlexGroup>
            </React.Fragment>
          );
        })}
        {readOnly || rows.length >= maxItems ? null : (
          <>
            {rows.length > 0 ? <EuiSpacer size="s" /> : null}
            <EuiButton
              size="s"
              iconType="plusCircle"
              onClick={() => {
                update([...rows, { id: nextId.current++, key: '', value: '' }]);
              }}
              data-test-subj={`${field.path}-add`}
            >
              {translations.addButton}
            </EuiButton>
          </>
        )}
      </>
    </EuiFormRow>
  );
};

/** Edits a record of string keys and values as rows. A `sensitive` schema masks the values. */
export const KeyValueWidget: React.FC<KeyValueWidgetProps> = ({
  path,
  schema,
  fieldConfig,
  formConfig,
  meta,
}) => {
  const { sensitive, maxItems, helpText } = meta.getMeta(schema) as {
    sensitive?: boolean;
    maxItems?: number;
    helpText?: string;
  };
  const { label, ...config } = fieldConfig;
  // A record cannot hold a duplicate or a missing key, so those rows are checked here.
  const rowError = useRef<string>();
  const validations = [
    ...(config.validations ?? []),
    { validator: () => (rowError.current ? { message: rowError.current } : undefined) },
  ];

  return (
    <UseField
      path={path}
      config={{ ...config, validations }}
      component={KeyValueEditor}
      componentProps={{
        readOnly: formConfig.disabled === true,
        sensitive: sensitive === true,
        maxItems: maxItems ?? DEFAULT_MAX_ITEMS,
        label: label as string | undefined,
        helpText,
        rowError,
      }}
    />
  );
};
