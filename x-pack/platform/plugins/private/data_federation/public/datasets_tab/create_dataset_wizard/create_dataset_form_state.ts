/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SerializableRecord } from '@kbn/utility-types';
import type {
  DatasetSettings,
  DatasetSettingsFile,
  DatasetFormat,
  DatasetSchemaResolution,
  DatasetBooleanString,
} from '../../../common/dataset_types';
import {
  getConflictingCsvCharacterSettings,
  isValidDelimiter,
  isValidQuoteOrEscapeCharacter,
  type CsvCharacterSettingName,
} from '../../../common';

import { createDatasetWizardStrings } from './create_dataset_wizard_i18n';
import type { MappingEditorValue } from './mapping_step/mapping_editor';
import type { FieldDefinition, FieldValidation, FieldCondition } from './types';

export type DatasetFormatFormValue = '' | DatasetFormat;
export type DatasetSchemaResolutionFormValue = '' | DatasetSchemaResolution;

export const DEFAULT_DATETIME_FORMAT = 'strict_date_optional_time';
export const DEFAULT_SCHEMA_RESOLUTION: Exclude<DatasetSchemaResolutionFormValue, ''> =
  'first_file_wins';
export const isDatasetBooleanString = (value: string): value is DatasetBooleanString =>
  value === 'true' || value === 'false';

const CHARACTER_TO_ESCAPE_SEQUENCE: Partial<Record<string, '\\t' | '\\n' | '\\r'>> = {
  '\t': '\\t',
  '\n': '\\n',
  '\r': '\\r',
};

/** Encodes non-printable characters into a two-character escape sequence for the form. */
export const encodeEscapeCharacterToFormValue = (value: string): string => {
  if (!value) return '';
  return CHARACTER_TO_ESCAPE_SEQUENCE[value] ?? value;
};

/** Form values of the settings configured by field definitions, keyed by field id; every value is held as text. */
export type FieldFormValues = Record<string, string>;

/** Form values of the `stringList` field definitions, keyed by field id. */
export type FieldListFormValues = Record<string, string[]>;

export interface CreateDatasetSettingsFormValues {
  format: DatasetFormatFormValue;
  schema_resolution: DatasetSchemaResolutionFormValue;
  fieldValues: FieldFormValues;
  fieldListValues: FieldListFormValues;
}

/** Form field holding the value of the field definition with the given id. */
export const getFieldValueFormName = (fieldId: string): `settings.fieldValues.${string}` =>
  `settings.fieldValues.${fieldId}`;

/** Form field holding the values of the `stringList` field definition with the given id. */
export const getFieldListValueFormName = (fieldId: string): `settings.fieldListValues.${string}` =>
  `settings.fieldListValues.${fieldId}`;

/** Whether a field condition holds for the form value of the field it watches. */
export const isFieldConditionMet = (
  condition: FieldCondition,
  value: string | undefined
): boolean => {
  if ('oneOf' in condition) return condition.oneOf.includes(value ?? '');
  if ('notEquals' in condition) return (value ?? '') !== condition.notEquals;
  return value === condition.equals;
};

/** Whether a field definition must have a value, given the form values of the field definitions. */
const isFieldDefinitionRequired = (
  { validation }: FieldDefinition,
  fieldValues: FieldFormValues
): boolean => {
  const required = validation?.required ?? false;
  if (typeof required === 'boolean') return required;
  return isFieldConditionMet(required, fieldValues[required.field]);
};

/** Whether a field definition is shown, given the form values of the field definitions. */
export const isFieldDefinitionVisible = (
  { visibleWhen }: FieldDefinition,
  fieldValues: FieldFormValues
): boolean =>
  visibleWhen === undefined || isFieldConditionMet(visibleWhen, fieldValues[visibleWhen.field]);

/** UI flags that are false while a combo box holds typed text that has not been resolved to an option. */
export type ComboBoxValidityFlag = 'schemaResolutionIsValid';

/** Validity of a combo box configured by a field definition, keyed by field id. */
export type FieldComboBoxValidityFlag = `comboBoxValidity.${string}`;

export const getFieldComboBoxValidityFlag = (fieldId: string): FieldComboBoxValidityFlag =>
  `comboBoxValidity.${fieldId}`;

