/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// todo this is a utils file and should be named as such
import { i18n } from '@kbn/i18n';

import {
  isComboBoxValidityFlag,
  isSettingsFormKey,
  isStringSettingsFormKey,
  type ComboBoxValidityFlag,
  type CreateDatasetSettingsFormValues,
  type DatasetFormatFormValue,
  type StringSettingsFormKey,
} from '../../create_dataset_form_state';
import { isFieldValidatorKey, type FieldValidatorKey } from './field_validation_rules';
import csvFields from './csv_fields.json';
import tsvFields from './tsv_fields.json';

export interface FieldOptionDefinition {
  /** Names the option in message ids and test subjects when its value is not suited to them. */
  readonly id?: string;
  readonly value: string;
  /** Omitted when the value itself is displayed; such values are not translated. */
  readonly label?: string;
  readonly description?: string;
}

const FIELD_VALUE_TYPES = ['string', 'boolean', 'number'] as const;

/** Type of the value the field contributes to the dataset settings. */
export type FieldValueType = (typeof FIELD_VALUE_TYPES)[number];

const isFieldValueType = (value: string): value is FieldValueType =>
  FIELD_VALUE_TYPES.some((valueType) => valueType === value);

const FIELD_SETS = ['common', 'advanced'] as const;

/** Settings section a field is rendered in. */
export type FieldSet = (typeof FIELD_SETS)[number];

const isFieldSet = (value: string): value is FieldSet =>
  FIELD_SETS.some((fieldSet) => fieldSet === value);

export interface FieldDefinition {
  readonly id: string;
  readonly valueType: FieldValueType;
  /** Omitted for fields that are defined but not rendered from the definition. */
  readonly fieldSet?: FieldSet;
  readonly label: string;
  readonly helpText: string;
  readonly infoText: string;
  readonly placeholder?: string;
  readonly defaultValue?: string;
  readonly maxLength?: number;
  /** Bounds and increment of a number field's input. */
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly validator?: FieldValidatorKey;
  readonly options?: readonly FieldOptionDefinition[];
  /** Whether a string field only accepts its options rather than also custom values. */
  readonly restrictToOptions?: boolean;
  /** Whether surrounding whitespace is removed from a custom value; defaults to true. */
  readonly trim?: boolean;
}

type FieldDefinitionJson = ReadonlyArray<
  Omit<FieldDefinition, 'valueType' | 'fieldSet' | 'validator'> & {
    valueType: string;
    fieldSet?: string;
    validator?: string;
  }
>;

const toFieldDefinitions = (fields: FieldDefinitionJson): readonly FieldDefinition[] =>
  fields.map(({ valueType, fieldSet, validator, ...definition }) => {
    if (!isFieldValueType(valueType)) {
      throw new Error(
        `CSV/TSV field definition ${definition.id} has unknown value type ${valueType}`
      );
    }
    if (fieldSet !== undefined && !isFieldSet(fieldSet)) {
      throw new Error(
        `CSV/TSV field definition ${definition.id} has unknown field set ${fieldSet}`
      );
    }
    if (validator === undefined) {
      return { ...definition, valueType, fieldSet };
    }
    if (!isFieldValidatorKey(validator)) {
      throw new Error(
        `CSV/TSV field definition ${definition.id} has unknown validator ${validator}`
      );
    }
    return { ...definition, valueType, fieldSet, validator };
  });

const CSV_FIELD_DEFINITIONS = toFieldDefinitions(csvFields);
const TSV_FIELD_DEFINITIONS = toFieldDefinitions(tsvFields);

const FIELD_MESSAGE_ID_PREFIX = 'xpack.dataFederation.createDatasetForm.fields';

export const DELIMITER_FIELD_ID = 'delimiter';
export const MODE_FIELD_ID = 'mode';
export const HEADER_ROW_FIELD_ID = 'header_row';
export const SKIP_ROWS_FIELD_ID = 'skip_rows';
export const NULL_VALUE_FIELD_ID = 'null_value';
export const ENCODING_FIELD_ID = 'encoding';
export const QUOTE_FIELD_ID = 'quote';
export const ESCAPE_FIELD_ID = 'escape';
export const COLUMN_PREFIX_FIELD_ID = 'column_prefix';
export const TRIM_SPACES_FIELD_ID = 'trim_spaces';

/** Field definitions for a CSV-family format, from `tsv_fields.json` for TSV and `csv_fields.json` otherwise. */
export const getCsvTsvFieldDefinitions = (
  format: DatasetFormatFormValue
): readonly FieldDefinition[] => (format === 'tsv' ? TSV_FIELD_DEFINITIONS : CSV_FIELD_DEFINITIONS);

