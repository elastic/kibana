/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiButton,
  EuiButtonIcon,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
  EuiText,
  EuiTextArea,
  EuiToolTip,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { i18n } from '@kbn/i18n';
import {
  coerceConstantValue,
  type ConstantField,
  type ConstantType,
  type OutputField,
} from './workflow_settings_fields_model';
import {
  schemaPropertyNameErrorMessage,
  useNameDraft,
  validateSchemaPropertyName,
} from '../../../shared/ui/schema_property_builder';

const SettingsEntryOutputFieldsLazy = React.lazy(async () => {
  const module = await import('./settings_entry_output_fields');
  return { default: module.SettingsEntryOutputFields };
});

export type SettingsEntryKind = 'constant' | 'output';
export type SettingsEntryMode = 'committed' | 'draft';

const CONSTANT_TYPE_OPTIONS: Array<{ value: ConstantType; text: string }> = [
  { value: 'string', text: 'string' },
  { value: 'number', text: 'number' },
  { value: 'boolean', text: 'boolean' },
  { value: 'object', text: 'object' },
  { value: 'array', text: 'array' },
];

interface SettingsEntryRowSharedProps {
  readonly readOnly?: boolean;
}

export type ConstantSettingsEntryRowProps = SettingsEntryRowSharedProps & {
  readonly kind: 'constant';
  readonly field: ConstantField;
  readonly siblings: readonly ConstantField[];
};

export type OutputSettingsEntryRowProps = SettingsEntryRowSharedProps & {
  readonly kind: 'output';
  readonly field: OutputField;
  readonly siblings: readonly OutputField[];
};

// Each callback takes the field type of its `kind`, so a caller handles only what it renders.
export type CommittedSettingsEntryRowProps = (
  | (ConstantSettingsEntryRowProps & { readonly onChange: (next: ConstantField) => void })
  | (OutputSettingsEntryRowProps & { readonly onChange: (next: OutputField) => void })
) & {
  readonly mode: 'committed';
  readonly onRequestDelete: () => void;
};

export type DraftSettingsEntryRowProps = (
  | (ConstantSettingsEntryRowProps & { readonly onCommit: (next: ConstantField) => void })
  | (OutputSettingsEntryRowProps & { readonly onCommit: (next: OutputField) => void })
) & {
  readonly mode: 'draft';
  readonly onDiscard: () => void;
};

export type SettingsEntryRowProps = CommittedSettingsEntryRowProps | DraftSettingsEntryRowProps;

const SummaryLine = ({
  displayName,
  typeLabel,
}: {
  readonly displayName: string;
  readonly typeLabel: string;
}) => (
  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiText size="s">
        <code>{displayName}</code>
      </EuiText>
    </EuiFlexItem>
    <EuiFlexItem grow={false}>
      <EuiText size="s" color="subdued">
        {`· ${typeLabel}`}
      </EuiText>
    </EuiFlexItem>
  </EuiFlexGroup>
);

/** What a constant's value says, as an error to show: `undefined` when it is a value of its type. */
const constantValueError = (field: ConstantField): string | undefined => {
  const coerced = coerceConstantValue(field.type, field.value);
  if (coerced.ok) return undefined;
  return coerced.error === 'expression'
    ? i18n.translate('workflows.workflowSettingsFlyout.constExpressionError', {
        defaultMessage: 'Constants cannot use {braces} expressions — they are fixed for every run.',
        values: { braces: '{{ }}' },
      })
    : i18n.translate('workflows.workflowSettingsFlyout.constValueError', {
        defaultMessage: 'Enter a valid {type} value.',
        values: { type: field.type },
      });
};

