/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import expect from '@kbn/expect';
import { sum } from 'lodash';
import { LatencyAggregationType } from '@kbn/apm-plugin/common/latency_aggregation_types';
import type { ApmTransactionDocumentType } from '@kbn/apm-plugin/common/document_type';
import { ApmDocumentType } from '@kbn/apm-plugin/common/document_type';
import { RollupInterval } from '@kbn/apm-plugin/common/rollup';
import { apm, timerange } from '@kbn/synthtrace-client';
import type { ApmSynthtraceEsClient } from '@kbn/synthtrace';
import type { DeploymentAgnosticFtrProviderContext } from '../../../ftr_provider_context';

export default function ApiTest({ getService }: DeploymentAgnosticFtrProviderContext) {
  const apmApiClient = getService('apmApi');
  const synthtrace = getService('synthtrace');

  const serviceName = 'synth-go';
  const start = new Date('2021-01-01T00:00:00.000Z').getTime();
  const end = new Date('2021-01-01T01:00:00.000Z').getTime() - 1;

  async function callApi(overrides?: {
    path?: {
      serviceName?: string;
    };
    query?: {
      start?: string;
      end?: string;
      transactionType?: string;
      environment?: string;
      kuery?: string;
      latencyAggregationType?: LatencyAggregationType;
      documentType?: ApmTransactionDocumentType;
      rollupInterval?: RollupInterval;
      useDurationSummary?: boolean;
      selectionStart?: string;
      selectionEnd?: string;
      selectionMinDuration?: number;
      selectionMaxDuration?: number;
      selectionFailedOnly?: boolean;
    };
  }) {
    const response = await apmApiClient.readUser({
      endpoint: 'GET /internal/apm/services/{serviceName}/transactions/groups/main_statistics',
      params: {
        path: { serviceName, ...overrides?.path },
        query: {
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          latencyAggregationType: LatencyAggregationType.avg,
          transactionType: 'request',
          environment: 'ENVIRONMENT_ALL',
          useDurationSummary: false,
          kuery: '',
          documentType: ApmDocumentType.TransactionMetric,
          rollupInterval: RollupInterval.OneMinute,
          ...overrides?.query,
        },
      },
    });
    expect(response.status).to.be(200);
    return response.body;
  }

  describe('Transaction groups main statistics', () => {
    describe('when data is not loaded', () => {
      it('handles the empty state', async () => {
        const transactionsGroupsPrimaryStatistics = await callApi();

        expect(transactionsGroupsPrimaryStatistics.transactionGroups).to.empty();
        expect(transactionsGroupsPrimaryStatistics.maxCountExceeded).to.be(false);
      });
    });

    describe('when data is loaded', () => {
      const GO_PROD_RATE = 75;
      const GO_PROD_ERROR_RATE = 25;
      const transactions = [
        {
          name: 'GET /api/product/list',
          duration: 10,
        },
        {
          name: 'GET /api/product/list2',
          duration: 100,
        },
        {
          name: 'GET /api/product/list3',
          duration: 1000,
        },
      ];
      let apmSynthtraceEsClient: ApmSynthtraceEsClient;

      before(async () => {
        apmSynthtraceEsClient = await synthtrace.createApmSynthtraceEsClient();
        const serviceGoProdInstance = apm
          .service({ name: serviceName, environment: 'production', agentName: 'go' })
          .instance('instance-a');

        await apmSynthtraceEsClient.index([
          timerange(start, end)
            .interval('1m')
            .rate(GO_PROD_RATE)
            .generator((timestamp) => {
              return transactions.map(({ name, duration }) => {
                return serviceGoProdInstance
                  .transaction({ transactionName: name })
                  .timestamp(timestamp)
                  .duration(duration)
                  .success();
              });
            }),
          timerange(start, end)
            .interval('1m')
            .rate(GO_PROD_ERROR_RATE)
            .generator((timestamp) => {
              return transactions.map(({ name, duration }) => {
                return serviceGoProdInstance
                  .transaction({ transactionName: name })
                  .timestamp(timestamp)
                  .duration(duration)
                  .failure();
              });
            }),
        ]);
      });
      after(() => apmSynthtraceEsClient.clean());

      it('returns the correct data', async () => {
        const transactionsGroupsPrimaryStatistics = await callApi();
        const transactionsGroupsPrimaryStatisticsWithDurationSummaryTrue = await callApi({
          query: {
            useDurationSummary: true,
          },
        });

        [
          transactionsGroupsPrimaryStatistics,
          transactionsGroupsPrimaryStatisticsWithDurationSummaryTrue,
        ].forEach((statistics) => {
          expect(statistics.transactionGroups.length).to.be(3);
          expect(statistics.maxCountExceeded).to.be(false);
          expect(statistics.transactionGroups.map(({ name }) => name)).to.eql(
            transactions.map(({ name }) => name)
          );

          const impacts = statistics.transactionGroups.map((group: any) => group.impact);

          expect(Math.round(sum(impacts))).to.eql(100);

          const firstItem = statistics.transactionGroups[0];

          expect(firstItem).to.eql({
            name: 'GET /api/product/list',
            latency: 10000,
            throughput: 100.00002777778549,
            errorRate: 0.25,
            impact: 0.9009009009009009,
            transactionType: 'request',
            alertsCount: 0,
          });
        });
      });

      it('returns the correct data for latency aggregation 99th percentile', async () => {
        const transactionsGroupsPrimaryStatistics = await callApi({
          query: {
            latencyAggregationType: LatencyAggregationType.p99,
          },
        });

        const firstItem = transactionsGroupsPrimaryStatistics.transactionGroups[0];
        expect(firstItem.latency).to.be(10000);
      });

      describe('narrowed to a selection of the latency map', () => {
        const MS_TO_US = 1000;

        it('keeps the groups whose transactions are inside the duration range, exactly', async () => {
          const statistics = await callApi({
            query: { selectionMinDuration: 50 * MS_TO_US, selectionMaxDuration: 500 * MS_TO_US },
          });

          expect(statistics.isLatencyEstimated).to.be(undefined);
          expect(statistics.transactionGroups).to.eql([
            {
              name: 'GET /api/product/list2',
              latency: 100000,
              throughput: 100.00002777778549,
              errorRate: 0.25,
              impact: 100,
              transactionType: 'request',
              alertsCount: 0,
            },
          ]);
        });

        it('keeps the failed transactions alone', async () => {
          const statistics = await callApi({ query: { selectionFailedOnly: true } });

          expect(statistics.transactionGroups.length).to.be(3);
          statistics.transactionGroups.forEach((group) => {
            expect(group.errorRate).to.be(1);
            expect(Math.round(group.throughput ?? 0)).to.be(GO_PROD_ERROR_RATE);
          });
        });

        it('counts the throughput over the window of the selection', async () => {
          const statistics = await callApi({
            query: {
              selectionStart: new Date(start).toISOString(),
              selectionEnd: new Date(start + 30 * 60_000).toISOString(),
            },
          });

          expect(statistics.transactionGroups.length).to.be(3);
          statistics.transactionGroups.forEach((group) => {
            expect(Math.round(group.throughput ?? 0)).to.be(GO_PROD_RATE + GO_PROD_ERROR_RATE);
          });
        });

        it('has no group when nothing is inside the duration range', async () => {
          const statistics = await callApi({
            query: { selectionMinDuration: 60_000 * MS_TO_US },
          });

          expect(statistics.transactionGroups).to.eql([]);
        });
      });
    });

    describe('with a group whose transactions are partly inside a selection', () => {
      const MS_TO_US = 1000;
      const mixedServiceName = 'synth-mixed';
      let apmSynthtraceEsClient: ApmSynthtraceEsClient;

      before(async () => {
        apmSynthtraceEsClient = await synthtrace.createApmSynthtraceEsClient();
        const instance = apm
          .service({ name: mixedServiceName, environment: 'production', agentName: 'go' })
          .instance('instance-mixed');

        // Two transactions a minute: one fast and one slow, the slow one failed.
        await apmSynthtraceEsClient.index([
          timerange(start, end)
            .interval('1m')
            .rate(2)
            .generator((timestamp, index) => {
              const transaction = instance
                .transaction({ transactionName: 'GET /mixed' })
                .timestamp(timestamp)
                .duration(index % 2 === 0 ? 20 : 2000);
              return index % 2 === 0 ? transaction.success() : transaction.failure();
            }),
        ]);
      });
      after(() => apmSynthtraceEsClient.clean());

      const selection = {
        selectionMinDuration: 1000 * MS_TO_US,
        selectionMaxDuration: 10_000 * MS_TO_US,
      };

      it('estimates the latency and counts the transactions inside from the metrics', async () => {
        const statistics = await callApi({
          path: { serviceName: mixedServiceName },
          query: selection,
        });

        expect(statistics.isLatencyEstimated).to.be(true);
        expect(statistics.transactionGroups.length).to.be(1);
        const [group] = statistics.transactionGroups;
        // The slow half of the group: within a step of the log scale the histogram is read in.
        expect(group.latency).to.be.within(1800 * MS_TO_US, 2200 * MS_TO_US);
        expect(Math.round(group.throughput ?? 0)).to.be(1);
        expect(group.errorRate).to.be(1);
        expect(group.impact).to.be(100);
      });

      it('estimates a percentile the same way', async () => {
        const statistics = await callApi({
          path: { serviceName: mixedServiceName },
          query: { ...selection, latencyAggregationType: LatencyAggregationType.p95 },
        });

        expect(statistics.isLatencyEstimated).to.be(true);
        expect(statistics.transactionGroups[0].latency).to.be.within(
          1800 * MS_TO_US,
          2200 * MS_TO_US
        );
      });

      it('reads the transaction events exactly', async () => {
        const statistics = await callApi({
          path: { serviceName: mixedServiceName },
          query: {
            ...selection,
            documentType: ApmDocumentType.TransactionEvent,
            rollupInterval: RollupInterval.None,
          },
        });

        expect(statistics.isLatencyEstimated).to.be(undefined);
        const [group] = statistics.transactionGroups;
        expect(group.latency).to.be(2000 * MS_TO_US);
        expect(Math.round(group.throughput ?? 0)).to.be(1);
        expect(group.errorRate).to.be(1);
      });
    });
  });
}
