/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import { createTestServers, type TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { loggerMock } from '@kbn/logging-mocks';
import { COMPARATORS } from '@kbn/alerting-comparators';
import type {
  CustomMetricExpressionParams,
  SearchConfigurationType,
} from '../../../../../../common/custom_threshold_rule/types';
import { Aggregators } from '../../../../../../common/custom_threshold_rule/types';
import { evaluateRule } from '../evaluate_rule';

const METRIC_FIELD = 'system.filesystem.used.pct';
const TIME_FIELD = '@timestamp';

// A 5 minute window and a 1 minute schedule: the current window is 00:01:30-00:06:30 and the previous one 00:00:30-00:05:30
const RUN_END = Date.parse('2026-01-01T00:06:30.000Z');
const LAST_PERIOD_END = Date.parse('2026-01-01T00:05:30.000Z');
const IN_CURRENT_WINDOW = ['00:03:00', '00:04:00', '00:05:00', '00:06:00'];
const IN_PREVIOUS_WINDOW_ONLY = '00:01:00';

const searchConfiguration: SearchConfigurationType = {
  index: { index: { id: 'test-data-view', title: 'test-index', timeFieldName: TIME_FIELD } },
  query: { query: '', language: 'kuery' },
};

const esQueryConfig = {
  allowLeadingWildcards: true,
  queryStringOptions: {},
  ignoreFilterIfFieldNotInIndex: false,
};

const lastValueCriterion: CustomMetricExpressionParams = {
  metrics: [{ name: 'A', aggType: Aggregators.LAST_VALUE, field: METRIC_FIELD }],
  timeSize: 5,
  timeUnit: 'm',
  threshold: [0.5],
  comparator: COMPARATORS.GREATER_THAN,
};

const timestamp = (time: string) => `2026-01-01T${time}.000Z`;

const withValue = (host: string, times: string[]) =>
  times.map((time) => ({
    [TIME_FIELD]: timestamp(time),
    host: { name: host },
    system: { filesystem: { used: { pct: 0.56 } } },
  }));

const withoutValue = (host: string, times: string[]) =>
  times.map((time) => ({ [TIME_FIELD]: timestamp(time), host: { name: host } }));

describe('Custom threshold evaluateRule against Elasticsearch', () => {
  jest.setTimeout(10 * 60 * 1000);

  let esServer: TestElasticsearchUtils;
  let esClient: ElasticsearchClient;

  const indexDocuments = async (index: string, docs: Array<Record<string, unknown>>) => {
    await esClient.indices.create({
      index,
      mappings: {
        properties: {
          [TIME_FIELD]: { type: 'date' },
          host: { properties: { name: { type: 'keyword' } } },
          system: {
            properties: {
              filesystem: { properties: { used: { properties: { pct: { type: 'double' } } } } },
            },
          },
        },
      },
    });
    await esClient.bulk({
      refresh: 'wait_for',
      operations: docs.flatMap((doc) => [{ index: { _index: index } }, doc]),
    });
  };

  const evaluate = (
    index: string,
    {
      groupBy,
      lastPeriodEnd,
      criterion = lastValueCriterion,
    }: { groupBy?: string; lastPeriodEnd?: number; criterion?: CustomMetricExpressionParams } = {}
  ) =>
    evaluateRule(
      esClient,
      { criteria: [criterion], groupBy, searchConfiguration },
      index,
      undefined,
      TIME_FIELD,
      100,
      true,
      loggerMock.create(),
      {
        start: new Date(RUN_END - 5 * 60 * 1000).toISOString(),
        end: new Date(RUN_END).toISOString(),
      },
      esQueryConfig,
      undefined,
      lastPeriodEnd,
      [],
      60 * 1000
    );

  beforeAll(async () => {
    const { startES } = createTestServers({ adjustTimeout: jest.setTimeout });
    esServer = await startES();
    esClient = esServer.es.getClient();
  });

  afterAll(async () => {
    if (esServer) {
      await esServer.stop();
    }
  });

  describe('when a group has documents in the current window but none with the metric field', () => {
    const index = 'last-value-group-without-field';

    beforeAll(() =>
      indexDocuments(index, [
        ...withValue('host-a', IN_CURRENT_WINDOW),
        ...withValue('host-b', IN_CURRENT_WINDOW),
        ...withoutValue('host-e', IN_CURRENT_WINDOW),
      ])
    );

    it('keeps the values of the other groups', async () => {
      const [{ evaluations }] = await evaluate(index, {
        groupBy: 'host.name',
        lastPeriodEnd: LAST_PERIOD_END,
      });

      expect(evaluations['host-a']).toMatchObject({ currentValue: 0.56, shouldFire: true });
      expect(evaluations['host-b']).toMatchObject({ currentValue: 0.56, shouldFire: true });
      expect(evaluations).not.toHaveProperty('*');
    });

    it('treats the group without the field the same way as an average does', async () => {
      const [[lastValue], [average]] = await Promise.all([
        evaluate(index, { groupBy: 'host.name', lastPeriodEnd: LAST_PERIOD_END }),
        evaluate(index, {
          groupBy: 'host.name',
          lastPeriodEnd: LAST_PERIOD_END,
          criterion: {
            ...lastValueCriterion,
            metrics: [{ name: 'A', aggType: Aggregators.AVERAGE, field: METRIC_FIELD }],
          },
        }),
      ]);

      expect(Object.keys(lastValue.evaluations).sort()).toEqual(
        Object.keys(average.evaluations).sort()
      );
      expect(lastValue.evaluations['host-e']?.isNoData).toEqual(
        average.evaluations['host-e']?.isNoData
      );
    });
  });

  describe('when a group has documents in the previous window but none in the current window', () => {
    const index = 'last-value-group-previous-window-only';

    beforeAll(() =>
      indexDocuments(index, [
        ...withValue('host-a', IN_CURRENT_WINDOW),
        ...withValue('host-b', IN_CURRENT_WINDOW),
        ...withValue('host-c', [IN_PREVIOUS_WINDOW_ONLY]),
      ])
    );

    it('keeps the values of the other groups and reports that group as missing', async () => {
      const [{ evaluations }] = await evaluate(index, {
        groupBy: 'host.name',
        lastPeriodEnd: LAST_PERIOD_END,
      });

      expect(evaluations['host-a']).toMatchObject({ currentValue: 0.56, shouldFire: true });
      expect(evaluations['host-b']).toMatchObject({ currentValue: 0.56, shouldFire: true });
      expect(evaluations['host-c']).toMatchObject({ currentValue: null, isNoData: true });
      expect(evaluations).not.toHaveProperty('*');
    });
  });

  describe('when an ungrouped rule has documents in the current window but none with the metric field', () => {
    const index = 'last-value-ungrouped-without-field';

    beforeAll(() => indexDocuments(index, withoutValue('host-e', IN_CURRENT_WINDOW)));

    it('reports no data for the whole rule', async () => {
      const [{ evaluations }] = await evaluate(index);

      expect(evaluations['*']).toMatchObject({ currentValue: null, isNoData: true });
    });
  });
});
