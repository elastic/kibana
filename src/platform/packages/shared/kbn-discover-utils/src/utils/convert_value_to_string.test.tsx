/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DataViewSource } from '@kbn/data-source';
import { MISSING_TOKEN } from '@kbn/field-formats-common';
import { fieldFormatsMock } from '@kbn/field-formats-plugin/common/mocks';
import { convertValueToString, serializeCell } from './convert_value_to_string';
import { formatFieldValueText } from './format_value';
import type { DataView, DataViewField } from '@kbn/data-views-plugin/common';
import { buildDataViewMock } from '../__mocks__';

export const mockSourceField = {
  name: '_source',
  type: '_source',
  esTypes: ['_source'],
  scripted: false,
  searchable: false,
  aggregatable: false,
  readFromDocValues: false,
} as DataViewField;

export const mockStringField = {
  count: 0,
  name: 'array_objects.description.keyword',
  type: 'string',
  esTypes: ['keyword'],
  scripted: false,
  searchable: true,
  aggregatable: true,
  readFromDocValues: true,
  subType: {
    multi: {
      parent: 'array_objects.description',
    },
  },
} as DataViewField;

export const dataViewComplexMock = buildDataViewMock({
  name: 'data-view-with-various-field-types',
  fields: [mockSourceField, mockStringField] as DataView['fields'],
  timeFieldName: 'data',
});

// The format_value file has its own test suite, so we can mock it here to avoid duplication.
jest.mock('./format_value');
const mockFormatFieldValueText = jest.mocked(formatFieldValueText);

describe('convertValueToString', () => {
  describe('when the data view field type is _source', () => {
    it('should stringify the flattened value', () => {
      const result = convertValueToString({
        dataSource: new DataViewSource(dataViewComplexMock),
        dataViewField: mockSourceField,
        flattenedValue: 'test',
        dataTableRecord: {
          id: '1',
          raw: {},
          flattened: { testKey: 'testValue' },
        },
        fieldFormats: fieldFormatsMock,
        options: { compatibleWithCSV: true },
      });

      expect(result).toEqual({
        formattedString: `{\"testKey\":\"testValue\"}`,
        withFormula: false,
      });
    });
  });

  describe('when the data view field type is not _source', () => {
    describe('when the flattened value is an array', () => {
      it('should format the values and join them with a comma', () => {
        mockFormatFieldValueText.mockReturnValueOnce('value1').mockReturnValueOnce('value2');

        const result = convertValueToString({
          dataSource: new DataViewSource(dataViewComplexMock),
          dataViewField: mockStringField,
          flattenedValue: ['value1', 'value2'],
          dataTableRecord: {
            id: '1',
            raw: {},
            flattened: { testKey: 'testValue' },
          },
          fieldFormats: fieldFormatsMock,
          options: { compatibleWithCSV: true },
        });

        expect(result).toEqual({
          formattedString: `value1, value2`,
          withFormula: false,
        });
      });
    });

    describe('when the flattened value is not an array', () => {
      it('should format the value', () => {
        mockFormatFieldValueText.mockReturnValue('formattedValue');

        const result = convertValueToString({
          dataSource: new DataViewSource(dataViewComplexMock),
          dataViewField: mockStringField,
          flattenedValue: 'value',
          dataTableRecord: {
            id: '1',
            raw: {},
            flattened: { testKey: 'testValue' },
          },
          fieldFormats: fieldFormatsMock,
          options: { compatibleWithCSV: true },
        });

        expect(result).toEqual({
          formattedString: `formattedValue`,
          withFormula: false,
        });
      });
    });

    describe('when the flattened value is missing', () => {
      beforeEach(() => {
        jest.clearAllMocks();
      });

      it.each([
        ['null', null],
        ['undefined', undefined],
        ['a missing bucket', MISSING_TOKEN],
      ])('should return the dash the grid renders for %s', (_name, flattenedValue) => {
        const result = convertValueToString({
          dataSource: new DataViewSource(dataViewComplexMock),
          dataViewField: mockStringField,
          flattenedValue,
          dataTableRecord: {
            id: '1',
            raw: {},
            flattened: { testKey: 'testValue' },
          },
          fieldFormats: fieldFormatsMock,
          options: { compatibleWithCSV: true },
        });

        // "-" starts a formula, but the dash is our own constant rather than document content,
        // so it must not come back escaped as "'-" even when the value is CSV compatible.
        expect(result).toEqual({
          formattedString: '-',
          withFormula: false,
        });
        expect(mockFormatFieldValueText).not.toHaveBeenCalled();
      });

      it('should keep populated values alongside a missing one', () => {
        mockFormatFieldValueText.mockReturnValueOnce('value2');

        const result = convertValueToString({
          dataSource: new DataViewSource(dataViewComplexMock),
          dataViewField: mockStringField,
          flattenedValue: [null, 'value2'],
          dataTableRecord: {
            id: '1',
            raw: {},
            flattened: { testKey: 'testValue' },
          },
          fieldFormats: fieldFormatsMock,
          options: { compatibleWithCSV: true },
        });

        expect(result.formattedString).toBe('-, value2');
      });
    });
  });
});

describe('serializeCell', () => {
  it('joins parts and tracks formulas with CSV escaping when compatibleWithCSV is true', () => {
    const result = serializeCell(
      ['=SUM(A1)', 'safe, value'],
      (value, escapeText) => escapeText(value),
      { compatibleWithCSV: true }
    );

    expect(result).toEqual({
      formattedString: '"\'=SUM(A1)", "safe, value"',
      withFormula: true,
    });
  });

  it('keeps unescaped placeholders returned directly without calling escapeText', () => {
    const result = serializeCell(
      [null, '=1+1'],
      (value, escapeText) => (value == null ? '-' : escapeText(value)),
      { compatibleWithCSV: true }
    );

    expect(result).toEqual({
      formattedString: '-, "\'=1+1"',
      withFormula: true,
    });
  });

  it('sets withFormula to false when compatibleWithMarkdown is true', () => {
    const result = serializeCell(['=SUM(A1)'], (value, escapeText) => escapeText(value), {
      compatibleWithMarkdown: true,
    });

    expect(result).toEqual({
      formattedString: '=SUM(A1)',
      withFormula: false,
    });
  });
});
