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
  DatasetErrorMode,
  DatasetSchemaResolution,
  DatasetBooleanString,
} from '../../common/dataset_types';
import {
  getConflictingCsvCharacterSettings,
  isValidDelimiter,
  isValidQuoteOrEscapeCharacter,
  type CsvCharacterSettingName,
} from '../../common';

import { createDatasetWizardStrings } from './create_dataset_wizard_i18n';
import type { MappingEditorValue } from './mapping_step/mapping_editor';
import type { FieldDefinition } from './options_step/csv_tsv/csv_tsv_field_definitions';

export type DatasetFormatFormValue = '' | DatasetFormat;
export type DatasetErrorModeFormValue = '' | DatasetErrorMode;
export type DatasetSchemaResolutionFormValue = '' | DatasetSchemaResolution;

export const DEFAULT_DATETIME_FORMAT = 'strict_date_optional_time';
export const DEFAULT_MAX_ERROR_RATIO = '0.0';
export const DEFAULT_SCHEMA_RESOLUTION: Exclude<DatasetSchemaResolutionFormValue, ''> =
  'first_file_wins';
export const DEFAULT_ERROR_MODE: Exclude<DatasetErrorModeFormValue, ''> = 'fail_fast';
export const isDatasetBooleanString = (value: string): value is DatasetBooleanString =>
  value === 'true' || value === 'false';

const CHARACTER_TO_ESCAPE_SEQUENCE: Partial<Record<string, '\\t' | '\\n' | '\\r'>> = {
  '\t': '\\t',
  '\n': '\\n',
  '\r': '\\r',
};

const ESCAPED_BACKSLASH_SEQUENCE = '\\\\';

/** Decodes the escaped backslash form value into the single backslash the API expects. */
const decodeEscapeCharacterFormValue = (value: string): string =>
  value === ESCAPED_BACKSLASH_SEQUENCE ? '\\' : value;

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
  // CSV/TSV error handling
  error_mode: DatasetErrorModeFormValue;
  max_errors: string;
  max_error_ratio: string;
  fieldValues: FieldFormValues;
  fieldListValues: FieldListFormValues;
}

/** Form field holding the value of the field definition with the given id. */
export const getFieldValueFormName = (fieldId: string): `settings.fieldValues.${string}` =>
  `settings.fieldValues.${fieldId}`;

/** Form field holding the values of the `stringList` field definition with the given id. */
export const getFieldListValueFormName = (fieldId: string): `settings.fieldListValues.${string}` =>
  `settings.fieldListValues.${fieldId}`;

/** Whether a field definition is shown, given the form values of the field definitions. */
export const isFieldDefinitionVisible = (
  { visibleWhen }: FieldDefinition,
  fieldValues: FieldFormValues
): boolean => visibleWhen === undefined || fieldValues[visibleWhen.field] === visibleWhen.equals;

/** UI flags that are false while a combo box holds typed text that has not been resolved to an option. */
export type ComboBoxValidityFlag = 'errorModeIsValid' | 'schemaResolutionIsValid';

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

const parseNonNegativeInteger = (value: string): number | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) return undefined;
  return parsed;
};

const parseRatio = (value: string): number | undefined => {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (isNaN(parsed) || parsed < 0 || parsed > 1) return undefined;
  return parsed;
};

const parseBooleanFormValue = (value: string): boolean | undefined => {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
};

export const validatePartitionPath = (
  value: string,
  formValues: CreateDatasetFormValues
): true | string => {
  if (formValues.settings.fieldValues.partition_detection !== 'template') return true;
  return value?.trim() ? true : createDatasetWizardStrings.settingsPartitionPathRequired;
};

export const validateMaxErrors = (value: string): true | string => {
  if (!value?.trim()) return true;
  if (parseNonNegativeInteger(value) === undefined) {
    return createDatasetWizardStrings.settingsMaxErrorsInvalid;
  }
  return true;
};

/** Whether `max_errors` / `max_error_ratio` apply; they are rejected with the default and `fail_fast` modes. */
export const errorModeAllowsBudget = (errorMode: DatasetErrorModeFormValue): boolean =>
  errorMode === 'skip_row' || errorMode === 'null_field';

export const validateMaxErrorRatio = (value: string): true | string => {
  if (!value?.trim()) return true;
  const parsed = parseRatio(value);
  if (parsed === undefined) return createDatasetWizardStrings.settingsMaxErrorRatioInvalid;
  return true;
};

const parseSkipRows = (value: string): number | undefined => {
  const parsed = parseNonNegativeInteger(value);
  if (parsed === undefined || parsed > 1000) return undefined;
  return parsed;
};

export const validateDelimiter = (value: string): true | string => {
  if (!value) return true;
  if (!isValidDelimiter(value)) return createDatasetWizardStrings.settingsDelimiterInvalid;
  return true;
};

export const validateSkipRows = (value: string): true | string => {
  if (!value?.trim()) return true;
  if (parseSkipRows(value) === undefined) return createDatasetWizardStrings.settingsSkipRowsInvalid;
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
      quote,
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

const parseNumberFormValue = (
  { min, max, step }: FieldDefinition,
  value: string
): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return undefined;
  if (min !== undefined && parsed < min) return undefined;
  if (max !== undefined && parsed > max) return undefined;
  if (Number.isInteger(step) && !Number.isInteger(parsed)) return undefined;
  return parsed;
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
      return parseNumberFormValue(definition, value);
    case 'string':
      return (
        (definition.escapeSequences ? decodeEscapeCharacterFormValue(value) : value) || undefined
      );
    case 'stringList': {
      const values = fieldListValues[id] ?? [];
      return values.length > 0 ? values : undefined;
    }
  }
};

const settingToFieldValue = (
  { escapeSequences }: FieldDefinition,
  value: DatasetSettingsFile[keyof DatasetSettingsFile]
): string => {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (typeof value !== 'string') return '';
  return escapeSequences ? encodeEscapeCharacterToFormValue(value) : value;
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

  if (settings.error_mode) applied.error_mode = settings.error_mode;
  if (errorModeAllowsBudget(settings.error_mode)) {
    const maxErrors = parseNonNegativeInteger(settings.max_errors);
    if (maxErrors !== undefined) applied.max_errors = maxErrors;
    const maxErrorRatio = parseRatio(settings.max_error_ratio);
    if (maxErrorRatio !== undefined) applied.max_error_ratio = maxErrorRatio;
  }

  const result: DatasetSettingsFile = {
    ...fieldValuesToSettings(settings, fieldDefinitions),
    ...applied,
  };
  return Object.keys(result).length > 0 ? result : undefined;
};
