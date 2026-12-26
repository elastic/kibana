/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SerializableRecord } from '@kbn/utility-types';
import type { DatasetSettings } from '../../../common/dataset_types';
import { buildDatasetPayload } from './build_dataset_payload';
import type {
  CreateDatasetFormValues,
  CreateDatasetSettingsFormValues,
  DatasetFormatFormValue,
  FieldFormValues,
  FieldListFormValues,
} from './create_dataset_form_state';
import { dataSetToFormValues, emptyDatasetFormValues } from './dataset_form_initial_values';
import { DatasetFieldsService } from './options_step/dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

/** Runs `buildDatasetPayload` with the field definitions of the format the values choose. */
const buildPayload = (values: CreateDatasetFormValues) =>
  buildDatasetPayload(values, datasetFieldsService.getFieldDefinitions(values.settings.format));

const buildSettings = (
  settings: Partial<Omit<CreateDatasetSettingsFormValues, 'fieldValues' | 'fieldListValues'>>,
  unmanagedSettings: SerializableRecord,
  {
    fileExclusionsExplicitlyEmpty = false,
    fieldValues = {},
    fieldListValues = {},
  }: {
    fileExclusionsExplicitlyEmpty?: boolean;
    fieldValues?: FieldFormValues;
    fieldListValues?: FieldListFormValues;
  } = {}
) => {
  const values = emptyDatasetFormValues(allFieldDefinitions);
  return buildPayload({
    ...values,
    name: 'logs',
    data_source: 'source-1',
    resource: 's3://bucket/*',
    settings: {
      ...values.settings,
      ...settings,
      fieldValues: { ...values.settings.fieldValues, ...fieldValues },
      fieldListValues: { ...values.settings.fieldListValues, ...fieldListValues },
    },
    ui: { ...values.ui, unmanagedSettings, fileExclusionsExplicitlyEmpty },
  }).settings;
};

describe('buildDatasetPayload', () => {
  describe('WHEN a loaded dataset has settings the form does not display', () => {
    const loadAndSave = (
      settings: DatasetSettings,
      format: DatasetFormatFormValue | undefined = settings.format
    ) => {
      const values = dataSetToFormValues(
        { name: 'logs', data_source: 'source-1', resource: 's3://bucket/*', settings },
        allFieldDefinitions
      );
      return buildPayload({
        ...values,
        settings: { ...values.settings, format: format ?? '' },
      }).settings;
    };

    it('SHOULD keep them when the dataset is saved', () => {
      const settings: DatasetSettings = {
        format: 'csv',
        comment: '#',
        multi_value_syntax: 'brackets',
        max_field_size: 2048,
        schema_sample_size: 100,
        hive_partitioning: true,
        file_sort_by: 'name',
        file_order: 'desc',
        region: 'us-east-1',
        multiline_fields: true,
        schema_max_fields: 500,
        partition_spec: 'year(@timestamp)',
        pad_short_rows: true,
        partition_types: 'region:keyword,year:integer',
      };

      expect(loadAndSave(settings)).toEqual(settings);
    });

    it('SHOULD keep settings no field definition configures', () => {
      const settings = { format: 'ndjson', future_setting: 'value' } as DatasetSettings;

      expect(loadAndSave(settings)).toEqual(settings);
    });

    it.each([
      ['ndjson', { schema_sample_size: 100, region: 'us-east-1' }],
      ['parquet', { region: 'us-east-1' }],
      ['tsv', { comment: '#', schema_sample_size: 100, region: 'us-east-1' }],
    ] as const)(
      'SHOULD drop those the format %p does not define after switching to it',
      (format, kept) => {
        expect(
          loadAndSave(
            { format: 'csv', comment: '#', schema_sample_size: 100, region: 'us-east-1' },
            format
          )
        ).toEqual({ format, ...kept });
      }
    );
  });

  describe('WHEN the loaded dataset had an explicit empty file_exclusions', () => {
    it('SHOULD keep the empty list while it is unchanged', () => {
      expect(buildSettings({}, {}, { fileExclusionsExplicitlyEmpty: true })).toEqual({
        file_exclusions: [],
      });
    });

    it('SHOULD send the user-entered exclusions instead', () => {
      expect(
        buildSettings(
          {},
          {},
          {
            fileExclusionsExplicitlyEmpty: true,
            fieldListValues: { file_exclusions: ['**/tmp/**'] },
          }
        )
      ).toEqual({ file_exclusions: ['**/tmp/**'] });
    });
  });

  describe('WHEN file_exclusions was not explicitly empty', () => {
    it('SHOULD omit an empty list so Elasticsearch applies its defaults', () => {
      expect(buildSettings({ format: 'csv' }, {})).toEqual({ format: 'csv' });
    });
  });
});