/** Returns the definition with the given id for a CSV-family format. */
export const getCsvTsvFieldDefinition = (
  format: DatasetFormatFormValue,
  id: string
): FieldDefinition => {
  const definition = getCsvTsvFieldDefinitions(format).find((field) => field.id === id);
  if (!definition) {
    throw new Error(`Unknown CSV/TSV field definition: ${id}`);
  }
  return definition;
};

const toPascalCase = (id: string): string =>
  id
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

/** Test subject for a field's input, e.g. `trim_spaces` becomes `createDatasetSettingsTrimSpaces`. */
export const getFieldTestSubj = ({ id }: FieldDefinition): string =>
  `createDatasetSettings${toPascalCase(id)}`;

/** Form field a definition binds to, e.g. `column_prefix` binds to `settings.column_prefix`. */
export const getFieldFormName = ({
  id,
}: FieldDefinition): `settings.${keyof CreateDatasetSettingsFormValues}` => {
  if (!isSettingsFormKey(id)) {
    throw new Error(`CSV/TSV field definition ${id} has no form field`);
  }
  return `settings.${id}`;
};

/** Form field a string definition binds to; throws when the setting it names is not free text. */
export const getStringFieldFormName = ({
  id,
}: FieldDefinition): `settings.${StringSettingsFormKey}` => {
  if (!isStringSettingsFormKey(id)) {
    throw new Error(`CSV/TSV field definition ${id} has no string form field`);
  }
  return `settings.${id}`;
};

/**
 * Form field and combo box validity flag a definition binds to, e.g. `trim_spaces` binds to
 * `settings.trim_spaces` and `trimSpacesIsValid`.
 */
export const getFieldFormBinding = (
  definition: FieldDefinition
): {
  name: `settings.${keyof CreateDatasetSettingsFormValues}`;
  flag: ComboBoxValidityFlag;
} => {
  const pascalCaseId = toPascalCase(definition.id);
  const flag = `${pascalCaseId.charAt(0).toLowerCase()}${pascalCaseId.slice(1)}IsValid`;
  if (!isComboBoxValidityFlag(flag)) {
    throw new Error(`CSV/TSV field definition ${definition.id} has no combo box validity flag`);
  }
  return { name: getFieldFormName(definition), flag };
};

/** Message id for a piece of a field's content, e.g. `label` or `options.true.label`. */
export const getFieldMessageId = (fieldId: string, contentKey: string): string =>
  `${FIELD_MESSAGE_ID_PREFIX}.${fieldId}.${contentKey}`;

const translateFieldContent = (fieldId: string, contentKey: string, defaultMessage: string) =>
  i18n.translate(getFieldMessageId(fieldId, contentKey), { defaultMessage });

export const getFieldLabel = ({ id, label }: FieldDefinition): string =>
  translateFieldContent(id, 'label', label);

export const getFieldInfoText = ({ id, infoText }: FieldDefinition): string =>
  translateFieldContent(id, 'infoText', infoText);

export const getFieldPlaceholder = ({ id, placeholder }: FieldDefinition): string =>
  placeholder ? translateFieldContent(id, 'placeholder', placeholder) : '';

/** Names an option in message ids and test subjects: its id, or else its value. */
export const getFieldOptionKey = ({ id, value }: FieldOptionDefinition): string => id ?? value;

/** Test subject for an option of a field, e.g. `createDatasetSettingsDelimiterOption-tab`. */
export const getFieldOptionTestSubj = (
  definition: FieldDefinition,
  option: FieldOptionDefinition
): string => `${getFieldTestSubj(definition)}Option-${getFieldOptionKey(option)}`;

export const getFieldOptionLabel = (
  { id }: FieldDefinition,
  option: FieldOptionDefinition
): string =>
  option.label === undefined
    ? option.value
    : translateFieldContent(id, `options.${getFieldOptionKey(option)}.label`, option.label);

/** Label of the definition option with the given value, or the value itself when no option matches. */
export const getFieldValueLabel = (definition: FieldDefinition, value: string): string => {
  const option = definition.options?.find((candidate) => candidate.value === value);
  return option ? getFieldOptionLabel(definition, option) : value;
};

export const getFieldOptionDescription = (
  { id }: FieldDefinition,
  option: FieldOptionDefinition
): string | undefined =>
  option.description
    ? translateFieldContent(
        id,
        `options.${getFieldOptionKey(option)}.description`,
        option.description
      )
    : undefined;
