/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ControlValuesSource } from '@kbn/controls-constants';
import type { FilterableField, FilterableSource } from '@kbn/data-source';
import { getValuesSourceFetchPlan } from './values_source_fetch_plan';

describe('getValuesSourceFetchPlan', () => {
  const dataViewSource: FilterableSource = {
    id: 'myDataViewId',
    title: 'logs-*',
    fields: [],
    getFieldByName: () => undefined,
    isTimeBased: () => false,
  };
  const esqlSource: FilterableSource = {
    kind: 'esql',
    id: 'myEsqlDatasetId',
    title: 'logs-*',
    fields: [],
    getFieldByName: () => undefined,
    isTimeBased: () => false,
  };
  const field: FilterableField = { name: 'host', type: 'string' };

  it.each([
    ['a field', ControlValuesSource.FIELD],
    ['a query', ControlValuesSource.ESQL],
    ['no source', undefined],
  ])(
    'has no plan before the data source is loaded, with %s as the values source',
    (_, valuesSource) => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource,
          esqlQuery: 'FROM logs | KEEP host',
          dataSource: undefined,
          field,
        })
      ).toBeUndefined();
    }
  );

  describe('when the values come from a query', () => {
    it('runs the query of the control, on a data view or on an ES|QL source', () => {
      [dataViewSource, esqlSource].forEach((dataSource) => {
        expect(
          getValuesSourceFetchPlan({
            valuesSource: ControlValuesSource.ESQL,
            esqlQuery: 'FROM logs | KEEP host',
            dataSource,
            field: undefined,
          })
        ).toEqual({ fetchMode: 'esql', query: 'FROM logs | KEEP host' });
      });
    });

    it('has no query yet when the control has none', () => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: ControlValuesSource.ESQL,
          esqlQuery: undefined,
          dataSource: dataViewSource,
          field: undefined,
        })
      ).toEqual({ fetchMode: 'esql', query: undefined });
    });
  });

  describe('when the values come from a field', () => {
    it.each([
      ['with a field', field],
      ['without a field', undefined],
    ])('searches the data view, %s', (_, fieldToUse) => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: ControlValuesSource.FIELD,
          esqlQuery: undefined,
          dataSource: dataViewSource,
          field: fieldToUse,
        })
      ).toEqual({ fetchMode: 'dsl' });
    });

    it('searches the data view when the values source is not set', () => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: undefined,
          esqlQuery: undefined,
          dataSource: dataViewSource,
          field,
        })
      ).toEqual({ fetchMode: 'dsl' });
    });

    it('generates a query for the field of an ES|QL source', () => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: ControlValuesSource.FIELD,
          esqlQuery: undefined,
          dataSource: esqlSource,
          field,
        })
      ).toEqual({ fetchMode: 'esql', query: 'FROM logs-*\n| STATS BY host' });
    });

    it('quotes the name of a field that needs it', () => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: ControlValuesSource.FIELD,
          esqlQuery: undefined,
          dataSource: esqlSource,
          field: { name: 'my field', type: 'string' },
        })
      ).toEqual({ fetchMode: 'esql', query: 'FROM logs-*\n| STATS BY `my field`' });
    });

    it('has no query for an ES|QL source until the field is loaded', () => {
      expect(
        getValuesSourceFetchPlan({
          valuesSource: ControlValuesSource.FIELD,
          esqlQuery: undefined,
          dataSource: esqlSource,
          field: undefined,
        })
      ).toEqual({ fetchMode: 'esql', query: undefined });
    });
  });
});
