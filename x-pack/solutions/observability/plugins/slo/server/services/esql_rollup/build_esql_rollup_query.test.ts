/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ALL_VALUE } from '@kbn/slo-schema';
import { Duration, DurationUnit } from '../../domain/models';
import {
  createESQLCustomIndicator,
  createSLO,
  createSLOWithTimeslicesBudgetingMethod,
} from '../fixtures/slo';
import {
  ESQL_ROLLUP_ROW_LIMIT,
  buildEsqlRollupQuery,
  getEsqlRollupBucketSizeInSeconds,
  isTimeSeriesQuery,
} from './build_esql_rollup_query';
import type { EsqlSLODefinition } from './is_esql_slo';
import { isEsqlSLO } from './is_esql_slo';

const toEsqlSLO = (slo: ReturnType<typeof createSLO>): EsqlSLODefinition => {
  if (!isEsqlSLO(slo)) {
    throw new Error('expected an ES|QL SLO');
  }
  return slo;
};

describe('buildEsqlRollupQuery', () => {
  it('builds a FROM query with groupBy for occurrences', () => {
    const slo = toEsqlSLO(
      createSLO({
        groupBy: ['host.name'],
        indicator: createESQLCustomIndicator({
          query: 'FROM kbn-data-forge-fake_stack.admin-console-*',
          good: 'COUNT(*) WHERE http.response.status_code < 500',
          total: 'COUNT(*)',
          timestampField: '@timestamp',
        }),
      })
    );

    expect(buildEsqlRollupQuery(slo)).toBe(
      'FROM kbn-data-forge-fake_stack.admin-console-* | STATS `slo.numerator` = COUNT(*) WHERE http.response.status_code < 500, `slo.denominator` = COUNT(*) BY `@timestamp` = BUCKET(`@timestamp`, 60 seconds), `slo.groupings.host.name` = `host.name` | WHERE `slo.groupings.host.name` IS NOT NULL | LIMIT 10000'
    );
  });

  it('builds a TS query with TBUCKET and the timeslice window', () => {
    const slo = toEsqlSLO(
      createSLOWithTimeslicesBudgetingMethod({
        groupBy: 'host',
        objective: {
          target: 0.99,
          timesliceTarget: 0.95,
          timesliceWindow: new Duration(5, DurationUnit.Minute),
        },
        indicator: createESQLCustomIndicator({
          query: 'TS slo-esql-test-counters-15s',
          good: 'SUM(INCREASE(requests_total)) - SUM(INCREASE(errors_total))',
          total: 'SUM(INCREASE(requests_total))',
          timestampField: '@timestamp',
        }),
      })
    );

    expect(buildEsqlRollupQuery(slo)).toBe(
      'TS slo-esql-test-counters-15s | STATS `slo.numerator` = SUM(INCREASE(requests_total)) - SUM(INCREASE(errors_total)), `slo.denominator` = SUM(INCREASE(requests_total)) BY `@timestamp` = TBUCKET(300 seconds), `slo.groupings.host` = `host` | WHERE `slo.groupings.host` IS NOT NULL | LIMIT 10000'
    );
  });

  it('ignores the ALL_VALUE and empty group fields, and accepts a custom limit', () => {
    const slo = toEsqlSLO(
      createSLO({
        groupBy: [ALL_VALUE, ''],
        indicator: createESQLCustomIndicator({
          query: '  FROM logs-* | WHERE service.name == "api"  ',
          good: 'COUNT(*) WHERE latency < 300',
          total: 'COUNT(*)',
          timestampField: 'event.ingested',
        }),
      })
    );

    expect(buildEsqlRollupQuery(slo, { limit: 0 })).toBe(
      'FROM logs-* | WHERE service.name == "api" | STATS `slo.numerator` = COUNT(*) WHERE latency < 300, `slo.denominator` = COUNT(*) BY `@timestamp` = BUCKET(`event.ingested`, 60 seconds) | LIMIT 0'
    );
  });

  it('quotes field names that are not valid unquoted identifiers', () => {
    const slo = toEsqlSLO(
      createSLO({
        groupBy: 'labels.app-name',
        indicator: createESQLCustomIndicator({
          query: 'FROM logs-*',
          good: 'COUNT(*) WHERE latency < 300',
          total: 'COUNT(*)',
          timestampField: 'event-time',
        }),
      })
    );

    expect(buildEsqlRollupQuery(slo)).toBe(
      'FROM logs-* | STATS `slo.numerator` = COUNT(*) WHERE latency < 300, `slo.denominator` = COUNT(*) BY `@timestamp` = BUCKET(`event-time`, 60 seconds), `slo.groupings.labels.app-name` = `labels.app-name` | WHERE `slo.groupings.labels.app-name` IS NOT NULL | LIMIT 10000'
    );
  });

  it('detects a TS source command behind a leading comment', () => {
    expect(isTimeSeriesQuery('/* counters */ TS metrics-*')).toBe(true);
    expect(isTimeSeriesQuery('FROM tsdb-logs | WHERE ts > 1')).toBe(false);
  });

  it('exposes the row limit and the bucket size', () => {
    expect(ESQL_ROLLUP_ROW_LIMIT).toBe(10000);
    expect(getEsqlRollupBucketSizeInSeconds(createSLO())).toBe(60);
    expect(getEsqlRollupBucketSizeInSeconds(createSLOWithTimeslicesBudgetingMethod())).toBe(120);
  });
});