const ConstantFields = ({
  field,
  siblings,
  readOnly,
  deferName,
  onUpdate,
}: {
  readonly field: ConstantField;
  readonly siblings: readonly ConstantField[];
  readonly readOnly?: boolean;
  /** The name is applied when the field is left, because applying it can ask for a confirmation. */
  readonly deferName: boolean;
  readonly onUpdate: (next: ConstantField) => void;
}) => {
  const nameInput = useNameDraft(
    field.name,
    // A committed row only takes a name it can be saved under: one that is taken would overwrite the other entry.
    (name) => {
      if (!deferName || validateSchemaPropertyName(name, siblings, field.id) === null) {
        onUpdate({ ...field, name });
      }
    },
    () => deferName
  );
  const nameError = validateSchemaPropertyName(nameInput.value, siblings, field.id);
  const valueError = constantValueError(field);

  return (
    <>
      <EuiFlexGroup gutterSize="m" responsive={false} alignItems="flexStart">
        <EuiFlexItem grow={2}>
          <EuiFormRow
            label={i18n.translate('workflows.workflowSettingsFlyout.constName', {
              defaultMessage: 'Name',
            })}
            helpText={
              field.name.trim()
                ? i18n.translate('workflows.workflowSettingsFlyout.constNameHelp', {
                    defaultMessage: 'Reference as consts.{name}',
                    values: { name: field.name.trim() },
                  })
                : undefined
            }
            isInvalid={nameError != null && nameInput.value.length > 0}
            error={schemaPropertyNameErrorMessage(nameError)}
            fullWidth
          >
            <EuiFieldText
              isInvalid={nameError != null && nameInput.value.length > 0}
              compressed
              fullWidth
              {...nameInput}
              disabled={readOnly}
              data-test-subj={`workflowSettingsConstName-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={1}>
          <EuiFormRow
            label={i18n.translate('workflows.workflowSettingsFlyout.constType', {
              defaultMessage: 'Type',
            })}
            fullWidth
          >
            <EuiSelect
              compressed
              fullWidth
              options={CONSTANT_TYPE_OPTIONS}
              value={field.type}
              disabled={readOnly}
              // The text stays: it is only written once it is a value of the new type.
              onChange={(e) => onUpdate({ ...field, type: e.target.value as ConstantType })}
              data-test-subj={`workflowSettingsConstType-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFormRow
        label={i18n.translate('workflows.workflowSettingsFlyout.constValue', {
          defaultMessage: 'Value',
        })}
        helpText={i18n.translate('workflows.workflowSettingsFlyout.constValueHelp', {
          defaultMessage:
            "Constants don't accept {braces} expressions — they're the same on every run.",
          values: { braces: '{{ }}' },
        })}
        isInvalid={Boolean(valueError)}
        error={valueError}
        fullWidth
      >
        {field.type === 'object' || field.type === 'array' || field.type === 'string' ? (
          <EuiTextArea
            compressed
            fullWidth
            // A string grows with its lines (a multi-line ES|QL query is a common constant); the others are JSON.
            rows={
              field.type === 'string' ? Math.min(Math.max(field.value.split('\n').length, 1), 8) : 4
            }
            value={field.value}
            disabled={readOnly}
            onChange={(e) => onUpdate({ ...field, value: e.target.value })}
            data-test-subj={`workflowSettingsConstValue-${field.id}`}
          />
        ) : (
          <EuiFieldText
            compressed
            fullWidth
            value={field.value}
            disabled={readOnly}
            onChange={(e) => onUpdate({ ...field, value: e.target.value })}
            data-test-subj={`workflowSettingsConstValue-${field.id}`}
          />
        )}
      </EuiFormRow>
    </>
  );
};

const DraftActions = ({
  kind,
  fieldId,
  readOnly,
  canCommit,
  onCommit,
  onDiscard,
}: {
  readonly kind: SettingsEntryKind;
  readonly fieldId: string;
  readonly readOnly?: boolean;
  /** False while the entry has an error: a name that is taken or not valid, a value that is not one. */
  readonly canCommit: boolean;
  readonly onCommit: () => void;
  readonly onDiscard: () => void;
}) => {
  const prefix = kind === 'constant' ? 'workflowSettingsConst' : 'workflowSettingsOutput';

  if (readOnly) {
    return null;
  }

  return (
    <EuiFlexGroup gutterSize="s" alignItems="center" justifyContent="flexEnd" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiButton size="s" onClick={onDiscard} data-test-subj={`${prefix}Discard-${fieldId}`}>
          {i18n.translate('workflows.workflowSettingsFlyout.settingsEntryCancel', {
            defaultMessage: 'Cancel',
          })}
        </EuiButton>
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiButton
          size="s"
          fill
          onClick={onCommit}
          isDisabled={!canCommit}
          data-test-subj={`${prefix}Done-${fieldId}`}
        >
          {i18n.translate('workflows.workflowSettingsFlyout.settingsEntryDone', {
            defaultMessage: 'Done',
          })}
        </EuiButton>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export function SettingsEntryRow(props: SettingsEntryRowProps) {
  const { euiTheme } = useEuiTheme();
  const accordionId = useGeneratedHtmlId({
    prefix: props.kind === 'constant' ? 'workflowConstAcc' : 'workflowOutputAcc',
  });
  const testSubjPrefix =
    props.kind === 'constant' ? 'workflowSettingsConst' : 'workflowSettingsOutput';

  const [draftField, setDraftField] = useState(props.field);
  useEffect(() => {
    setDraftField(props.field);
  }, [props.field]);

  const activeField = props.mode === 'draft' ? draftField : props.field;
  const displayName = activeField.name.trim() || '—';
  const typeLabel = activeField.type;

  const handleUpdate = useCallback(
    (next: ConstantField | OutputField) => {
      if (props.mode === 'draft') {
        setDraftField(next as typeof props.field);
        return;
      }
      if (props.kind === 'constant') {
        props.onChange(next as ConstantField);
      } else {
        props.onChange(next as OutputField);
      }
    },
    [props]
  );

  const entryFields =
    props.kind === 'constant' ? (
      <ConstantFields
        field={activeField as ConstantField}
        siblings={props.siblings as readonly ConstantField[]}
        readOnly={props.readOnly}
        deferName={props.mode === 'committed'}
        onUpdate={handleUpdate}
      />
    ) : (
      <Suspense fallback={null}>
        <SettingsEntryOutputFieldsLazy
          field={activeField as OutputField}
          siblings={props.siblings as readonly OutputField[]}
          readOnly={props.readOnly}
          deferName={props.mode === 'committed'}
          onUpdate={handleUpdate}
        />
      </Suspense>
    );

  if (props.mode === 'draft') {
    const hasError =
      validateSchemaPropertyName(draftField.name, props.siblings, draftField.id) !== null ||
      (props.kind === 'constant' && constantValueError(draftField as ConstantField) !== undefined);
    return (
      <EuiPanel
        hasBorder
        paddingSize="m"
        css={{ marginBottom: euiTheme.size.s }}
        data-test-subj={`${testSubjPrefix}Row-${props.field.id}`}
      >
        <SummaryLine displayName={displayName} typeLabel={typeLabel} />
        <EuiSpacer size="m" />
        {entryFields}
        <EuiSpacer size="m" />
        <DraftActions
          kind={props.kind}
          fieldId={props.field.id}
          readOnly={props.readOnly}
          canCommit={!hasError}
          onCommit={() =>
            props.kind === 'constant'
              ? props.onCommit(draftField as ConstantField)
              : props.onCommit(draftField as OutputField)
          }
          onDiscard={props.onDiscard}
        />
      </EuiPanel>
    );
  }

  const removeLabel =
    props.kind === 'constant'
      ? i18n.translate('workflows.workflowSettingsFlyout.removeConstant', {
          defaultMessage: 'Remove constant',
        })
      : i18n.translate('workflows.workflowSettingsFlyout.removeOutput', {
          defaultMessage: 'Remove output',
        });

  return (
    <EuiPanel hasBorder paddingSize="s" css={{ marginBottom: euiTheme.size.s }}>
      <EuiAccordion
        id={accordionId}
        initialIsOpen={false}
        paddingSize="s"
        buttonContent={<SummaryLine displayName={displayName} typeLabel={typeLabel} />}
        extraAction={
          props.readOnly ? undefined : (
            <EuiToolTip content={removeLabel} disableScreenReaderOutput>
              <EuiButtonIcon
                iconType="trash"
                color="danger"
                aria-label={removeLabel}
                onClick={(e: React.MouseEvent) => {
                  e.stopPropagation();
                  props.onRequestDelete();
                }}
                data-test-subj={`${testSubjPrefix}Remove-${props.field.id}`}
              />
            </EuiToolTip>
          )
        }
        data-test-subj={`${testSubjPrefix}Row-${props.field.id}`}
      >
        {entryFields}
      </EuiAccordion>
    </EuiPanel>
  );
}

export interface SettingsEntryListHostProps<T extends { readonly id: string }> {
  readonly fields: readonly T[];
  readonly renderRow: (field: T) => React.ReactElement;
  readonly draftRow?: React.ReactElement | null;
}

export function SettingsEntryListHost<T extends { readonly id: string }>({
  fields,
  renderRow,
  draftRow,
}: SettingsEntryListHostProps<T>) {
  return (
    <>
      {fields.map((field) => (
        <React.Fragment key={field.id}>{renderRow(field)}</React.Fragment>
      ))}
      {draftRow}
    </>
  );
}
