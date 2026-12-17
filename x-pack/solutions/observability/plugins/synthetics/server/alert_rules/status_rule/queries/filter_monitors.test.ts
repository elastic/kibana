/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getFilters, getPingLookbackMs, queryFilterMonitors } from './filter_monitors';

const hour = 60 * 60 * 1000;

const soClientWithLongest = (longest: number | null, legacyLongest: number | null = null) =>
  ({
    find: jest.fn().mockResolvedValue({
      aggregations: { longest: { value: longest }, legacyLongest: { value: legacyLongest } },
    }),
  }) as any;

describe('getPingLookbackMs', () => {
  it('looks back 24 hours when every monitor runs at least once a day', async () => {
    expect(await getPingLookbackMs(soClientWithLongest(4 * 60 * 60))).toBe(24 * hour);
    expect(await getPingLookbackMs(soClientWithLongest(null))).toBe(24 * hour);
  });

  it('reaches back past the longest gap of a cron monitor', async () => {
    // A weekday 09:00 monitor goes 3 days from Friday to Monday.
    expect(await getPingLookbackMs(soClientWithLongest(4320 * 60))).toBe(72 * hour + hour);
    expect(await getPingLookbackMs(soClientWithLongest(null, 10080 * 60))).toBe(168 * hour + hour);
  });
});

describe('queryFilterMonitors', () => {
  const search = jest.fn().mockResolvedValue({
    body: { aggregations: { ids: { buckets: [{ key: 'config-1' }] } } },
  });
  const run = (longest: number | null) =>
    queryFilterMonitors({
      spaceId: 'default',
      esClient: { search } as any,
      soClient: soClientWithLongest(longest),
      ruleParams: { kqlQuery: 'url.full: "https://example.com"' } as any,
    });
  const filtersOfLastSearch = () =>
    search.mock.calls[search.mock.calls.length - 1][0].query.bool.filter;

  it('searches pings back to the oldest latest ping, and never frozen shards', async () => {
    expect(await run(4320 * 60)).toEqual(['config-1']);

    const filters = filtersOfLastSearch();
    expect(filters).toContainEqual({
      range: { '@timestamp': { gte: 'now-4380m/m', lte: 'now/m' } },
    });
    expect(filters).toContainEqual({
      bool: { must_not: [{ terms: { _tier: ['data_frozen'] } }] },
    });
  });

  it('keeps the 24 hour range when no monitor runs less than daily', async () => {
    await run(600);

    expect(filtersOfLastSearch()).toContainEqual({
      range: { '@timestamp': { gte: 'now-1440m/m', lte: 'now/m' } },
    });
  });
});

describe('getFilters', () => {
  it('returns an empty array when all parameters are empty', () => {
    const ruleParams = { monitorTypes: [], locations: [], tags: [], projects: [] };
    expect(getFilters(ruleParams)).toEqual([]);
  });

  it('creates a terms filter for monitorTypes', () => {
    const ruleParams = { monitorTypes: ['http', 'tcp'], locations: [], tags: [], projects: [] };
    expect(getFilters(ruleParams)).toEqual([{ terms: { 'monitor.type': ['http', 'tcp'] } }]);
  });

  it('creates a terms filter for locations', () => {
    const ruleParams = {
      monitorTypes: [],
      locations: ['us-east', 'us-west'],
      tags: [],
      projects: [],
    };
    expect(getFilters(ruleParams)).toEqual([
      { terms: { 'observer.name': ['us-east', 'us-west'] } },
    ]);
  });

  it('creates a bool must filter for tags', () => {
    const ruleParams = { monitorTypes: [], locations: [], tags: ['tag1', 'tag2'], projects: [] };
    expect(getFilters(ruleParams)).toEqual([
      {
        terms: { tags: ['tag1', 'tag2'] },
      },
    ]);
  });

  it('creates a terms filter for projects', () => {
    const ruleParams = { monitorTypes: [], locations: [], tags: [], projects: ['proj1', 'proj2'] };
    expect(getFilters(ruleParams)).toEqual([
      { terms: { 'monitor.project.id': ['proj1', 'proj2'] } },
    ]);
  });

  it('handles all filters together', () => {
    const ruleParams = {
      monitorTypes: ['http'],
      locations: ['us-east'],
      tags: ['tag1', 'tag2'],
      projects: ['proj1'],
    };
    expect(getFilters(ruleParams)).toEqual([
      { terms: { 'monitor.type': ['http'] } },
      { terms: { 'observer.name': ['us-east'] } },
      {
        terms: { tags: ['tag1', 'tag2'] },
      },
      { terms: { 'monitor.project.id': ['proj1'] } },
    ]);
  });

  it('ignores undefined fields', () => {
    const ruleParams = {
      monitorTypes: undefined,
      locations: undefined,
      tags: undefined,
      projects: undefined,
    };
    expect(getFilters(ruleParams)).toEqual([]);
  });

  it('ignores empty values in an otherwise valid object', () => {
    const ruleParams = { monitorTypes: [], locations: ['us-east'], tags: [], projects: [] };
    expect(getFilters(ruleParams)).toEqual([{ terms: { 'observer.name': ['us-east'] } }]);
  });
});
