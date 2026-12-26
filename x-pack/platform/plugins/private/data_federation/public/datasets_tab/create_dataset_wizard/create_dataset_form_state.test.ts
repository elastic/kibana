/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createDatasetWizardStrings } from './create_dataset_wizard_i18n';
import {
  emptyCreateDatasetSettingsFormValues,
  emptyDatasetFormValues,
} from './dataset_form_initial_values';
import {
  buildDatasetSettingsFromFormValues,
  isFieldConditionMet,
  validateDelimiter,
  validateDistinctCsvCharacter,
  validateEscapeCharacter,
  validateQuoteCharacter,
  validateRequiredField,
  validateNumberConstraints,
  type CreateDatasetSettingsFormValues,
  type DatasetFormatFormValue,
  type FieldFormValues,
  type FieldListFormValues,
} from './create_dataset_form_state';
import { DatasetFieldsService } from './options_step/dataset_fields_service';

const datasetFieldsService = new DatasetFieldsService();
const allFieldDefinitions = datasetFieldsService.getAllFieldDefinitions();

const settingsWith = (
  settings: Partial<Omit<CreateDatasetSettingsFormValues, 'fieldValues' | 'fieldListValues'>> = {},
  fieldValues: FieldFormValues = {},
  fieldListValues: FieldListFormValues = {}
): CreateDatasetSettingsFormValues => {
  const empty = emptyCreateDatasetSettingsFormValues(allFieldDefinitions);
  return {
    ...empty,
    ...settings,
    fieldValues: { ...empty.fieldValues, ...fieldValues },
    fieldListValues: { ...empty.fieldListValues, ...fieldListValues },
  };
};

const build = (settings: CreateDatasetSettingsFormValues) =>
  buildDatasetSettingsFromFormValues(
    settings,
    datasetFieldsService.getFieldDefinitions(settings.format)
  );

