/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { sharePluginMock } from '@kbn/share-plugin/public/mocks';
import { QUERY_LOGS_INDEX, QUERY_LOGS_SELF_SEARCH } from '../../common/constants';
import {
  BACKGROUND_FILTER,
  PROBLEM_FILTER,
  PROBLEM_FILTERS,
  SLOW_FILTER,
} from '../../common/query_filters';
import { getDiscoverLocator, getDiscoverParams } from './discover';

describe('Query logs in Discover', () => {
  it('requires both Discover access and a registered locator', () => {
    const { capabilities } = coreMock.createStart().application;
    const { locators } = sharePluginMock.createStartContract().url;
    const get = jest.spyOn(locators, 'get').mockReturnValue(undefined);
    expect(
      getDiscoverLocator({ ...capabilities, discover_v2: { show: false } }, locators)
    ).toBeUndefined();
    expect(get).not.toHaveBeenCalled();
    const allowed = { ...capabilities, discover_v2: { show: true } };
    expect(getDiscoverLocator(allowed, locators)).toBeUndefined();
    expect(get).toHaveBeenCalledWith('DISCOVER_APP_LOCATOR');
    const locator = sharePluginMock.createLocator();
    get.mockReturnValue(locator);
    expect(getDiscoverLocator(allowed, locators)).toBe(locator);
    get.mockRestore();
  });

  it('preserves the half-open time scope, structured filters and duration tie-breaker', () => {
    const params = getDiscoverParams({
      range: '1h',
      to: 3600000,
      clusterUuid: 'a',
      problem: 'any',
      slowOnly: true,
      queryType: 'sql',
      sortField: 'duration',
      sortDirection: 'asc',
    });
    expect(params.dataViewSpec).toEqual({
      id: params.dataViewId,
      title: QUERY_LOGS_INDEX,
      timeFieldName: '@timestamp',
    });
    expect(params.timeRange).toEqual({
      from: '1970-01-01T00:00:00.000Z',
      to: '1970-01-01T00:59:59.999Z',
    });
    const meta = { index: params.dataViewId };
    expect(params.filters).toEqual([
      { meta: { ...meta, negate: true }, query: QUERY_LOGS_SELF_SEARCH },
      { meta: { ...meta, negate: true }, query: BACKGROUND_FILTER },
      { meta, query: { term: { 'elasticsearch.cluster.uuid': 'a' } } },
      { meta, query: PROBLEM_FILTER },
      { meta, query: SLOW_FILTER },
      { meta, query: { term: { 'elasticsearch.querylog.type': 'sql' } } },
    ]);
    expect(params.sort).toEqual([
      ['elasticsearch.querylog.took_millis', 'asc'],
      ['@timestamp', 'desc'],
    ]);
  });

  it('preserves the selected source', () => {
    const owned = getDiscoverParams({
      range: '1h',
      to: 3600000,
      source: 'reports',
      sourceKind: 'apiKey',
      sourceOwner: 'Alice',
      sortField: 'timestamp',
      sortDirection: 'desc',
    });
    expect(owned.filters).toContainEqual({
      meta: { index: owned.dataViewId },
      query: {
        bool: {
          filter: [{ term: { 'apikey.name': 'reports' } }, { term: { 'user.name': 'Alice' } }],
        },
      },
    });
    const user = getDiscoverParams({
      range: '1h',
      to: 3600000,
      source: 'Alice',
      sourceKind: 'user',
      sortField: 'timestamp',
      sortDirection: 'desc',
    });
    expect(user.filters).toContainEqual({
      meta: { index: user.dataViewId },
      query: {
        bool: {
          filter: [{ term: { 'user.name': 'Alice' } }],
          must_not: [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }],
        },
      },
    });
  });

  it.each(['failed', 'timedOut', 'partial'] as const)(
    'preserves the %s filter when including background activity',
    (problem) => {
      const params = getDiscoverParams({
        range: '1h',
        to: 3600000,
        includeBackground: true,
        problem,
        sortField: 'timestamp',
        sortDirection: 'desc',
      });
      const meta = { index: params.dataViewId };
      expect(params.filters).toEqual([
        { meta: { ...meta, negate: true }, query: QUERY_LOGS_SELF_SEARCH },
        { meta, query: PROBLEM_FILTERS[problem] },
      ]);
    }
  );

  it('excludes self searches and background activity by default', () => {
    const params = getDiscoverParams({
      range: '7d',
      to: 604800000,
      sortField: 'timestamp',
      sortDirection: 'desc',
    });
    const meta = { index: params.dataViewId, negate: true };
    expect(params.filters).toEqual([
      { meta, query: QUERY_LOGS_SELF_SEARCH },
      { meta, query: BACKGROUND_FILTER },
    ]);
    expect(params.sort).toEqual([['@timestamp', 'desc']]);
  });
});
