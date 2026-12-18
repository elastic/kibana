/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SerializableRecord } from '@kbn/utility-types';
import { getByteLength, MAX_INDEX_NAME_BYTES } from '../../../common';
import type {
  DataSetWithName,
  DatasetSettings,
  DatasetSettingsFile,
  DatasetMappings,
} from '../../../common/dataset_types';
import type { MappingEditorValue } from './mapping_step/mapping_editor';
import { emptyMappingEditorValue } from './mapping_step/mapping_editor';
import { TIMESTAMP_FIELD_ID, TIMESTAMP_LOGICAL_FIELD_NAME } from './constants';
import {
  settingsToFieldListValues,
  settingsToFieldValues,
  type CreateDatasetFormValues,
  type CreateDatasetSettingsFormValues,
} from './create_dataset_form_state';
import type { FieldDefinition } from './types';

//todo this has become a genreal utils file - try to locate these closer to the code that consumes them

/** Unset settings, with an empty value for every field a definition configures. */
export const emptyCreateDatasetSettingsFormValues = (
  allFieldDefinitions: readonly FieldDefinition[]
): CreateDatasetSettingsFormValues => ({
  format: '',
  schema_resolution: '',
  error_mode: '',
  max_errors: '',
  max_error_ratio: '',
  fieldValues: settingsToFieldValues({}, allFieldDefinitions),
  fieldListValues: settingsToFieldListValues({}, allFieldDefinitions),
});

const mappingsToEditorValue = (mappings: DatasetMappings | undefined): MappingEditorValue => {
  if (!mappings) return { ...emptyMappingEditorValue };

  const fields = Object.entries(mappings.properties ?? {}).map(([name, prop], idx) => ({
    id: String(idx),
    name,
    // A mapping without a path reads the source field of the same name; the timestamp
    // field requires that source path to be filled in.
    path: prop.path ?? (name === TIMESTAMP_LOGICAL_FIELD_NAME ? name : ''),
    type: prop.type,
    format: prop.format ?? '',
  }));

  return {
    dynamic: mappings.dynamic !== 'false',
    fields,
  };
};

const FIELD_VALUE_KEYS: ReadonlySet<string> = new Set([
  'fieldValues' satisfies keyof CreateDatasetSettingsFormValues,
  'fieldListValues' satisfies keyof CreateDatasetSettingsFormValues,
]);

/** Dataset settings the form manages: its typed settings and the fields definitions configure. */
export const getManagedSettingKeys = (
  allFieldDefinitions: readonly FieldDefinition[]
): ReadonlySet<string> =>
  new Set([
    ...Object.keys(emptyCreateDatasetSettingsFormValues(allFieldDefinitions)).filter(
      (key) => !FIELD_VALUE_KEYS.has(key)
    ),
    ...allFieldDefinitions.map(({ id }) => id),
  ]);

const getUnmanagedDatasetSettings = (
  settings: DataSetWithName['settings'] | undefined,
  allFieldDefinitions: readonly FieldDefinition[]
): SerializableRecord => {
  if (!settings) return {};

  // Preserve settings keys we don't manage in the UI so edits don't drop them.
  const managedKeys = getManagedSettingKeys(allFieldDefinitions);
  const unmanaged: SerializableRecord = {};
  for (const [key, value] of Object.entries(settings as unknown as SerializableRecord)) {
    if (!managedKeys.has(key) && value !== undefined) {
      unmanaged[key] = value;
    }
  }
  return unmanaged;
};

export const emptyDatasetFormValues = (
  allFieldDefinitions: readonly FieldDefinition[]
): CreateDatasetFormValues => ({
  name: '',
  description: '',
  data_source: '',
  resource: '',
  settings: emptyCreateDatasetSettingsFormValues(allFieldDefinitions),
  ui: {
    formatWasAutoDetected: false,
    additionalCommonSettingsIsOpen: true,
    additionalAdvancedSettingsIsOpen: false,
    createdDataSourceNames: [],
    comboBoxValidity: {},
    errorModeIsValid: true,
    schemaResolutionIsValid: true,
    unmanagedSettings: {},
    fileExclusionsExplicitlyEmpty: false,
  },
  mappings: {
    ...emptyMappingEditorValue,
    fields: [
      {
        id: TIMESTAMP_FIELD_ID,
        name: TIMESTAMP_LOGICAL_FIELD_NAME,
        path: '',
        type: 'date',
        format: '',
      },
    ],
  },
});

/** Maps a list-table row to form initial state (no extra GET). */
export const dataSetFromListItem = (item: DataSetWithName): DataSetWithName => ({
  ...item,
  description: item.description ?? '',
});

const settingsToFormValues = (
  settings: DatasetSettings | undefined,
  allFieldDefinitions: readonly FieldDefinition[]
): CreateDatasetSettingsFormValues => {
  const defaults = emptyCreateDatasetSettingsFormValues(allFieldDefinitions);
  if (!settings) {
    return defaults;
  }

  const s: DatasetSettingsFile = settings;

  return {
    ...defaults,
    format: s.format ?? '',
    schema_resolution: s.schema_resolution ?? '',
    // CSV/TSV error handling
    error_mode: s.error_mode ?? '',
    max_errors: s.max_errors !== undefined ? String(s.max_errors) : '',
    max_error_ratio: s.max_error_ratio !== undefined ? String(s.max_error_ratio) : '',
    // Read regardless of format, which a saved dataset may leave to detection.
    fieldValues: {
      ...defaults.fieldValues,
      ...settingsToFieldValues(s, allFieldDefinitions),
    },
    fieldListValues: {
      ...defaults.fieldListValues,
      ...settingsToFieldListValues(s, allFieldDefinitions),
    },
    // API-only fields (segment_size) are not in the form.
  };
};

export const dataSetToFormValues = (
  data: DataSetWithName,
  allFieldDefinitions: readonly FieldDefinition[]
): CreateDatasetFormValues => ({
  name: data.name,
  description: data.description ?? '',
  data_source: data.data_source,
  resource: data.resource,
  settings: settingsToFormValues(data.settings, allFieldDefinitions),
  ui: {
    formatWasAutoDetected: false,
    additionalCommonSettingsIsOpen: true,
    additionalAdvancedSettingsIsOpen: false,
    createdDataSourceNames: [],
    comboBoxValidity: {},
    errorModeIsValid: true,
    schemaResolutionIsValid: true,
    unmanagedSettings: getUnmanagedDatasetSettings(data.settings, allFieldDefinitions),
    fileExclusionsExplicitlyEmpty: data.settings?.file_exclusions?.length === 0,
  },
  mappings: mappingsToEditorValue(data.mappings),
});

export const CLONED_DATASET_NAME_SUFFIX = '-copy';

const truncateToByteLength = (value: string, maxBytes: number): string => {
  let truncated = '';
  for (const character of value) {
    if (getByteLength(truncated + character) > maxBytes) break;
    truncated += character;
  }
  return truncated;
};

/** Appends the copy suffix, shortening the source name so the result stays within the name byte limit. */
export const getClonedDatasetName = (name: string): string =>
  `${truncateToByteLength(
    name,
    MAX_INDEX_NAME_BYTES - getByteLength(CLONED_DATASET_NAME_SUFFIX)
  )}${CLONED_DATASET_NAME_SUFFIX}`;

/** Maps a saved dataset to form initial state for creating a copy of it under a new name. */
export const cloneDataSetToFormValues = (
  data: DataSetWithName,
  allFieldDefinitions: readonly FieldDefinition[]
): CreateDatasetFormValues => ({
  ...dataSetToFormValues(data, allFieldDefinitions),
  name: getClonedDatasetName(data.name),
});
