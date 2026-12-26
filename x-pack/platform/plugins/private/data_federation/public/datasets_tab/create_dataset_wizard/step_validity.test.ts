/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TIMESTAMP_FIELD_ID, TIMESTAMP_LOGICAL_FIELD_NAME } from './constants';
import type { CreateDatasetFormValues, FieldFormValues } from './create_dataset_form_state';
import { emptyDatasetFormValues } from './dataset_form_initial_values';
import { getValidStepIds } from './step_validity';
import { DatasetFieldsService } from './options_step/dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

/** Runs `getValidStepIds` with the field definitions of the format the values choose. */
const validStepIdsFor = (values: CreateDatasetFormValues) =>
  getValidStepIds(values, datasetFieldsService.getFieldDefinitions(values.settings.format));

type SettingsInput = Partial<Omit<CreateDatasetFormValues['settings'], 'fieldValues'>>;

const buildValues = ({
  settings,
  fieldValues,
  mappings,
}: {
  settings?: SettingsInput;
  fieldValues?: FieldFormValues;
  mappings?: Partial<CreateDatasetFormValues['mappings']>;
} = {}): CreateDatasetFormValues => {
  const values = emptyDatasetFormValues(allFieldDefinitions);
  return {
    ...values,
    settings: {
      ...values.settings,
      format: 'csv',
      ...settings,
      fieldValues: { ...values.settings.fieldValues, ...fieldValues },
    },
    mappings: { dynamic: true, fields: [], ...mappings },
  };
};

describe('getValidStepIds', () => {
  it('SHOULD include every skippable step WHEN all values are valid', () => {
    expect(validStepIdsFor(buildValues())).toEqual(['settings', 'mapping']);
  });

  describe('WHEN an Additional settings rule fails', () => {
    it.each<[string, SettingsInput, FieldFormValues]>([
      ['an invalid delimiter', {}, { delimiter: 'ab' }],
      ['an invalid quote character', {}, { quote: 'ab' }],
      ['an invalid escape character', {}, { escape: 'ab' }],
      ['an out of range skip rows', {}, { skip_rows: '1001' }],
      ['a quote character equal to the escape character', {}, { quote: "'", escape: "'" }],
      ['a template partition detection without a path', {}, { partition_detection: 'template' }],
      [
        'an invalid max errors with a budget error mode',
        {},
        { error_mode: 'skip_row', max_errors: 'x' },
      ],
      [
        'an invalid max error ratio with a budget error mode',
        {},
        { error_mode: 'null_field', max_error_ratio: '2' },
      ],
    ])('SHOULD exclude the settings step for %s', (_label, settings, fieldValues) => {
      expect(validStepIdsFor(buildValues({ settings, fieldValues }))).toEqual(['mapping']);
    });
  });

  describe('WHEN a rule fails for a field the step does not show', () => {
    it.each<[string, SettingsInput, FieldFormValues]>([
      ['CSV characters for a non CSV format', { format: 'parquet' }, { delimiter: 'ab' }],
      ['max errors without a budget error mode', {}, { error_mode: 'fail_fast', max_errors: 'x' }],
      ['a partition path without template detection', {}, { partition_detection: 'hive' }],
      ['an empty partition path with auto detection', {}, { partition_detection: 'auto' }],
    ])('SHOULD include the settings step for %s', (_label, settings, fieldValues) => {
      expect(validStepIdsFor(buildValues({ settings, fieldValues }))).toEqual([
        'settings',
        'mapping',
      ]);
    });
  });

  describe('WHEN a delimiter matches the default quote of only one format', () => {
    it('SHOULD include the settings step for TSV', () => {
      expect(
        validStepIdsFor(
          buildValues({ settings: { format: 'tsv' }, fieldValues: { delimiter: '"' } })
        )
      ).toEqual(['settings', 'mapping']);
    });

    it('SHOULD exclude the settings step for CSV', () => {
      expect(
        validStepIdsFor(
          buildValues({ settings: { format: 'csv' }, fieldValues: { delimiter: '"' } })
        )
      ).toEqual(['mapping']);
    });
  });

  describe('WHEN a Mapping rule fails', () => {
    it.each<[string, Partial<CreateDatasetFormValues['mappings']>]>([
      [
        'a timestamp field without a path',
        {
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
      ],
      ['a defined schema without mapped fields', { dynamic: false }],
    ])('SHOULD exclude the mapping step for %s', (_label, mappings) => {
      expect(validStepIdsFor(buildValues({ mappings }))).toEqual(['settings']);
    });
  });
});
