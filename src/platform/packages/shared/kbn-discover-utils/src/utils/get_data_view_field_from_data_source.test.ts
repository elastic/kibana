/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { DataViewSource } from '@kbn/data-source';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { createDataViewWithBytesField, esqlSourceOverridingBytesType } from '../__mocks__';
import { getDataViewFieldFromDataSource } from './get_data_view_field_from_data_source';

describe('getDataViewFieldFromDataSource', () => {
  it('builds the field of an ES|QL source from its column', () => {
    const field = getDataViewFieldFromDataSource(esqlSourceOverridingBytesType, 'bytes');

    expect(field?.type).toBe('string');
    expect(field?.esTypes).toEqual(['keyword']);
  });

  it('marks the field of a computed ES|QL column', () => {
    const esqlSource = createMockEsqlSource([
      { name: 'total', type: 'number', esType: 'long', source: 'esql-result' },
      { name: 'bytes', type: 'number', esType: 'long', source: 'index' },
    ]);

    expect(getDataViewFieldFromDataSource(esqlSource, 'total')?.isComputedColumn).toBe(true);
    expect(getDataViewFieldFromDataSource(esqlSource, 'bytes')?.isComputedColumn).toBe(false);
  });

  it('returns the same field for the same ES|QL source and column', () => {
    expect(getDataViewFieldFromDataSource(esqlSourceOverridingBytesType, 'bytes')).toBe(
      getDataViewFieldFromDataSource(esqlSourceOverridingBytesType, 'bytes')
    );
  });

  it('returns no field for a column the ES|QL source does not have', () => {
    expect(
      getDataViewFieldFromDataSource(esqlSourceOverridingBytesType, 'unknown')
    ).toBeUndefined();
  });

  it('returns the data view field for a data view source', () => {
    const dataView = createDataViewWithBytesField();

    expect(getDataViewFieldFromDataSource(new DataViewSource(dataView), 'bytes')).toBe(
      dataView.fields.getByName('bytes')
    );
  });
});
