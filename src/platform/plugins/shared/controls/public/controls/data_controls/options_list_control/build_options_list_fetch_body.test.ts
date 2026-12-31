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
import { buildDslFetchBody, buildEsqlFetchBody } from './build_options_list_fetch_body';
import { buildESQLPreFilter, buildOptionsListDashboardFilters } from '../utils';

jest.mock('../utils', () => ({
  ...jest.requireActual('../utils'),
  buildOptionsListDashboardFilters: jest.fn(),
  buildESQLPreFilter: jest.fn(),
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

describe('buildEsqlFetchBody', () => {
  const esqlQuery = 'FROM logs | KEEP host';
  const preFilter = { bool: { filter: [{ match_all: {} }] } };
  const fetchContext = {
    isReload: false,
    timeRange: { from: 'now-15m', to: 'now' },
    projectRouting: '_alias:*',
    esqlVariables: [{ key: 'region', value: 'emea', type: 'values' }],
  } as Partial<FetchContext> as FetchContext;

  const buildBody = (overrides: Partial<Parameters<typeof buildEsqlFetchBody>[0]> = {}) =>
    buildEsqlFetchBody({
      esqlQuery,
      fetchContext,
      useGlobalFilters: true,
      searchString: '',
      sort: { by: '_key', direction: 'asc' },
      searchTechnique: 'wildcard',
      selectedOptions: [],
      ignoreValidations: false,
      ...overrides,
    });

  beforeEach(() => {
    (buildESQLPreFilter as jest.Mock).mockReturnValue(preFilter);
  });

  it.each([undefined, ''])('does not fetch without a query: %j', (query) => {
    expect(buildBody({ esqlQuery: query })).toEqual({
      outcome: 'empty',
      response: { suggestions: [] },
    });
  });

  it('builds a request for the query without a loading state', () => {
    expect(
      buildBody({
        searchString: 'ma',
        searchTechnique: 'prefix',
        sort: { by: '_key', direction: 'desc' },
        selectedOptions: ['web-01'],
      })
    ).toEqual({
      outcome: 'fetch',
      showLoadingSuggestions: false,
      body: {
        kind: 'esql',
        esql: esqlQuery,
        timeRange: fetchContext.timeRange,
        filter: preFilter,
        sort: { by: '_key', direction: 'desc' },
        searchString: 'ma',
        searchTechnique: 'prefix',
        selectedOptions: ['web-01'],
        esqlVariables: fetchContext.esqlVariables,
        ignoreValidations: false,
        isReload: false,
        projectRouting: '_alias:*',
      },
    });
  });

  it.each([true, false])('forwards ignoreValidations %s to the request', (ignoreValidations) => {
    expect(buildBody({ ignoreValidations })).toMatchObject({
      outcome: 'fetch',
      body: { ignoreValidations },
    });
  });

  describe('time range', () => {
    const timeslice: [number, number] = [
      Date.parse('2026-01-01T00:00:00.000Z'),
      Date.parse('2026-01-02T00:00:00.000Z'),
    ];
    const slicedFetchContext = { ...fetchContext, timeslice } as FetchContext;

    it('uses the time range of the dashboard without a time slice', () => {
      expect(buildBody()).toMatchObject({ body: { timeRange: fetchContext.timeRange } });
    });

    it('uses the time slice when the control uses the global filters', () => {
      expect(buildBody({ fetchContext: slicedFetchContext })).toMatchObject({
        body: { timeRange: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-02T00:00:00.000Z' } },
      });
    });

    it('ignores the time slice when the control does not use the global filters', () => {
      expect(
        buildBody({ fetchContext: slicedFetchContext, useGlobalFilters: false })
      ).toMatchObject({ body: { timeRange: fetchContext.timeRange } });
    });
  });

  it('builds the pre-filter from the fetch context, data source, query and time range', () => {
    const dataSource = {
      id: 'myDataViewId',
      title: 'logs-*',
      fields: [],
      getFieldByName: () => undefined,
      isTimeBased: () => true,
    } as FilterableSource;

    buildBody({ dataSource, useGlobalFilters: false });

    expect(buildESQLPreFilter).toHaveBeenCalledWith({
      fetchContext,
      useGlobalFilters: false,
      dataSource,
      timeRange: fetchContext.timeRange,
      esqlQuery,
    });
  });
});
