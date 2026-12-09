/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';

import type { DatasetFormatFormValue } from '../../create_dataset_form_state';
import csvTsvFields from './csv_tsv_fields.json';

export interface FieldOptionDefinition {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
}

export interface FieldDefinition {
  readonly id: string;
  readonly label: string;
  readonly helpText: string;
  readonly infoText: string;
  readonly placeholder?: string;
  readonly defaultValue: string | Readonly<Record<'csv' | 'tsv', string>>;
  readonly options?: readonly FieldOptionDefinition[];
}

const FIELD_DEFINITIONS: readonly FieldDefinition[] = csvTsvFields;

const FIELD_MESSAGE_ID_PREFIX = 'xpack.dataFederation.createDatasetForm.fields';

export const TRIM_SPACES_FIELD_ID = 'trim_spaces';

/** Returns the definition with the given id from `csv_tsv_fields.json`. */
export const getCsvTsvFieldDefinition = (id: string): FieldDefinition => {
  const definition = FIELD_DEFINITIONS.find((field) => field.id === id);
  if (!definition) {
    throw new Error(`Unknown CSV/TSV field definition: ${id}`);
  }
  return definition;
};

/** Default value for the format; anything other than TSV uses CSV's. */
export const getFieldDefaultValue = (
  { defaultValue }: FieldDefinition,
  format: DatasetFormatFormValue
): string =>
  typeof defaultValue === 'string' ? defaultValue : defaultValue[format === 'tsv' ? 'tsv' : 'csv'];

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

export const getFieldOptionLabel = (
  { id }: FieldDefinition,
  { value, label }: FieldOptionDefinition
): string => translateFieldContent(id, `options.${value}.label`, label);

export const getFieldOptionDescription = (
  { id }: FieldDefinition,
  { value, description }: FieldOptionDefinition
): string | undefined =>
  description ? translateFieldContent(id, `options.${value}.description`, description) : undefined;
