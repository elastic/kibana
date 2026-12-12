/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiPanel,
  EuiSelect,
  EuiSpacer,
} from '@elastic/eui';
import React from 'react';
import { i18n } from '@kbn/i18n';
import type { OutputField } from './workflow_settings_fields_model';
import {
  SCHEMA_PROPERTY_TYPE_OPTIONS,
  SchemaPropertyList,
  schemaPropertyNameErrorMessage,
  type SchemaPropertyType,
  useNameDraft,
  validateSchemaPropertyName,
} from '../../../shared/ui/schema_property_builder';

export const SETTINGS_ENTRY_OUTPUT_TYPE_OPTIONS = SCHEMA_PROPERTY_TYPE_OPTIONS.filter(
  (option) => option.value !== 'date'
);

export const SettingsEntryOutputFields = ({
  field,
  siblings,
  readOnly,
  deferName,
  onUpdate,
}: {
  readonly field: OutputField;
  readonly siblings: readonly OutputField[];
  readonly readOnly?: boolean;
  /** The name is applied when the field is left, because applying it can ask for a confirmation. */
  readonly deferName: boolean;
  readonly onUpdate: (next: OutputField) => void;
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

  return (
    <>
      <EuiFlexGroup gutterSize="m" responsive={false} alignItems="flexStart">
        <EuiFlexItem grow={2}>
          <EuiFormRow
            label={i18n.translate('workflows.workflowSettingsFlyout.outputName', {
              defaultMessage: 'Name',
            })}
            helpText={
              field.name.trim()
                ? i18n.translate('workflows.workflowSettingsFlyout.outputNameHelp', {
                    defaultMessage: 'Caller-facing key: outputs.{name}',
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
              data-test-subj={`workflowSettingsOutputName-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
        <EuiFlexItem grow={1}>
          <EuiFormRow
            label={i18n.translate('workflows.workflowSettingsFlyout.outputType', {
              defaultMessage: 'Type',
            })}
            fullWidth
          >
            <EuiSelect
              compressed
              fullWidth
              options={SETTINGS_ENTRY_OUTPUT_TYPE_OPTIONS}
              value={field.type}
              disabled={readOnly}
              onChange={(e) => {
                const type = e.target.value as SchemaPropertyType;
                onUpdate({
                  ...field,
                  type,
                  // Values of the old type are not values of the new one; the row has no control to repair them.
                  allowedValues: [],
                  allowOtherValues: false,
                  properties: type === 'object' ? (field.properties ?? []) : undefined,
                  itemType: type === 'array' ? (field.itemType ?? 'string') : undefined,
                  itemProperties:
                    type === 'array' && (field.itemType ?? 'string') === 'object'
                      ? (field.itemProperties ?? [])
                      : undefined,
                });
              }}
              data-test-subj={`workflowSettingsOutputType-${field.id}`}
            />
          </EuiFormRow>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="s" />
      <EuiFormRow
        label={i18n.translate('workflows.workflowSettingsFlyout.outputFallback', {
          defaultMessage: 'Fallback',
        })}
        helpText={i18n.translate('workflows.workflowSettingsFlyout.outputFallbackHelp', {
          defaultMessage:
            'The default documented for callers in the output schema. It is not applied when the workflow runs: an output that resolves to nothing stays empty.',
        })}
        fullWidth
      >
        <EuiFieldText
          compressed
          fullWidth
          value={field.fallback}
          disabled={readOnly}
          onChange={(e) => onUpdate({ ...field, fallback: e.target.value })}
          data-test-subj={`workflowSettingsOutputFallback-${field.id}`}
        />
      </EuiFormRow>

      {field.type === 'object' ? (
        <>
          <EuiSpacer size="m" />
          <EuiPanel color="subdued" paddingSize="m" hasBorder={false}>
            <SchemaPropertyList
              properties={field.properties ?? []}
              onChange={(properties) => onUpdate({ ...field, properties })}
              depth={1}
              dataTestSubjPrefix={`workflowSettingsOutputProps-${field.id}`}
              emptyTitle={i18n.translate('workflows.workflowSettingsFlyout.noOutputPropsTitle', {
                defaultMessage: 'No properties yet',
              })}
              emptyBody={i18n.translate('workflows.workflowSettingsFlyout.noOutputPropsBody', {
                defaultMessage: 'Add fields that belong on this output object.',
              })}
              addButtonLabel={i18n.translate('workflows.workflowSettingsFlyout.addOutputProperty', {
                defaultMessage: 'Add property',
              })}
              readOnly={readOnly}
            />
          </EuiPanel>
        </>
      ) : null}

      {field.type === 'array' ? (
        <>
          <EuiSpacer size="m" />
          <EuiFormRow
            label={i18n.translate('workflows.workflowSettingsFlyout.outputItemType', {
              defaultMessage: 'Item type',
            })}
            fullWidth
          >
            <EuiSelect
              compressed
              fullWidth
              options={SETTINGS_ENTRY_OUTPUT_TYPE_OPTIONS.filter((o) => o.value !== 'array')}
              value={field.itemType ?? 'string'}
              disabled={readOnly}
              onChange={(e) => {
                const itemType = e.target.value as SchemaPropertyType;
                onUpdate({
                  ...field,
                  itemType,
                  itemProperties: itemType === 'object' ? (field.itemProperties ?? []) : undefined,
                });
              }}
              data-test-subj={`workflowSettingsOutputItemType-${field.id}`}
            />
          </EuiFormRow>
          {field.itemType === 'object' ? (
            <>
              <EuiSpacer size="s" />
              <EuiPanel color="subdued" paddingSize="m" hasBorder={false}>
                <SchemaPropertyList
                  properties={field.itemProperties ?? []}
                  onChange={(itemProperties) => onUpdate({ ...field, itemProperties })}
                  depth={1}
                  dataTestSubjPrefix={`workflowSettingsOutputItemProps-${field.id}`}
                  emptyTitle={i18n.translate(
                    'workflows.workflowSettingsFlyout.noOutputItemPropsTitle',
                    { defaultMessage: 'No item properties yet' }
                  )}
                  emptyBody={i18n.translate(
                    'workflows.workflowSettingsFlyout.noOutputItemPropsBody',
                    { defaultMessage: 'Define the shape of each array item.' }
                  )}
                  addButtonLabel={i18n.translate(
                    'workflows.workflowSettingsFlyout.addOutputItemProperty',
                    { defaultMessage: 'Add property' }
                  )}
                  readOnly={readOnly}
                />
              </EuiPanel>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
};