export interface CreateDatasetFormValues {
  name: string;
  description: string;
  data_source: string;
  resource: string;
  settings: CreateDatasetSettingsFormValues;
  /** UI-only state (never sent to the API). */
  ui: {
    formatWasAutoDetected: boolean;
    additionalCommonSettingsIsOpen: boolean;
    additionalAdvancedSettingsIsOpen: boolean;
    /** Data sources connected from within this wizard session. */
    createdDataSourceNames: string[];
    /**
     * Passthrough-only dataset settings not managed by the wizard UI.
     * Used to preserve API-supported settings on edit, and included in request output.
     */
    unmanagedSettings: SerializableRecord;
    /**
     * The loaded dataset set `file_exclusions: []`, which turns off Elasticsearch's default
     * exclusions. The form can't distinguish an empty list from an omitted one, so this keeps
     * the explicit empty list in the request while the list stays empty.
     */
    fileExclusionsExplicitlyEmpty: boolean;
    /** Combo boxes configured by field definitions, keyed by field id; see `ComboBoxValidityFlag`. */
    comboBoxValidity: Record<string, boolean>;
  } & Record<ComboBoxValidityFlag, boolean>;
  mappings: MappingEditorValue;
}

const parseBooleanFormValue = (value: string): boolean | undefined => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

/**
 * Builds a validator that requires a non-blank value while the field definition is shown and its
 * `required` condition, if any, holds.
 */
export const validateRequiredField =
  (definition: FieldDefinition) =>
  (value: string, { settings: { fieldValues } }: CreateDatasetFormValues): true | string => {
    if (value?.trim()) return true;
    if (!isFieldDefinitionVisible(definition, fieldValues)) return true;
    if (!isFieldDefinitionRequired(definition, fieldValues)) return true;
    return createDatasetWizardStrings.settingsFieldRequired;
  };

export const validateDelimiter = (value: string): true | string => {
  if (!value) return true;
  if (!isValidDelimiter(value)) return createDatasetWizardStrings.settingsDelimiterInvalid;
  return true;
};

export const validateQuoteCharacter = (value: string): true | string => {
  if (!value) return true;
  if (!isValidQuoteOrEscapeCharacter(value)) return createDatasetWizardStrings.settingsQuoteInvalid;
  return true;
};

/** Builds a validator that fails when `name` resolves to the same character as another CSV character setting. */
export const validateDistinctCsvCharacter =
  (name: CsvCharacterSettingName) =>
  (_value: string, { settings }: CreateDatasetFormValues): true | string => {
    const {
      format,
      fieldValues: { mode, delimiter, quote, escape },
    } = settings;
    const conflicts = getConflictingCsvCharacterSettings({
      format,
      mode,
      delimiter,
      // The quote field is hidden, and so not sent, in escaped mode (see its `visibleWhen`).
      quote: mode === 'escaped' ? undefined : quote,
      escape,
    });
    if (!conflicts.includes(name)) {
      return true;
    }
    return createDatasetWizardStrings.settingsCsvCharactersNotDistinct;
  };

export const validateEscapeCharacter = (value: string): true | string => {
  if (!value) return true;
  if (!isValidQuoteOrEscapeCharacter(value))
    return createDatasetWizardStrings.settingsEscapeInvalid;
  return true;
};

type NumberConstraints = Pick<FieldValidation, 'min' | 'max' | 'step'>;

/** A step of 1 limits a number field to whole numbers; any other step allows decimals. */
const isWholeNumberStep = ({ step }: NumberConstraints): boolean => step === 1;

const parseNumberFormValue = (
  constraints: NumberConstraints,
  value: string
): number | undefined => {
  const { min, max } = constraints;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  if (min !== undefined && parsed < min) return undefined;
  if (max !== undefined && parsed > max) return undefined;
  if (isWholeNumberStep(constraints) && !Number.isInteger(parsed)) return undefined;
  return parsed;
};

/** Whether a number field definition constrains its value with a `min`, `max` or a step of 1. */
export const hasNumberConstraints = (constraints: NumberConstraints): boolean => {
  const { min, max } = constraints;
  return min !== undefined || max !== undefined || isWholeNumberStep(constraints);
};

/**
 * Builds a validator that accepts an empty value or a number within the definition's `min` and
 * `max`, limited to whole numbers when its `step` is 1.
 */
