/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getByteLength, isValidIndexName, MAX_INDEX_NAME_BYTES } from '../../../common';
import type { DataSetWithName } from '../../../common/dataset_types';
import {
  cloneDataSetToFormValues,
  dataSetFromListItem,
  dataSetToFormValues,
  emptyDatasetFormValues,
  getClonedDatasetName,
  getManagedSettingKeys,
} from './dataset_form_initial_values';
import { DatasetFieldsService } from './options_step/dataset_fields_service';

const allFieldDefinitions = new DatasetFieldsService().getAllFieldDefinitions();

describe('dataset_form_initial_values', () => {
  it('creates empty form values', () => {
    const values = emptyDatasetFormValues(allFieldDefinitions);
    expect(values.name).toBe('');
    expect(values.description).toBe('');
    expect(values.data_source).toBe('');
    expect(values.resource).toBe('');
    expect(values.ui).toEqual({
      formatWasAutoDetected: false,
      additionalCommonSettingsIsOpen: true,
      additionalAdvancedSettingsIsOpen: false,
      createdDataSourceNames: [],
      comboBoxValidity: {},
      schemaResolutionIsValid: true,
      unmanagedSettings: {},
      fileExclusionsExplicitlyEmpty: false,
    });
    expect(values.settings.format).toBe('');
    expect(values.settings.fieldValues.error_mode).toBe('');
    expect(values.settings.fieldValues.partition_detection).toBe('');
    expect(values.settings.schema_resolution).toBe('');
    expect(values.settings.fieldValues.partition_path).toBe('');
    expect(values.settings.fieldListValues.file_exclusions).toEqual([]);
    expect(values.settings.fieldValues.delimiter).toBe('');
    expect(values.settings.fieldValues.header_row).toBe('');
    expect(values.settings.fieldValues.skip_rows).toBe('');
    expect(values.settings.fieldValues.encoding).toBe('');
    expect(values.settings.fieldValues.column_prefix).toBe('');
    expect(values.settings.fieldValues.trim_spaces).toBe('');
  });

  describe('getManagedSettingKeys', () => {
    it('SHOULD include the typed settings and every field definition id', () => {
      expect([...getManagedSettingKeys(allFieldDefinitions)].sort()).toEqual(
        [
          'format',
          'file_exclusions',
          'partition_detection',
          'schema_resolution',
          'partition_path',
          'error_mode',
          'max_errors',
          'max_error_ratio',
          'delimiter',
          'mode',
          'header_row',
          'skip_rows',
          'datetime_format',
          'null_value',
          'encoding',
          'quote',
          'escape',
          'column_prefix',
          'trim_spaces',
          'schema_sample_size',
          'comment',
          'multi_value_syntax',
          'max_field_size',
          'segment_size',
          'hive_partitioning',
          'target_split_size',
          'split_probe_window',
          'max_split_probes',
          'file_sort_by',
          'file_order',
          'partition_sample_size',
          'region',
          'schema_max_fields',
          'partition_spec',
          'multiline_fields',
          'pad_short_rows',
          'partition_types',
        ].sort()
      );
    });
  });

  it('maps list-table item and defaults description to empty string', () => {
    const item = { name: 'ds', data_source: 'source', resource: 'r' } as DataSetWithName;
    expect(dataSetFromListItem(item)).toEqual({ ...item, description: '' });
  });

  it('maps dataset to form values and defaults missing description/settings', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: { error_mode: 'skip_row' },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.name).toBe('id');
    expect(result.description).toBe('');
    expect(result.data_source).toBe('source');
    expect(result.resource).toBe('r');
    expect(result.settings.fieldValues.error_mode).toBe('skip_row');
    expect(result.settings.fieldValues.partition_detection).toBe('');
    expect(result.settings.format).toBe('');
  });

  it('maps boolean settings back to form values', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: {
        header_row: false,
      },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.settings.fieldValues.header_row).toBe('false');
  });

  it('maps numeric settings to strings', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: {
        max_errors: 10,
        max_error_ratio: 0.1,
        skip_rows: 12,
      },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.settings.fieldValues.max_errors).toBe('10');
    expect(result.settings.fieldValues.max_error_ratio).toBe('0.1');
    expect(result.settings.fieldValues.skip_rows).toBe('12');
  });

  it('encodes non-printable quote and escape characters into \\t / \\n / \\r for the form', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: {
        quote: '\t',
        escape: '\t',
      },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.settings.fieldValues.quote).toBe('\\t');
    expect(result.settings.fieldValues.escape).toBe('\\t');
  });

  it('keeps a tab delimiter as the tab character so its option stays selected', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: {
        delimiter: '\t',
      },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.settings.fieldValues.delimiter).toBe('\t');
  });

  it('maps new universal settings', () => {
    const data: DataSetWithName = {
      name: 'id',
      data_source: 'source',
      resource: 'r',
      settings: {
        schema_resolution: 'union_by_name',
        partition_path: '/year={year}/',
        file_exclusions: ['**/tmp/**'],
      },
    };

    const result = dataSetToFormValues(data, allFieldDefinitions);
    expect(result.settings.schema_resolution).toBe('union_by_name');
    expect(result.settings.fieldValues.partition_path).toBe('/year={year}/');
    expect(result.settings.fieldListValues.file_exclusions).toEqual(['**/tmp/**']);
    expect(result.ui.fileExclusionsExplicitlyEmpty).toBe(false);
  });

  it.each([
    ['an explicit empty list', { file_exclusions: [] }, true],
    ['an omitted setting', { format: 'csv' as const }, false],
    ['missing settings', undefined, false],
  ])('flags file_exclusions as explicitly empty only for %s', (_label, settings, expected) => {
    const result = dataSetToFormValues(
      {
        name: 'id',
        data_source: 'source',
        resource: 'r',
        settings,
      },
      allFieldDefinitions
    );

    expect(result.settings.fieldListValues.file_exclusions).toEqual([]);
    expect(result.ui.fileExclusionsExplicitlyEmpty).toBe(expected);
  });

  describe('getClonedDatasetName', () => {
    it('appends "-copy" to a short name unchanged', () => {
      expect(getClonedDatasetName('logs')).toBe('logs-copy');
    });

    it('shortens a 255-byte name so the copy name fits within the limit', () => {
      const name = 'a'.repeat(MAX_INDEX_NAME_BYTES);
      const cloned = getClonedDatasetName(name);

      expect(cloned).toBe(`${'a'.repeat(MAX_INDEX_NAME_BYTES - 5)}-copy`);
      expect(isValidIndexName(cloned)).toBe(true);
    });

    it('shortens a multibyte name on character boundaries', () => {
      // '日' is 3 bytes and '😀' is 4 bytes (a surrogate pair) in UTF-8. The 247-byte prefix
      // leaves 3 bytes before the suffix: room for a lone surrogate, but not the whole emoji.
      const prefix = `${'日'.repeat(82)}a`;
      expect(getByteLength(prefix)).toBe(247);
      const name = `${prefix}😀`;

      const cloned = getClonedDatasetName(name);

      expect(cloned).toBe(`${prefix}-copy`);
      expect(getByteLength(cloned)).toBeLessThanOrEqual(MAX_INDEX_NAME_BYTES);
      expect(isValidIndexName(cloned)).toBe(true);
    });
  });

  describe('WHEN a saved mapping has no path', () => {
    const data: DataSetWithName = {
      name: 'logs',
      data_source: 'source',
      resource: 'r',
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          message: { type: 'keyword' },
        },
      },
    };

    it('uses the field name as the implicit source path of @timestamp', () => {
      const { fields } = cloneDataSetToFormValues(data, allFieldDefinitions).mappings;

      expect(fields.find(({ name }) => name === '@timestamp')?.path).toBe('@timestamp');
    });

    it('leaves the optional source path of other fields empty', () => {
      const { fields } = dataSetToFormValues(data, allFieldDefinitions).mappings;

      expect(fields.find(({ name }) => name === 'message')?.path).toBe('');
    });
  });

  it('keeps an explicit empty file_exclusions when copying a dataset', () => {
    const result = cloneDataSetToFormValues(
      {
        name: 'logs',
        data_source: 'source',
        resource: 'r',
        settings: { file_exclusions: [] },
      },
      allFieldDefinitions
    );

    expect(result.ui.fileExclusionsExplicitlyEmpty).toBe(true);
  });

  it('copies a dataset to form values with "-copy" appended to the name', () => {
    const data: DataSetWithName = {
      name: 'logs',
      data_source: 'source',
      resource: 'r',
      description: 'desc',
      settings: { format: 'csv', delimiter: ';', target_split_size: '64mb' },
    };

    expect(cloneDataSetToFormValues(data, allFieldDefinitions)).toEqual({
      ...dataSetToFormValues(data, allFieldDefinitions),
      name: 'logs-copy',
    });
  });
});
