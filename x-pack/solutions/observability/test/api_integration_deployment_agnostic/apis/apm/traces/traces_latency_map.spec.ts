/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { apm, timerange } from '@kbn/synthtrace-client';
import expect from '@kbn/expect';
import { sumBy } from 'lodash';
import type { ApmSynthtraceEsClient } from '@kbn/synthtrace';
import type { ApmApiError } from '../../../../apm_api_integration/common/apm_api_supertest';
import { expectToReject } from '../../../../apm_api_integration/common/utils/expect_to_reject';
import type { DeploymentAgnosticFtrProviderContext } from '../../../ftr_provider_context';

const MINUTE = 60_000;
const MS_TO_US = 1000;

export default function ApiTest({ getService }: DeploymentAgnosticFtrProviderContext) {
  const apmApiClient = getService('apmApi');
  const synthtrace = getService('synthtrace');
  const es = getService('es');

  const start = new Date('2022-01-01T00:00:00.000Z').getTime();
  const end = new Date('2022-01-01T00:15:00.000Z').getTime() - 1;
  const range = { start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  const minutes = (end - start) / MINUTE;

  // Rows as a map would ask for them: under 300 ms, to 1 s, to 3 s, and slower.
  const rowEdges = [50, 300, 1000, 3000].map((ms) => ms * MS_TO_US);
  const grid = { fromMs: start, binMs: MINUTE, bins: 15, rowEdges };

  interface Service {
    serviceName?: string;
    transactionType?: string;
  }

  const fetchStats = (kuery = '', service: Service = {}) =>
    apmApiClient.readUser({
      endpoint: 'GET /internal/apm/traces/latency_map/stats',
      params: { query: { ...range, kuery, environment: 'ENVIRONMENT_ALL', ...service } },
    });

  const fetchCells = (overrides: Partial<typeof grid> = {}, kuery = '', service: Service = {}) =>
    apmApiClient.readUser({
      endpoint: 'POST /internal/apm/traces/latency_map/cells',
      params: {
        body: {
          ...range,
          kuery,
          environment: 'ENVIRONMENT_ALL',
          ...grid,
          ...overrides,
          ...service,
        },
      },
    });

  const fetchTraceGroups = (
    selection: {
      selectionStart?: string;
      selectionEnd?: string;
      selectionMinDuration?: number;
      selectionMaxDuration?: number;
      selectionFailedOnly?: boolean;
    } = {},
    kuery = ''
  ) =>
    apmApiClient.readUser({
      endpoint: 'GET /internal/apm/traces',
      params: {
        query: { ...range, kuery, environment: 'ENVIRONMENT_ALL', probability: 1, ...selection },
      },
    });

  /** How many traces the trace groups of a response stand for, from their throughput. */
  const countTraces = (
    items: Array<{ transactionsPerMinute: number }>,
    windowMinutes: number = minutes
  ) => Math.round(sumBy(items, 'transactionsPerMinute') * windowMinutes);

  describe('Traces latency map', () => {
    describe('when data is not loaded', () => {
      it('has no traces to map', async () => {
        const stats = await fetchStats();
        expect(stats.status).to.be(200);
        expect(stats.body.count).to.be(0);

        const cells = await fetchCells();
        expect(cells.status).to.be(200);
        expect(cells.body.cells).to.eql([]);
      });
    });

    describe('when data is loaded', () => {
      let apmSynthtraceEsClient: ApmSynthtraceEsClient;

      // 150 fast traces, 10 slow failed ones in minutes 5 to 9, and 30 of a group that is
      // half fast and half slow: 190 in all.
      const FAST = 150;
      const SLOW_FAILED = 10;
      const MIXED = 30;
      const TOTAL = FAST + SLOW_FAILED + MIXED;
      // Of every ten fast traces, the nine a tail-based sampling policy would not keep.
      const DROPPED = 135;

      before(async () => {
        apmSynthtraceEsClient = await synthtrace.createApmSynthtraceEsClient();
        const go = apm
          .service({ name: 'synth-go', environment: 'production', agentName: 'go' })
          .instance('instance-a');
        const java = apm
          .service({ name: 'synth-java', environment: 'production', agentName: 'java' })
          .instance('instance-b');
        const node = apm
          .service({ name: 'synth-node', environment: 'production', agentName: 'nodejs' })
          .instance('instance-c');

        await apmSynthtraceEsClient.index([
          timerange(start, end)
            .interval('1m')
            .rate(10)
            .generator((timestamp, index) =>
              go
                .transaction({ transactionName: 'GET /fast' })
                .defaults({ 'labels.name': index % 10 === 0 ? 'kept' : 'dropped' })
                .timestamp(timestamp)
                .duration(100)
                .success()
            ),
          timerange(start + 5 * MINUTE, start + 10 * MINUTE - 1)
            .interval('1m')
            .rate(2)
            .generator((timestamp) =>
              go
                .transaction({ transactionName: 'GET /slow' })
                .timestamp(timestamp)
                .duration(2000)
                .failure()
            ),
          timerange(start, end)
            .interval('1m')
            .rate(2)
            .generator((timestamp, index) =>
              java
                .transaction({ transactionName: 'POST /checkout' })
                .timestamp(timestamp)
                .duration(index % 2 === 0 ? 400 : 4000)
                .success()
                .children(
                  java
                    .span({ spanName: 'GET synth-node', spanType: 'external', spanSubtype: 'http' })
                    .destination('synth-node')
                    .timestamp(timestamp)
                    .duration(200)
                    .success()
                    .children(
                      // A transaction that is never a root: only a service's map counts it.
                      node
                        .transaction({ transactionName: 'GET /inventory' })
                        .timestamp(timestamp + 10)
                        .duration(150)
                        .success()
                    )
                )
            ),
        ]);
      });

      after(() => apmSynthtraceEsClient.clean());

      const itMapsEveryTrace = () => {
        it('reports the statistics of every trace', async () => {
          const { status, body } = await fetchStats();
          expect(status).to.be(200);
          expect(body.count).to.be(TOTAL);
          // A histogram keeps a duration within a few percent of what it was.
          expect(body.min).to.be.within(95 * MS_TO_US, 105 * MS_TO_US);
          expect(body.max).to.be.within(3800 * MS_TO_US, 4200 * MS_TO_US);
          expect(body.p90).to.be.greaterThan(body.min);
          expect(body.p99).to.be.within(body.p90, body.max);
        });

        it('counts every trace in the cell of its minute and its duration', async () => {
          const { status, body } = await fetchCells();
          expect(status).to.be(200);
          const { cells } = body;
          expect(sumBy(cells, 'count')).to.be(TOTAL);

          const row = (yi: number) => cells.filter((cell) => cell.yi === yi);
          expect(sumBy(row(0), 'count')).to.be(FAST);
          expect(sumBy(row(1), 'count')).to.be(MIXED / 2);
          expect(sumBy(row(2), 'count')).to.be(SLOW_FAILED);
          expect(sumBy(row(3), 'count')).to.be(MIXED / 2);

          // The slow traces failed, and only they did, in the five minutes they ran.
          expect(sumBy(cells, 'failed')).to.be(SLOW_FAILED);
          expect(sumBy(row(2), 'failed')).to.be(SLOW_FAILED);
          expect(
            row(2)
              .map(({ xi }) => xi)
              .sort((a, b) => a - b)
          ).to.eql([5, 6, 7, 8, 9]);

          // Ten fast traces a minute, in every minute.
          expect(row(0).map(({ count }) => count)).to.eql(new Array(15).fill(10));
          expect(cells.every(({ xi, yi }) => xi >= 0 && xi < 15 && yi >= 0 && yi < 4)).to.be(true);
        });

        it('counts the traces the trace groups table lists', async () => {
          const [stats, cells, groups] = await Promise.all([
            fetchStats(),
            fetchCells(),
            fetchTraceGroups(),
          ]);
          expect(groups.body.items.length).to.be(3);
          expect(groups.body.isLatencyEstimated).to.be(undefined);
          expect(countTraces(groups.body.items)).to.be(TOTAL);
          expect(stats.body.count).to.be(TOTAL);
          expect(sumBy(cells.body.cells, 'count')).to.be(TOTAL);
        });

        it('widens the columns to what it is asked for', async () => {
          const { body } = await fetchCells({ binMs: 5 * MINUTE, bins: 3 });
          expect(sumBy(body.cells, 'count')).to.be(TOTAL);
          expect(
            body.cells
              .filter(({ yi }) => yi === 0)
              .sort((a, b) => a.xi - b.xi)
              .map(({ xi, count }) => [xi, count])
          ).to.eql([
            [0, 50],
            [1, 50],
            [2, 50],
          ]);
          // The slow traces are all in the second five minutes.
          expect(body.cells.filter(({ yi }) => yi === 2).map(({ xi }) => xi)).to.eql([1]);
        });
      };

      const itNarrowsTheTraceGroups = () => {
        it('narrows the trace groups to the window of a selection', async () => {
          const { status, body } = await fetchTraceGroups({
            selectionStart: new Date(start + 5 * MINUTE).toISOString(),
            selectionEnd: new Date(start + 10 * MINUTE).toISOString(),
          });
          expect(status).to.be(200);
          expect(body.isLatencyEstimated).to.be(undefined);
          const perMinute = Object.fromEntries(
            body.items.map((item) => [
              item.transactionName,
              Math.round(item.transactionsPerMinute * 100) / 100,
            ])
          );
          // Over the five minutes of the window, and not the minute that starts at its end.
          expect(perMinute).to.eql({ 'GET /fast': 10, 'GET /slow': 2, 'POST /checkout': 2 });
        });

        it('narrows the trace groups to the durations of a selection', async () => {
          const { body } = await fetchTraceGroups({
            selectionMinDuration: rowEdges[2],
            selectionMaxDuration: rowEdges[3],
          });
          expect(body.items.map((item) => item.transactionName)).to.eql(['GET /slow']);
          expect(countTraces(body.items)).to.be(SLOW_FAILED);
          // Every trace of the group is inside the selection: its latency is not estimated.
          expect(body.isLatencyEstimated).to.be(undefined);
          expect(body.items[0].averageResponseTime).to.be.within(1900 * MS_TO_US, 2100 * MS_TO_US);
        });

        it('counts the traces of a group that are inside the selection', async () => {
          const { body } = await fetchTraceGroups({ selectionMinDuration: rowEdges[2] });
          const byName = Object.fromEntries(body.items.map((item) => [item.transactionName, item]));
          expect(Object.keys(byName).sort()).to.eql(['GET /slow', 'POST /checkout']);
          expect(countTraces([byName['POST /checkout']])).to.be(MIXED / 2);
          expect(countTraces([byName['GET /slow']])).to.be(SLOW_FAILED);
          // The slow half of the mixed group: its latency is that of the half, not of the group.
          expect(byName['POST /checkout'].averageResponseTime).to.be.within(
            3600 * MS_TO_US,
            4400 * MS_TO_US
          );
          expect(byName['GET /slow'].averageResponseTime).to.be.within(
            1900 * MS_TO_US,
            2100 * MS_TO_US
          );
        });

        it('narrows the trace groups to the failed traces of a selection', async () => {
          const { body } = await fetchTraceGroups({ selectionFailedOnly: true });
          expect(body.items.map((item) => item.transactionName)).to.eql(['GET /slow']);
          expect(countTraces(body.items)).to.be(SLOW_FAILED);
        });

        it('lists what the cells of the selection count', async () => {
          // The region of the mixed group's fast half, in the first five minutes.
          const [cells, groups] = await Promise.all([
            fetchCells(),
            fetchTraceGroups({
              selectionStart: new Date(start).toISOString(),
              selectionEnd: new Date(start + 5 * MINUTE).toISOString(),
              selectionMinDuration: rowEdges[1],
              selectionMaxDuration: rowEdges[2],
            }),
          ]);
          const counted = sumBy(
            cells.body.cells.filter(({ xi, yi }) => xi < 5 && yi === 1),
            'count'
          );
          expect(counted).to.be(5);
          expect(groups.body.items.map((item) => item.transactionName)).to.eql(['POST /checkout']);
          expect(countTraces(groups.body.items, 5)).to.be(counted);
        });

        it('has no trace group for a selection without traces', async () => {
          const { status, body } = await fetchTraceGroups({
            selectionMinDuration: 60_000 * MS_TO_US,
          });
          expect(status).to.be(200);
          expect(body.items).to.eql([]);
        });
      };

      describe('with every trace kept', () => {
        itMapsEveryTrace();
        itNarrowsTheTraceGroups();

        it('does not estimate what transaction events tell exactly', async () => {
          // A filter the metrics cannot answer: the table and the map read the events.
          const kuery = 'processor.event: "transaction"';
          const [stats, groups] = await Promise.all([
            fetchStats(kuery),
            fetchTraceGroups({ selectionMinDuration: rowEdges[2] }, kuery),
          ]);
          expect(stats.body.count).to.be(TOTAL);
          expect(groups.body.isLatencyEstimated).to.be(undefined);
          const checkout = groups.body.items.find(
            (item) => item.transactionName === 'POST /checkout'
          );
          expect(checkout?.averageResponseTime).to.be(4000 * MS_TO_US);
          expect(countTraces(groups.body.items)).to.be(SLOW_FAILED + MIXED / 2);
        });
      });

      describe('narrowed to a service', () => {
        it('maps the transactions of the service, root or not', async () => {
          const service = { serviceName: 'synth-node' };
          const [stats, cells, all] = await Promise.all([
            fetchStats('', service),
            fetchCells({}, '', service),
            fetchStats(),
          ]);
          expect(all.body.count).to.be(TOTAL);
          expect(stats.body.count).to.be(MIXED);
          expect(stats.body.min).to.be.within(140 * MS_TO_US, 160 * MS_TO_US);
          expect(sumBy(cells.body.cells, 'count')).to.be(MIXED);
          expect(cells.body.cells.every(({ yi }) => yi === 0)).to.be(true);
        });

        it('maps the transactions of one type of the service', async () => {
          const [request, other] = await Promise.all([
            fetchStats('', { serviceName: 'synth-go', transactionType: 'request' }),
            fetchStats('', { serviceName: 'synth-go', transactionType: 'other' }),
          ]);
          expect(request.body.count).to.be(FAST + SLOW_FAILED);
          expect(other.body.count).to.be(0);
        });
      });

      describe('with tail-based sampling', () => {
        before(async () => {
          // The sampling policy kept one fast trace in ten. The metrics counted them all
          // before it decided: only the events of the others are gone.
          await es.deleteByQuery({
            index: 'traces-apm*',
            query: { term: { 'labels.name': 'dropped' } },
            refresh: true,
            conflicts: 'proceed',
          });
        });

        it('has dropped the events of the traces that were not kept', async () => {
          const { count } = await es.count({
            index: 'traces-apm*',
            query: {
              bool: {
                filter: [{ term: { 'processor.event': 'transaction' } }],
                must_not: [{ exists: { field: 'parent.id' } }],
              },
            },
          });
          expect(count).to.be(TOTAL - DROPPED);
        });

        // The same expectations as with every trace kept: the map and the table read the
        // metrics, which a sampling policy does not thin out.
        itMapsEveryTrace();
        itNarrowsTheTraceGroups();

        it('maps only the kept traces where the table falls back to the events', async () => {
          const kuery = 'processor.event: "transaction"';
          const [stats, cells, groups] = await Promise.all([
            fetchStats(kuery),
            fetchCells({}, kuery),
            fetchTraceGroups({}, kuery),
          ]);
          expect(stats.body.count).to.be(TOTAL - DROPPED);
          expect(sumBy(cells.body.cells, 'count')).to.be(TOTAL - DROPPED);
          expect(countTraces(groups.body.items)).to.be(TOTAL - DROPPED);
        });
      });

      describe('the cells of a map that asks too much', () => {
        const expectBadRequest = async (overrides: Partial<typeof grid>) => {
          const error = await expectToReject<ApmApiError>(() => fetchCells(overrides));
          expect(error.res.status).to.be(400);
        };

        it('rejects rows that are not ascending', () => expectBadRequest({ rowEdges: [300, 100] }));

        it('rejects columns that do not cover the range', () => expectBadRequest({ bins: 5 }));

        it('rejects more columns than a map has', () =>
          expectBadRequest({ binMs: 1000, bins: 900 }));
      });
    });
  });
}
