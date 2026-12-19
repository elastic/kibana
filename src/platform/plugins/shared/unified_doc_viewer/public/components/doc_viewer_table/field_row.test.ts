/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { fieldFormatsMock } from '@kbn/field-formats-plugin/common/mocks';
import { buildFieldRowMock } from './field_row.mocks';

describe('FieldRow', () => {
  it('reads the field and the formatter of an ES|QL column from the data source', () => {
    const getDefaultInstance = jest.mocked(fieldFormatsMock.getDefaultInstance);
    getDefaultInstance.mockClear();
    const row = buildFieldRowMock({
      name: 'bytes',
      flattenedValue: 100,
      dataSource: createMockEsqlSource([
        { name: 'bytes', type: 'number', esType: 'long', source: 'index' },
      ]),
    });

    expect(row.dataViewField?.type).toBe('number');
    expect(row.fieldType).toBe('number');
    expect(row.formattedAsText).toBe('100');
    expect(row.formattedAsReact).toBe(100);
    expect(getDefaultInstance).toHaveBeenCalledTimes(2);
    expect(getDefaultInstance).toHaveBeenCalledWith('number', ['long']);
  });
});
