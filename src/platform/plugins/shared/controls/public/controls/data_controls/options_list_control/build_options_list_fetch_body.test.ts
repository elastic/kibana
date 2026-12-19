/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FilterableField, FilterableSource } from '@kbn/data-source';
import type { FetchContext } from '@kbn/presentation-publishing';
import { buildDslFetchBody } from './build_options_list_fetch_body';
import { buildOptionsListDashboardFilters } from '../utils';

jest.mock('../utils', () => ({
  ...jest.requireActual('../utils'),
  buildOptionsListDashboardFilters: jest.fn(),
}));

describe('buildDslFetchBody', () => {
  const fieldSpec = { name: 'host', type: 'string', searchable: true, aggregatable: true };
  const runtimeFieldMap = { day: { type: 'keyword' as const } };
  const dataViewSource: FilterableSource = {
    id: 'data-view-id',
    title: 'metrics-*',
    fields: [],
    getFieldByName: () => undefined,
    toSpec: () => ({ runtimeFieldMap }),
    isTimeBased: () => false,
  };
  const dataViewField: FilterableField = {
    name: 'host',
    type: 'string',
    toSpec: () => fieldSpec,
  };

  it('asks the title of the data view with the spec of the field and the runtime fields', () => {
    const result = buildDslFetchBody({
      dataSource: dataViewSource,
      field: dataViewField,
      fetchContext: { isReload: false, projectRouting: '_alias:*' } as FetchContext,
      useGlobalFilters: true,
      searchString: 'ma',
      sort: { by: '_key', direction: 'asc' },
      searchTechnique: 'prefix',
      requestSize: 10,
      runPastTimeout: false,
      selectedOptions: ['web-01'],
      ignoreValidations: false,
    });

    expect(result).toMatchObject({
      outcome: 'fetch',
      body: {
        kind: 'dsl',
        index: 'metrics-*',
        fieldName: 'host',
        fieldSpec,
        runtimeFieldMap,
        size: 10,
        selectedOptions: ['web-01'],
        projectRouting: '_alias:*',
      },
    });
  });

  describe('searching and sorting', () => {
    const numericField: FilterableField = {
      name: 'weightLbs',
      type: 'number',
      toSpec: () => ({ name: 'weightLbs', type: 'number', searchable: true, aggregatable: true }),
    };

    const buildBody = (
      overrides: Partial<Parameters<typeof buildDslFetchBody>[0]> = {},
      field: FilterableField = dataViewField
    ) =>
      buildDslFetchBody({
        dataSource: dataViewSource,
        field,
        fetchContext: { isReload: false } as FetchContext,
        useGlobalFilters: true,
        searchString: '',
        sort: { by: '_count', direction: 'desc' },
        searchTechnique: 'wildcard',
        requestSize: 10,
        runPastTimeout: false,
        selectedOptions: [],
        ignoreValidations: false,
        ...overrides,
      });

    it('forwards the search string, search technique, and sort to the request', () => {
      expect(
        buildBody({
          searchString: 'gr',
          searchTechnique: 'prefix',
          sort: { by: '_key', direction: 'asc' },
        })
      ).toMatchObject({
        outcome: 'fetch',
        body: {
          searchString: 'gr',
          searchTechnique: 'prefix',
          sort: { by: '_key', direction: 'asc' },
        },
      });
    });

    it('does not fetch when the search string is invalid for a numeric field', () => {
      expect(buildBody({ searchString: '45a', searchTechnique: 'exact' }, numericField)).toEqual({
        outcome: 'empty',
        response: { suggestions: [], totalCardinality: 0 },
      });
    });

    it('fetches when the search string is valid for a numeric field', () => {
      expect(
        buildBody({ searchString: '45', searchTechnique: 'exact' }, numericField)
      ).toMatchObject({ outcome: 'fetch', body: { searchString: '45', fieldName: 'weightLbs' } });
    });
  });

  describe('dashboard context', () => {
    const dashboardFilters = [{ bool: { filter: [{ match_all: {} }] } }];

    beforeEach(() => {
      (buildOptionsListDashboardFilters as jest.Mock).mockReturnValue(dashboardFilters);
    });

    it.each([true, false])('forwards ignoreValidations %s to the request', (ignoreValidations) => {
      expect(
        buildDslFetchBody({
          dataSource: dataViewSource,
          field: dataViewField,
          fetchContext: { isReload: false } as FetchContext,
          useGlobalFilters: true,
          searchString: '',
          sort: { by: '_count', direction: 'desc' },
          searchTechnique: 'wildcard',
          requestSize: 10,
          runPastTimeout: false,
          selectedOptions: ['meow'],
          ignoreValidations,
        })
      ).toMatchObject({ outcome: 'fetch', body: { ignoreValidations } });
    });

    it('builds the request filters from the data source, fetch context and useGlobalFilters', () => {
      const fetchContext = {
        isReload: false,
        query: { language: 'kuery', query: 'animal.keyword : "dog"' },
        timeRange: { from: 'now-15m', to: 'now' },
        filters: [],
      } as Partial<FetchContext> as FetchContext;

      const result = buildDslFetchBody({
        dataSource: dataViewSource,
        field: dataViewField,
        fetchContext,
        useGlobalFilters: false,
        searchString: '',
        sort: { by: '_count', direction: 'desc' },
        searchTechnique: 'wildcard',
        requestSize: 10,
        runPastTimeout: false,
        selectedOptions: [],
        ignoreValidations: false,
      });

      expect(buildOptionsListDashboardFilters).toHaveBeenCalledWith(
        dataViewSource,
        fetchContext,
        false
      );
      expect(result).toMatchObject({ outcome: 'fetch', body: { filters: dashboardFilters } });
    });
  });
});