export const validateNumberConstraints =
  (constraints: NumberConstraints) =>
  (value: string): true | string => {
    if (!value?.trim() || parseNumberFormValue(constraints, value) !== undefined) return true;
    const { min, max } = constraints;
    const isWholeNumber = isWholeNumberStep(constraints);
    if (min !== undefined && max !== undefined) {
      return createDatasetWizardStrings.settingsNumberBetween(min, max, isWholeNumber);
    }
    if (min !== undefined) {
      return createDatasetWizardStrings.settingsNumberAtLeast(min, isWholeNumber);
    }
    if (max !== undefined) {
      return createDatasetWizardStrings.settingsNumberAtMost(max, isWholeNumber);
    }
    return createDatasetWizardStrings.settingsWholeNumber;
  };

const fieldValueToSetting = (
  definition: FieldDefinition,
  { fieldValues, fieldListValues }: CreateDatasetSettingsFormValues
): string | number | boolean | string[] | undefined => {
  const { id } = definition;
  const value = fieldValues[id] ?? '';
  switch (definition.valueType) {
    case 'boolean':
      return parseBooleanFormValue(value);
    case 'number':
      return parseNumberFormValue(definition.validation ?? {}, value);
    case 'string':
      return value || undefined;
    case 'stringList': {
      const values = fieldListValues[id] ?? [];
      return values.length > 0 ? values : undefined;
    }
  }
};

const settingToFieldValue = (
  { escapeCharacter, options }: FieldDefinition,
  value: DatasetSettingsFile[keyof DatasetSettingsFile]
): string => {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value !== 'string') return '';
  // A character matching an option, such as the delimiter's tab, stays as is so the option stays selected.
  if (!escapeCharacter || options?.some((option) => option.value === value)) return value;
  return encodeEscapeCharacterToFormValue(value);
};

/** Form values of the given field definitions, except `stringList` ones, read from the settings they configure. */
export const settingsToFieldValues = (
  settings: DatasetSettingsFile,
  fieldDefinitions: readonly FieldDefinition[]
): FieldFormValues => {
  const settingValues = new Map(Object.entries(settings));
  return Object.fromEntries(
    fieldDefinitions
      .filter(({ valueType }) => valueType !== 'stringList')
      .map((definition) => [
        definition.id,
        settingToFieldValue(definition, settingValues.get(definition.id)),
      ])
  );
};

/** Form values of the given `stringList` field definitions, read from the settings they configure. */
export const settingsToFieldListValues = (
  settings: DatasetSettingsFile,
  fieldDefinitions: readonly FieldDefinition[]
): FieldListFormValues => {
  const settingValues = new Map(Object.entries(settings));
  return Object.fromEntries(
    fieldDefinitions
      .filter(({ valueType }) => valueType === 'stringList')
      .map(({ id }) => {
        const value = settingValues.get(id);
        return [id, Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []];
      })
  );
};

const fieldValuesToSettings = (
  settings: CreateDatasetSettingsFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): Record<string, string | number | boolean | string[]> =>
  Object.fromEntries(
    fieldDefinitions.flatMap((definition) => {
      if (!isFieldDefinitionVisible(definition, settings.fieldValues)) return [];
      const setting = fieldValueToSetting(definition, settings);
      return setting === undefined ? [] : [[definition.id, setting]];
    })
  );

/**
 * Maps form values to settings for the API payload, converting the values of `fieldDefinitions`
 * (the definitions of the chosen format) by their value type.
 *
 * The form uses empty strings for "unset"; the API uses omitted fields.
 * Fields are filtered to only the subset valid for the chosen format so that
 * leftover values from a previously-selected format don't leak into the payload.
 */
export const buildDatasetSettingsFromFormValues = (
  settings: CreateDatasetSettingsFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): DatasetSettings | undefined => {
  const applied: DatasetSettingsFile = {};

  if (settings.format) applied.format = settings.format;

  if (settings.schema_resolution) applied.schema_resolution = settings.schema_resolution;

  const result: DatasetSettingsFile = {
    ...fieldValuesToSettings(settings, fieldDefinitions),
    ...applied,
  };
  return Object.keys(result).length > 0 ? result : undefined;
};
