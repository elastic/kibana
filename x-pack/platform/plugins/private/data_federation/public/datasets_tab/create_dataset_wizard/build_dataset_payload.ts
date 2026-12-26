/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataSetWithName } from '../../../common';
import type { DatasetSettingsFile } from '../../../common/dataset_types';
import { buildDatasetMappings } from './mapping_step/mapping_editor';
import {
  buildDatasetSettingsFromFormValues,
  type CreateDatasetFormValues,
} from './create_dataset_form_state';
import type { FieldDefinition } from './types';

/**
 * `fieldDefinitions` are those of the format the values choose, so settings of other formats are
 * left out.
 */
export const buildDatasetPayload = (
  values: CreateDatasetFormValues,
  fieldDefinitions: readonly FieldDefinition[]
): DataSetWithName => {
  const description = values.description?.trim();
  const keepsEmptyFileExclusions =
    values.ui.fileExclusionsExplicitlyEmpty &&
    (values.settings.fieldListValues.file_exclusions ?? []).length === 0;
  const appliedSettings: DatasetSettingsFile = {
    ...buildDatasetSettingsFromFormValues(values.settings, fieldDefinitions),
    ...(keepsEmptyFileExclusions ? { file_exclusions: [] } : {}),
  };
  // Settings no field definition configures are sent back as they were loaded.
  const allSettings = { ...appliedSettings, ...values.ui.unmanagedSettings };
  const settings = Object.keys(allSettings).length > 0 ? allSettings : undefined;
  const mappings = buildDatasetMappings(values.mappings);

  return {
    name: values.name.trim(),
    data_source: values.data_source.trim(),
    resource: values.resource.trim(),
    ...(description ? { description } : {}),
    ...(settings ? { settings } : {}),
    ...(mappings ? { mappings } : {}),
  };
};
