/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Indicator } from '@kbn/slo-schema';
import { getBadEventsEsql } from './get_bad_events_esql';

const from = new Date('2026-12-07T13:17:00.000Z');
const to = new Date('2026-12-07T14:17:00.000Z');

const kqlIndicator: Indicator = {
  type: 'sli.kql.custom',
  params: {
    index: 'logs-admin-console-*',
    good: 'http.response.status_code < 500',
    total: 'http.response.status_code : *',
    filter: 'service.environment : "production"',
    timestampField: '@timestamp',
  },
};

const TIME_RANGE =
  '| WHERE `@timestamp` >= TO_DATETIME("2026-12-07T13:17:00.000Z") AND `@timestamp` <= TO_DATETIME("2026-12-07T14:17:00.000Z")';

describe('getBadEventsEsql', () => {
  it('selects the events matching total but not good, within the filter and time range', () => {
    const queries = getBadEventsEsql({ indicator: kqlIndicator, from, to });

    expect(queries?.sample).toBe(
      [
        'FROM logs-admin-console-*',
        TIME_RANGE,
        '| WHERE KQL("""service.environment : "production\"""") AND KQL("""http.response.status_code : *""") AND NOT (KQL("""http.response.status_code < 500"""))',
        '| SORT `@timestamp` DESC',
        '| LIMIT 50',
      ].join('\n')
    );
    expect(queries?.overTime).toBe(
      [
        'FROM logs-admin-console-*',
        TIME_RANGE,
        '| WHERE KQL("""service.environment : "production\"""") AND KQL("""http.response.status_code : *""") AND NOT (KQL("""http.response.status_code < 500"""))',
        '| STATS bad_events = COUNT(*) BY bucket = BUCKET(`@timestamp`, 5 minutes)',
        '| SORT bucket',
      ].join('\n')
    );
    expect(queries?.byGroup).toBeUndefined();
  });

  it('adds the filters of a KQL-with-filters query', () => {
    const queries = getBadEventsEsql({
      indicator: {
        type: 'sli.kql.custom',
        params: {
          index: 'logs-*',
          good: {
            kqlQuery: '',
            filters: [
              {
                meta: { key: 'http.response.status_code', negate: true, type: 'phrase' },
                query: { match_phrase: { 'http.response.status_code': 500 } },
              },
            ],
          },
          total: '',
          timestampField: '@timestamp',
        },
      },
      from,
      to,
    });

    expect(queries?.sample.split('\n')[2]).toBe(
      '| WHERE (NOT (NOT (`http.response.status_code` : 500)) OR (NOT (`http.response.status_code` : 500)) IS NULL)'
    );
  });

  it('keeps the events that lack the field of a good range filter', () => {
    const queries = getBadEventsEsql({
      indicator: {
        type: 'sli.kql.custom',
        params: {
          index: 'logs-*',
          good: {
            kqlQuery: 'http.response.status_code < 500',
            filters: [
              {
                meta: { type: 'range', key: 'latency' },
                query: { range: { latency: { lt: 500 } } },
              },
            ],
          },
          total: 'http.response.status_code : *',
          timestampField: '@timestamp',
        },
      },
      from,
      to,
    });

    // `latency < 500` is null for an event without latency, and so is its negation.
    expect(queries?.sample.split('\n')[2]).toBe(
      '| WHERE KQL(\"\"\"http.response.status_code : *\"\"\") AND (NOT (KQL(\"\"\"http.response.status_code < 500\"\"\") AND `latency` < 500) OR (`latency` < 500) IS NULL)'
    );
  });

  it('returns undefined when a filter cannot be translated to ES|QL', () => {
    expect(
      getBadEventsEsql({
        indicator: {
          ...kqlIndicator,
          params: {
            ...kqlIndicator.params,
            good: {
              kqlQuery: '',
              filters: [
                {
                  meta: { type: 'custom' },
                  query: { bool: { must_not: { term: { 'http.response.status_code': 500 } } } },
                },
              ],
            },
          },
        },
        from,
        to,
      })
    ).toBeUndefined();
  });

  it('narrows to the instance and groups by the SLO group-by fields', () => {
    const queries = getBadEventsEsql({
      indicator: kqlIndicator,
      from,
      to,
      groupings: { 'host.name': 'admin-console.prod.001', 'http.response.status_code': 500 },
      groupBy: ['host.name', 'url.path'],
    });

    expect(queries?.sample.split('\n')[2]).toBe(
      '| WHERE KQL("""service.environment : "production\"""") AND KQL("""http.response.status_code : *""") AND NOT (KQL("""http.response.status_code < 500""")) AND `host.name` : "admin-console.prod.001" AND `http.response.status_code` : 500'
    );
    expect(queries?.byGroup?.split('\n').slice(3)).toEqual([
      '| STATS bad_events = COUNT(*) BY `host.name`, `url.path`',
      '| SORT bad_events DESC',
      '| LIMIT 25',
    ]);
  });

  it('keeps each clause on one line when a KQL query spans several lines', () => {
    const queries = getBadEventsEsql({
      indicator: {
        ...kqlIndicator,
        params: { ...kqlIndicator.params, filter: 'service.name : a\n\nor service.name : b' },
      },
      from,
      to,
    });

    expect(queries?.sample.split('\n')).toHaveLength(5);
    expect(queries?.sample).toContain('KQL("""service.name : a or service.name : b""")');
  });

  it('returns undefined for indicators that have no row-level bad events', () => {
    expect(
      getBadEventsEsql({
        indicator: {
          type: 'sli.apm.transactionErrorRate',
          params: {
            environment: 'production',
            service: 'checkout',
            transactionType: 'request',
            transactionName: '*',
            index: 'metrics-apm*',
          },
        },
        from,
        to,
      })
    ).toBeUndefined();
  });
});
