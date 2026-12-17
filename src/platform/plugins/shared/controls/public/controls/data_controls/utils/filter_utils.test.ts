/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { setStubKibanaServices } from '../../../services/mocks';
import { dataService } from '../../../services/kibana_services';
import type { FilterableSource } from '@kbn/data-source';
import type { FetchContext } from '@kbn/presentation-publishing';
import { buildESQLPreFilter, buildOptionsListDashboardFilters } from './filter_utils';

describe('buildESQLPreFilter', () => {
  beforeAll(() => {
    setStubKibanaServices();
  });

  const phraseFilter = (field: string, value: string) => ({
    meta: { type: 'phrase', key: field, params: { query: value } },
    query: { match_phrase: { [field]: value } },
  });

  it('returns undefined when there is no global query and no filters', () => {
    const result = buildESQLPreFilter({
      fetchContext: { query: undefined, filters: undefined },
      useGlobalFilters: true,
    });
    expect(result).toBeUndefined();
  });

  it('returns undefined when filters are gated off and there is no global query', () => {
    const result = buildESQLPreFilter({
      fetchContext: { query: undefined, filters: [phraseFilter('host', 'mainframe')] },
      useGlobalFilters: false,
    });
    expect(result).toBeUndefined();
  });

  it('drops ES|QL global queries because they cannot be translated to DSL', () => {
    const result = buildESQLPreFilter({
      fetchContext: { query: { esql: 'FROM logs' }, filters: undefined },
      useGlobalFilters: true,
    });
    expect(result).toBeUndefined();
  });

  it('builds a bool filter from a global KQL query', () => {
    const result = buildESQLPreFilter({
      fetchContext: {
        query: { language: 'kuery', query: 'level: "error"' },
        filters: undefined,
      },
      useGlobalFilters: true,
    });
    expect(result?.bool).toBeDefined();
    expect(JSON.stringify(result)).toContain('error');
  });

  it('includes ad-hoc filters when useGlobalFilters is true', () => {
    const result = buildESQLPreFilter({
      fetchContext: { query: undefined, filters: [phraseFilter('host', 'mainframe')] },
      useGlobalFilters: true,
    });
    expect(result?.bool).toBeDefined();
    expect(JSON.stringify(result)).toContain('mainframe');
  });

  it('omits ad-hoc filters when useGlobalFilters is false even if a global query is present', () => {
    const result = buildESQLPreFilter({
      fetchContext: {
        query: { language: 'kuery', query: 'level: "error"' },
        filters: [phraseFilter('host', 'mainframe')],
      },
      useGlobalFilters: false,
    });
    expect(JSON.stringify(result)).not.toContain('mainframe');
    expect(JSON.stringify(result)).toContain('error');
  });

  it('includes the dashboard time range as a DSL pre-filter when the query does not use time params', () => {
    jest.spyOn(dataService.query.timefilter.timefilter, 'createFilter').mockReturnValue({
      meta: { type: 'range', key: '@timestamp' },
      query: { range: { '@timestamp': { gte: 'now-15m', lte: 'now' } } },
    } as any);

    const dataView = {
      timeFieldName: '@timestamp',
      fields: [{ name: '@timestamp', type: 'date' }],
    } as any;

    const result = buildESQLPreFilter({
      fetchContext: { query: undefined, filters: undefined },
      useGlobalFilters: true,
      dataSource: dataView,
      timeRange: { from: 'now-15m', to: 'now' },
      esqlQuery: 'FROM logs | KEEP host',
    });

    expect(result?.bool).toBeDefined();
    expect(JSON.stringify(result)).toContain('@timestamp');
  });

  it('does not add a DSL time pre-filter when the query already uses ?_tstart/?_tend', () => {
    const dataView = {
      timeFieldName: '@timestamp',
      fields: [{ name: '@timestamp', type: 'date' }],
    } as any;

    const result = buildESQLPreFilter({
      fetchContext: { query: undefined, filters: undefined },
      useGlobalFilters: true,
      dataSource: dataView,
      timeRange: { from: 'now-15m', to: 'now' },
      esqlQuery: 'FROM logs | WHERE @timestamp >= ?_tstart AND @timestamp <= ?_tend | KEEP host',
    });

    expect(result).toBeUndefined();
  });
});

describe('buildOptionsListDashboardFilters', () => {
  const dataSource = {
    id: 'data-view-id',
    title: 'animals',
    fields: [],
    getFieldByName: () => undefined,
    isTimeBased: () => true,
  } as unknown as FilterableSource;

  const timeFilter = {
    meta: { type: 'range', key: '@timestamp' },
    query: { range: { '@timestamp': { gte: 'now-15m', lte: 'now' } } },
  };

  const buildFilter = (
    value: string,
    meta: { disabled?: boolean; negate?: boolean } = {}
  ): FetchContext['filters'] extends (infer F)[] | undefined ? F : never =>
    ({
      meta: { type: 'phrase', key: 'sound.keyword', params: { query: value }, ...meta },
      query: { match_phrase: { 'sound.keyword': value } },
    }) as never;

  const build = (fetchContext: Partial<FetchContext>, useGlobalFilters = true) =>
    JSON.stringify(
      buildOptionsListDashboardFilters(
        dataSource,
        { isReload: false, ...fetchContext } as FetchContext,
        useGlobalFilters
      )
    );

  let createFilterSpy: jest.SpyInstance;

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    createFilterSpy = jest
      .spyOn(dataService.query.timefilter.timefilter, 'createFilter')
      .mockReturnValue(timeFilter as never);
  });

  afterEach(() => {
    createFilterSpy.mockRestore();
  });

  it('includes the dashboard query', () => {
    expect(build({ query: { language: 'kuery', query: 'animal.keyword : "dog"' } })).toContain(
      'dog'
    );
  });

  it('includes the dashboard time range as a time filter', () => {
    const timeRange = { from: 'now-15m', to: 'now' };
    expect(build({ timeRange })).toContain('@timestamp');
    expect(createFilterSpy).toHaveBeenCalledWith(dataSource, timeRange);
  });

  it('uses the timeslice instead of the time range when global filters are used', () => {
    const timeRange = { from: 'now-15m', to: 'now' };
    build({ timeRange, timeslice: [0, 1000] });
    expect(createFilterSpy).toHaveBeenCalledWith(dataSource, {
      from: new Date(0).toISOString(),
      to: new Date(1000).toISOString(),
    });
  });

  it('includes enabled dashboard filters', () => {
    const result = build({ filters: [buildFilter('bark')] });
    expect(result).toContain('bark');
    expect(result).toContain('must');
  });

  it('does not include disabled dashboard filters', () => {
    expect(build({ filters: [buildFilter('bark', { disabled: true })] })).not.toContain('bark');
  });

  it('keeps negated dashboard filters as a negation', () => {
    const result = JSON.parse(build({ filters: [buildFilter('bark', { negate: true })] }));
    const { must_not: mustNot } = result[0].bool;
    expect(JSON.stringify(mustNot)).toContain('bark');
  });

  it('omits dashboard filters, but keeps the query, when global filters are not used', () => {
    const result = build(
      {
        query: { language: 'kuery', query: 'animal.keyword : "dog"' },
        filters: [buildFilter('bark')],
      },
      false
    );
    expect(result).not.toContain('bark');
    expect(result).toContain('dog');
  });
});