describe('create_dataset_form_state', () => {
  describe('validateRequiredField', () => {
    const partitionPath = allFieldDefinitions.find(({ id }) => id === 'partition_path');
    if (!partitionPath) throw new Error('partition_path definition not found');
    const validate = validateRequiredField(partitionPath);
    const formWith = (partitionDetection: '' | 'auto' | 'hive' | 'none' | 'template') => {
      const values = emptyDatasetFormValues(allFieldDefinitions);
      values.settings.fieldValues.partition_detection = partitionDetection;
      return values;
    };

    it('requires a non-blank value while the field is shown and its condition holds', () => {
      expect(validate('', formWith('template'))).toBe(
        createDatasetWizardStrings.settingsFieldRequired
      );
      expect(validate('   ', formWith('template'))).toBe(
        createDatasetWizardStrings.settingsFieldRequired
      );
      expect(validate('/year={year}/', formWith('template'))).toBe(true);
    });

    it.each(['', 'auto'] as const)(
      'allows an empty value while the field is shown but its condition does not hold (%p)',
      (partitionDetection) => {
        expect(validate('', formWith(partitionDetection))).toBe(true);
      }
    );

    it.each(['hive', 'none'] as const)(
      'allows an empty value while the field is hidden (%p)',
      (partitionDetection) => {
        expect(validate('', formWith(partitionDetection))).toBe(true);
      }
    );

    it('requires a value whenever the field is shown when required is true', () => {
      const validateAlways = validateRequiredField({
        ...partitionPath,
        validation: { required: true },
      });
      expect(validateAlways('', formWith('auto'))).toBe(
        createDatasetWizardStrings.settingsFieldRequired
      );
      expect(validateAlways('', formWith('hive'))).toBe(true);
    });
  });

  describe('validateNumberConstraints', () => {
    it('accepts an empty value and whole numbers within min and max', () => {
      const validate = validateNumberConstraints({ min: 0, max: 1000, step: 1 });
      expect(validate('')).toBe(true);
      expect(validate('0')).toBe(true);
      expect(validate('1000')).toBe(true);
    });

    it('rejects values outside min and max, or fractions when the step is 1', () => {
      const validate = validateNumberConstraints({ min: 0, max: 1000, step: 1 });
      const message = createDatasetWizardStrings.settingsNumberBetween(0, 1000, true);
      expect(message).toBe('Must be a whole number between 0 and 1000.');
      expect(validate('-1')).toBe(message);
      expect(validate('1.5')).toBe(message);
      expect(validate('1001')).toBe(message);
      expect(validate('abc')).toBe(message);
    });

    it('accepts any decimal within min and max when the step is a decimal', () => {
      const validate = validateNumberConstraints({ min: 0, max: 1, step: 0.01 });
      expect(validate('0.07')).toBe(true);
      expect(validate('0.105')).toBe(true);
      expect(validate('2')).toBe('Must be a number between 0 and 1.');
    });

    it('describes a bound on one side only, or only a step of 1', () => {
      expect(validateNumberConstraints({ min: 0, step: 1 })('-1')).toBe(
        'Must be a whole number of 0 or more.'
      );
      expect(validateNumberConstraints({ max: 5 })('6')).toBe('Must be a number of 5 or less.');
      expect(validateNumberConstraints({ step: 1 })('0.5')).toBe('Must be a whole number.');
    });
  });

  describe('validateDelimiter', () => {
    it('accepts empty and a single character', () => {
      expect(validateDelimiter('')).toBe(true);
      expect(validateDelimiter(',')).toBe(true);
      expect(validateDelimiter(' ')).toBe(true);
      expect(validateDelimiter('\t')).toBe(true);
    });

    it.each(['\\t', '\\\\'])('accepts the %s escape sequence', (value) => {
      expect(validateDelimiter(value)).toBe(true);
    });

    it.each(['ab', '\\a', '\\0', '::', '\\tt'])('rejects %s', (value) => {
      expect(validateDelimiter(value)).toBe(createDatasetWizardStrings.settingsDelimiterInvalid);
    });
  });

  describe.each([
    ['validateDelimiter', validateDelimiter, createDatasetWizardStrings.settingsDelimiterInvalid],
    [
      'validateQuoteCharacter',
      validateQuoteCharacter,
      createDatasetWizardStrings.settingsQuoteInvalid,
    ],
    [
      'validateEscapeCharacter',
      validateEscapeCharacter,
      createDatasetWizardStrings.settingsEscapeInvalid,
    ],
  ])('%s line terminators', (_name, validate, invalidMessage) => {
    it.each([
      ['a newline character', '\n'],
      ['a carriage return character', '\r'],
      ['the \\n sequence', '\\n'],
      ['the \\r sequence', '\\r'],
    ])('rejects %s', (_label, value) => {
      expect(validate(value)).toBe(invalidMessage);
    });
  });

  describe('validateEscapeCharacter', () => {
    it('accepts empty and a single character', () => {
      expect(validateEscapeCharacter('')).toBe(true);
      expect(validateEscapeCharacter('\\')).toBe(true);
      expect(validateEscapeCharacter('/')).toBe(true);
    });

    it('accepts \\t and \\\\ escape sequences', () => {
      expect(validateEscapeCharacter('\\t')).toBe(true);
      expect(validateEscapeCharacter('\\\\')).toBe(true);
    });

    it.each(['none', 'NONE', 'None'])('accepts %s to turn off escaping', (value) => {
      expect(validateEscapeCharacter(value)).toBe(true);
    });

    it('rejects two characters when the first is not a backslash', () => {
      expect(validateEscapeCharacter('ab')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
      expect(validateEscapeCharacter('""')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
    });

    it('rejects unsupported backslash escape sequences', () => {
      expect(validateEscapeCharacter('\\a')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
      expect(validateEscapeCharacter('\\0')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
      expect(validateEscapeCharacter('\\u')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
    });

    it('rejects values longer than two characters', () => {
      expect(validateEscapeCharacter('abc')).toBe(createDatasetWizardStrings.settingsEscapeInvalid);
      expect(validateEscapeCharacter('\\abc')).toBe(
        createDatasetWizardStrings.settingsEscapeInvalid
      );
    });
  });

  describe('validateQuoteCharacter', () => {
    it('accepts empty and a single character', () => {
      expect(validateQuoteCharacter('')).toBe(true);
      expect(validateQuoteCharacter('"')).toBe(true);
      expect(validateQuoteCharacter("'")).toBe(true);
    });

    it.each(['none', 'NONE', 'None'])('accepts %s to turn off quoting', (value) => {
      expect(validateQuoteCharacter(value)).toBe(true);
    });

    it.each(['\\t', '\\\\'])('accepts the escape sequence %s', (value) => {
      expect(validateQuoteCharacter(value)).toBe(true);
    });

    it('rejects multi-character values', () => {
      expect(validateQuoteCharacter('non')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter(' none')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter('\\b')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter('\\T')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter('ab')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter('\\a')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
      expect(validateQuoteCharacter('\\abc')).toBe(createDatasetWizardStrings.settingsQuoteInvalid);
    });
  });

  describe('validateDistinctCsvCharacter', () => {
    const formValues = (fieldValues: FieldFormValues, format: DatasetFormatFormValue = 'csv') => {
      const values = emptyDatasetFormValues(allFieldDefinitions);
      return { ...values, settings: settingsWith({ format }, fieldValues) };
    };
    const conflictsOf = (fieldValues: FieldFormValues, format: DatasetFormatFormValue = 'csv') => {
      const values = formValues(fieldValues, format);
      return (['delimiter', 'quote', 'escape'] as const).filter(
        (name) => validateDistinctCsvCharacter(name)('', values) !== true
      );
    };

    it('returns the conflict message', () => {
      expect(validateDistinctCsvCharacter('quote')('', formValues({ quote: ',' }))).toBe(
        createDatasetWizardStrings.settingsCsvCharactersNotDistinct
      );
    });

    it('accepts distinct and unset characters', () => {
      expect(conflictsOf({ delimiter: ';', quote: "'", escape: '/' })).toEqual([]);
      expect(conflictsOf({})).toEqual([]);
    });

    it('ignores the quote, which is hidden and not sent, in escaped mode', () => {
      expect(conflictsOf({ mode: 'escaped', delimiter: '|', quote: '|' })).toEqual([]);
      expect(conflictsOf({ mode: 'quoted', delimiter: '|', quote: '|' })).toEqual([
        'delimiter',
        'quote',
      ]);
    });

    it('flags only the explicitly set fields that share a character', () => {
      expect(conflictsOf({ delimiter: '|', quote: '|', escape: '/' })).toEqual([
        'delimiter',
        'quote',
      ]);
    });

    it('compares escape sequences by the character they represent', () => {
      expect(conflictsOf({ delimiter: '\t', quote: '\\t' })).toEqual(['delimiter', 'quote']);
      expect(conflictsOf({ delimiter: '\\\\', escape: '\\' })).toEqual(['delimiter', 'escape']);
    });

    it('ignores non-CSV formats', () => {
      expect(conflictsOf({ delimiter: '|', quote: '|' }, 'parquet')).toEqual([]);
      expect(conflictsOf({ delimiter: '|', quote: '|' }, '')).toEqual([]);
    });

    describe('WHEN the format is csv (quoting and escaping on by default)', () => {
      it('flags a delimiter or escape that matches the default quote', () => {
        expect(conflictsOf({ delimiter: '"' })).toEqual(['delimiter']);
        expect(conflictsOf({ escape: '"' })).toEqual(['escape']);
      });

      it('flags a delimiter or quote that matches the default escape', () => {
        expect(conflictsOf({ delimiter: '\\\\' })).toEqual(['delimiter']);
        expect(conflictsOf({ quote: '\\' })).toEqual(['quote']);
      });

      it('flags a quote or escape that matches the default delimiter', () => {
        expect(conflictsOf({ quote: ',' })).toEqual(['quote']);
        expect(conflictsOf({ escape: ',' })).toEqual(['escape']);
      });

      it('ignores a character turned off with none', () => {
        expect(conflictsOf({ delimiter: '"', quote: 'none' })).toEqual([]);
        expect(conflictsOf({ delimiter: '\\\\', escape: 'NONE' })).toEqual([]);
      });
    });

    describe('WHEN the format is tsv (quoting and escaping off by default)', () => {
      it('ignores the inactive default quote and escape', () => {
        expect(conflictsOf({ delimiter: '"' }, 'tsv')).toEqual([]);
        expect(conflictsOf({ delimiter: '\\\\' }, 'tsv')).toEqual([]);
      });

      it('flags an explicit quote or escape that matches the default tab delimiter', () => {
        expect(conflictsOf({ quote: '\\t' }, 'tsv')).toEqual(['quote']);
        expect(conflictsOf({ escape: '\\t' }, 'tsv')).toEqual(['escape']);
      });
    });

    describe('WHEN a mode is set', () => {
      it('plain turns off the default quote and escape', () => {
        expect(conflictsOf({ mode: 'plain', delimiter: '"' })).toEqual([]);
        expect(conflictsOf({ mode: 'plain', delimiter: '\\\\' })).toEqual([]);
      });

      it('escaped turns on only the default escape', () => {
        expect(conflictsOf({ mode: 'escaped', delimiter: '"' })).toEqual([]);
        expect(conflictsOf({ mode: 'escaped', delimiter: '\\\\' })).toEqual(['delimiter']);
      });

      it('quoted turns on the default quote and escape for tsv', () => {
        expect(conflictsOf({ mode: 'quoted', delimiter: '"' }, 'tsv')).toEqual(['delimiter']);
      });
    });
  });

  describe('isFieldConditionMet', () => {
    it('matches a single value', () => {
      const condition = { field: 'partition_detection', equals: 'template' };
      expect(isFieldConditionMet(condition, 'template')).toBe(true);
      expect(isFieldConditionMet(condition, 'hive')).toBe(false);
      expect(isFieldConditionMet(condition, undefined)).toBe(false);
    });

    it('matches any of several values', () => {
      const condition = { field: 'error_mode', oneOf: ['skip_row', 'null_field'] };
      expect(isFieldConditionMet(condition, 'skip_row')).toBe(true);
      expect(isFieldConditionMet(condition, 'null_field')).toBe(true);
      expect(isFieldConditionMet(condition, 'fail_fast')).toBe(false);
      expect(isFieldConditionMet(condition, '')).toBe(false);
    });

    it('matches an empty value when one of several values is empty', () => {
      const condition = { field: 'partition_detection', oneOf: ['', 'auto', 'template'] };
      expect(isFieldConditionMet(condition, '')).toBe(true);
      expect(isFieldConditionMet(condition, undefined)).toBe(true);
      expect(isFieldConditionMet(condition, 'auto')).toBe(true);
      expect(isFieldConditionMet(condition, 'hive')).toBe(false);
    });

    it('matches any value but the excluded one', () => {
      const condition = { field: 'mode', notEquals: 'escaped' };
      expect(isFieldConditionMet(condition, 'quoted')).toBe(true);
      expect(isFieldConditionMet(condition, '')).toBe(true);
      expect(isFieldConditionMet(condition, undefined)).toBe(true);
      expect(isFieldConditionMet(condition, 'escaped')).toBe(false);
    });
  });

  describe('emptyCreateDatasetSettingsFormValues', () => {
    it('returns empty-string defaults for all fields', () => {
      expect(emptyCreateDatasetSettingsFormValues(allFieldDefinitions)).toEqual({
        format: '',
        schema_resolution: '',
        fieldValues: Object.fromEntries(
          datasetFieldsService
            .getAllFieldDefinitionIds()
            .filter((id) => id !== 'file_exclusions')
            .map((id) => [id, ''])
        ),
        fieldListValues: { file_exclusions: [] },
      });
    });

    it('includes an empty value for every field definition except string lists', () => {
      expect(
        Object.keys(emptyCreateDatasetSettingsFormValues(allFieldDefinitions).fieldValues)
      ).toEqual([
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
        'multiline_fields',
        'pad_short_rows',
        'segment_size',
        'partition_detection',
        'partition_path',
        'error_mode',
        'max_errors',
        'max_error_ratio',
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
        'partition_types',
      ]);
    });
  });

  describe('buildDatasetSettingsFromFormValues', () => {
    it('returns undefined when all fields are unset', () => {
      expect(build(settingsWith())).toBeUndefined();
    });

    it('omits empty-string fields and returns only set fields', () => {
      expect(build(settingsWith({}, { partition_detection: 'hive' }))).toEqual({
        partition_detection: 'hive',
      });
    });

    it('maps schema_resolution under any format', () => {
      expect(build(settingsWith({ schema_resolution: 'union_by_name' }))).toEqual({
        schema_resolution: 'union_by_name',
      });
    });

    it.each(['auto', 'template'] as const)(
      'maps partition_path when partition detection is %p',
      (partitionDetection) => {
        expect(
          build(
            settingsWith(
              {},
              { partition_detection: partitionDetection, partition_path: '/year={year}/' }
            )
          )
        ).toEqual({ partition_detection: partitionDetection, partition_path: '/year={year}/' });
      }
    );

    it('maps partition_path when partition detection is the default', () => {
      expect(build(settingsWith({}, { partition_path: '/year={year}/' }))).toEqual({
        partition_path: '/year={year}/',
      });
    });

    it.each(['hive', 'none'] as const)(
      'omits partition_path when partition detection is %p',
      (partitionDetection) => {
        expect(
          build(
            settingsWith(
              {},
              { partition_detection: partitionDetection, partition_path: '/year={year}/' }
            )
          )
        ).toEqual({ partition_detection: partitionDetection });
      }
    );

    it.each(['csv', 'tsv'] as const)('omits the %s quote in escaped mode', (format) => {
      expect(build(settingsWith({ format }, { mode: 'escaped', quote: "'" }))).toEqual({
        format,
        mode: 'escaped',
      });
      expect(build(settingsWith({ format }, { mode: 'quoted', quote: "'" }))).toEqual({
        format,
        mode: 'quoted',
        quote: "'",
      });
    });

    it('omits file_exclusions when empty and includes custom values', () => {
      expect(build(settingsWith())).toBeUndefined();
      expect(build(settingsWith({}, {}, { file_exclusions: ['**/tmp/**'] }))).toEqual({
        file_exclusions: ['**/tmp/**'],
      });
    });

    it('ignores format-specific fields when no format is selected', () => {
      expect(build(settingsWith({}, { error_mode: 'skip_row' }))).toEqual({
        error_mode: 'skip_row',
      });
      expect(build(settingsWith({}, { delimiter: ',' }))).toBeUndefined();
    });

    it('includes datetime_format for ndjson', () => {
      expect(build(settingsWith({ format: 'ndjson' }, { datetime_format: 'yyyy-MM-dd' }))).toEqual({
        format: 'ndjson',
        datetime_format: 'yyyy-MM-dd',
      });
    });

    it('converts header_row boolean form values correctly', () => {
      expect(build(settingsWith({ format: 'csv' }, { header_row: 'true' }))).toEqual({
        format: 'csv',
        header_row: true,
      });
      expect(build(settingsWith({ format: 'csv' }, { header_row: 'false' }))).toEqual({
        format: 'csv',
        header_row: false,
      });
      expect(build(settingsWith({ format: 'csv' }, { header_row: '' }))).toEqual({ format: 'csv' });
    });

    const csv = { format: 'csv' } as const;
    const skipRow = { error_mode: 'skip_row' } as const;

    it('includes max_errors of 0', () => {
      expect(build(settingsWith(csv, { ...skipRow, max_errors: '0' }))).toEqual({
        format: 'csv',
        error_mode: 'skip_row',
        max_errors: 0,
      });
    });

    it('omits max_errors when it is not a whole number of 0 or more', () => {
      expect(build(settingsWith(csv, { ...skipRow, max_errors: '-1' }))).toEqual({
        format: 'csv',
        error_mode: 'skip_row',
      });
      expect(build(settingsWith(csv, { ...skipRow, max_errors: '1.5' }))).toEqual({
        format: 'csv',
        error_mode: 'skip_row',
      });
    });

    it('includes max_error_ratio as a float', () => {
      expect(build(settingsWith(csv, { ...skipRow, max_error_ratio: '0.5' }))).toEqual({
        format: 'csv',
        error_mode: 'skip_row',
        max_error_ratio: 0.5,
      });
    });

    it.each(['', 'fail_fast'] as const)(
      'omits max_errors and max_error_ratio when the error mode is "%s"',
      (errorMode) => {
        expect(
          build(
            settingsWith(csv, {
              error_mode: errorMode,
              max_errors: '5',
              max_error_ratio: '0.5',
            })
          )
        ).toEqual(errorMode ? { format: 'csv', error_mode: errorMode } : { format: 'csv' });
      }
    );

    it('includes skip_rows for csv when in range', () => {
      expect(build(settingsWith({ format: 'csv' }, { skip_rows: '0' }))).toEqual({
        format: 'csv',
        skip_rows: 0,
      });
      expect(build(settingsWith({ format: 'csv' }, { skip_rows: '1000' }))).toEqual({
        format: 'csv',
        skip_rows: 1000,
      });
    });

    it('omits skip_rows when out of range', () => {
      expect(build(settingsWith({ format: 'csv' }, { skip_rows: '1001' }))).toEqual({
        format: 'csv',
      });
    });

    it('includes an explicit encoding, including the default UTF-8', () => {
      expect(build(settingsWith({ format: 'csv' }, { encoding: 'UTF-8' }))).toEqual({
        format: 'csv',
        encoding: 'UTF-8',
      });
      expect(build(settingsWith({ format: 'csv' }, { encoding: 'UTF-16' }))).toEqual({
        format: 'csv',
        encoding: 'UTF-16',
      });
    });

    it('includes a selected default datetime_format', () => {
      expect(
        build(settingsWith({ format: 'csv' }, { datetime_format: 'strict_date_optional_time' }))
      ).toEqual({ format: 'csv', datetime_format: 'strict_date_optional_time' });
    });

    it.each(['', 'quoted', 'escaped', 'plain'] as const)(
      'includes explicit CSV quote and escape characters matching the defaults with mode %p',
      (mode) => {
        expect(build(settingsWith({ format: 'csv' }, { mode, quote: '"', escape: '\\' }))).toEqual({
          format: 'csv',
          ...(mode ? { mode } : {}),
          // The quote is hidden, and so not sent, in escaped mode.
          ...(mode === 'escaped' ? {} : { quote: '"' }),
          escape: '\\',
        });
      }
    );

    it('includes non-default CSV quote and escape characters', () => {
      expect(build(settingsWith({ format: 'csv' }, { quote: "'", escape: '"' }))).toEqual({
        format: 'csv',
        quote: "'",
        escape: '"',
      });
    });

    it('includes a quote of none to turn off quoting', () => {
      expect(build(settingsWith({ format: 'csv' }, { quote: 'none' }))).toEqual({
        format: 'csv',
        quote: 'none',
      });
    });

    it('does not decode the \\t escape sequence in the payload (API receives the literal sequence)', () => {
      expect(build(settingsWith({ format: 'tsv' }, { escape: '\\t' }))).toEqual({
        format: 'tsv',
        escape: '\\t',
      });
    });

    it('does not decode the \\\\ escape sequence in the payload (API receives the literal sequence)', () => {
      expect(build(settingsWith({ format: 'tsv' }, { escape: '\\\\' }))).toEqual({
        format: 'tsv',
        escape: '\\\\',
      });
    });

    it('includes an explicit column_prefix, including the default col', () => {
      expect(build(settingsWith({ format: 'csv' }, { column_prefix: 'col' }))).toEqual({
        format: 'csv',
        column_prefix: 'col',
      });
    });

    it('includes a double backslash for CSV as the literal sequence', () => {
      expect(build(settingsWith({ format: 'csv' }, { escape: '\\\\' }))).toEqual({
        format: 'csv',
        escape: '\\\\',
      });
    });

    it('includes trim_spaces when explicitly set and omits it when unset', () => {
      expect(build(settingsWith({ format: 'csv' }, { trim_spaces: 'true' }))).toEqual({
        format: 'csv',
        trim_spaces: true,
      });
      expect(build(settingsWith({ format: 'csv' }, { trim_spaces: 'false' }))).toEqual({
        format: 'csv',
        trim_spaces: false,
      });
      expect(build(settingsWith({ format: 'csv' }, { trim_spaces: '' }))).toEqual({
        format: 'csv',
      });
    });

    it('includes format and CSV fields together', () => {
      expect(
        build(settingsWith({ format: 'csv' }, { delimiter: ',', header_row: 'true' }))
      ).toEqual({ format: 'csv', delimiter: ',', header_row: true });
    });

    it('excludes CSV-only fields when format is parquet', () => {
      const result = build(
        settingsWith(
          { format: 'parquet' },
          {
            error_mode: 'skip_row',
            max_errors: '5',
            delimiter: ',',
            mode: 'quoted',
            header_row: 'true',
            encoding: 'UTF-8',
          }
        )
      );
      expect(result).toEqual({ format: 'parquet', error_mode: 'skip_row', max_errors: 5 });
    });

    it('excludes CSV-only fields when format is ndjson', () => {
      const result = build(settingsWith({ format: 'ndjson' }, { delimiter: ',', mode: 'quoted' }));
      expect(result).toEqual({ format: 'ndjson' });
    });
  });
});
