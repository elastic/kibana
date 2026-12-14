/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataViewsService } from '@kbn/data-views-plugin/public';
import type { Filter } from '@kbn/es-query';
import { getDiscoverLocationParams } from './open_in_discover_helpers';
import { getLensApiMock } from '../react_embeddable/mocks';

const dataViews = (isTimeBased: boolean) =>
  ({
    get: () => ({ isTimeBased: () => isTimeBased, toSpec: () => ({ id: 'index-pattern-id' }) }),
  }) as unknown as DataViewsService;

const getArgs = (query?: { esql: string }, filters: Filter[] = []) => ({
  dataViewSpec: { id: 'index-pattern-id' },
  timeRange: { from: 'now-15m', to: 'now' },
  filters,
  query,
  columns: [],
});

describe('getDiscoverLocationParams', () => {
  it('returns the underlying data args', async () => {
    const args = getArgs();
    const embeddable = getLensApiMock({
      getViewUnderlyingDataArgs: jest.fn(() => args),
      isTextBasedLanguage: jest.fn(() => false),
    });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(true) })).toEqual({
      ...args,
      esqlControls: undefined,
      esqlApproximation: false,
    });
  });

  it('appends the filters of an ES|QL chart as a WHERE clause', async () => {
    const args = getArgs({ esql: 'FROM logs' }, [
      {
        meta: { type: 'phrase', key: 'host.name', params: { query: 'web-1' } },
        query: { match_phrase: { 'host.name': 'web-1' } },
      },
    ]);
    const embeddable = getLensApiMock({ getViewUnderlyingDataArgs: jest.fn(() => args) });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(true) })).toEqual(
      expect.objectContaining({
        filters: [],
        query: { esql: 'FROM logs\n| WHERE `host.name` : "web-1"' },
      })
    );
  });

  it('applies the filters on the columns that the query creates at the end of the query', async () => {
    const args = getArgs(
      { esql: 'FROM logs | EVAL size = 1 | STATS c = COUNT(*) BY size | SORT c DESC | LIMIT 10' },
      [
        {
          meta: { type: 'phrase', key: 'host.name', params: { query: 'web-1' } },
          query: { match_phrase: { 'host.name': 'web-1' } },
        },
        {
          meta: { kind: 'esql', type: 'phrase', key: 'size', params: { query: 1 } },
          query: { match_phrase: { size: 1 } },
        },
      ]
    );
    const embeddable = getLensApiMock({ getViewUnderlyingDataArgs: jest.fn(() => args) });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(true) })).toEqual(
      expect.objectContaining({
        filters: [],
        // the regular filter goes after the source command, and the one on the column before the SORT and LIMIT
        query: {
          esql: 'FROM logs\n| WHERE `host.name` : "web-1" | EVAL size = 1 | STATS c = COUNT(*) BY size\n| WHERE `size` == 1 | SORT c DESC | LIMIT 10',
        },
      })
    );
  });

  it('turns the dashboard KQL of an ES|QL chart into a KQL(...) clause', async () => {
    const embeddable = getLensApiMock({
      getViewUnderlyingDataArgs: jest.fn(() => getArgs({ esql: 'FROM logs' })),
      parentApi: {
        query$: { getValue: () => ({ language: 'kuery', query: 'host.name : "web-1"' }) },
        filters$: { getValue: () => [] },
        timeRange$: { getValue: () => undefined },
      },
    });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(true) })).toEqual(
      expect.objectContaining({
        query: { esql: 'FROM logs\n| WHERE KQL("""host.name : "web-1"""")' },
      })
    );
  });

  it('drops the filters of an ES|QL chart that ES|QL cannot express', async () => {
    const embeddable = getLensApiMock({
      getViewUnderlyingDataArgs: jest.fn(() =>
        getArgs({ esql: 'FROM logs' }, [
          { meta: { type: 'custom', key: 'host.name' }, query: { custom: {} } },
        ])
      ),
    });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(true) })).toEqual(
      expect.objectContaining({ filters: [], query: { esql: 'FROM logs' } })
    );
  });

  it('passes the dashboard fast mode', async () => {
    const embeddable = getLensApiMock({
      getViewUnderlyingDataArgs: jest.fn(() => getArgs({ esql: 'FROM logs' })),
      parentApi: { isApproximate$: { value: true } },
    });

    expect(await getDiscoverLocationParams({ embeddable, dataViews: dataViews(false) })).toEqual(
      expect.objectContaining({ esqlApproximation: true })
    );
  });
});
