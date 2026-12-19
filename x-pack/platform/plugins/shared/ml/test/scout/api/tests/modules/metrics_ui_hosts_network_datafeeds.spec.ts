/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { expect } from '@kbn/scout/api';
import { mlApiTest as apiTest, INTERNAL_API_HEADERS } from '../../fixtures';

const INDEX = 'ft_module_metrics_ui_hosts_network';

const START = Date.parse('2026-01-01T00:00:00.000Z');
const PERIOD_S = 10;
const BUCKET_S = 300;
const BUCKETS = 3;
// Interfaces change 30s into the second bucket
const CHANGE_S = BUCKET_S + 30;

// Counter increase between the first and last sample of one interface in a full bucket
const fullBucket = (bytesPerSecond: number) => bytesPerSecond * (BUCKET_S - PERIOD_S);

const range = (count: number) => Array.from({ length: count }, (_, i) => i);
const nic = (i: number) => `eth${String(i).padStart(2, '0')}`;

interface HostScenario {
  host: string;
  /** Counter value per interface, `t` seconds after the start */
  counters: (t: number) => Record<string, number>;
  /** Expected bytes per 5m bucket */
  expected: number[];
}

const scenarios: HostScenario[] = [
  {
    host: 'one-interface',
    counters: (t) => ({ eth0: 50 * t }),
    expected: [fullBucket(50), fullBucket(50), fullBucket(50)],
  },
  {
    host: 'two-interfaces',
    counters: (t) => ({ eth0: 1e9 + 100 * t, eth1: 300 * t }),
    expected: [fullBucket(400), fullBucket(400), fullBucket(400)],
  },
  {
    // Only the first 20 interfaces by name are summed
    host: '25-interfaces',
    counters: (t) => Object.fromEntries(range(25).map((i) => [nic(i), i * 1e6 + 10 * t])),
    expected: [fullBucket(200), fullBucket(200), fullBucket(200)],
  },
  {
    // eth05 is deleted, so eth20 moves into the first 20 with its lifetime counter
    host: 'interface-21-moves-in',
    counters: (t) =>
      Object.fromEntries(
        range(21)
          .filter((i) => i !== 5 || t < CHANGE_S)
          .map((i) => [nic(i), i * 1e9 + 10 * t])
      ),
    // eth05 still has 3 samples (20s) in the second bucket, so eth20 only moves in after it
    expected: [fullBucket(200), fullBucket(190) + 10 * 20, fullBucket(200)],
  },
  {
    host: 'interface-replaced',
    counters: (t) => ({
      eth0: 100 * t,
      ...(t < CHANGE_S ? { eth1: 300 * t } : { eth2: 7e9 + 300 * t }),
    }),
    // eth1 has 3 samples (20s) and eth2 has 27 samples (260s) in the second bucket
    expected: [fullBucket(400), fullBucket(100) + 300 * (20 + 260), fullBucket(400)],
  },
  {
    host: 'counter-reset',
    counters: (t) => ({
      eth0: 100 * t,
      eth1: t < CHANGE_S ? 1e9 + 300 * t : 300 * (t - CHANGE_S),
    }),
    // eth1 contributes 0 in the bucket with the reset
    expected: [fullBucket(400), fullBucket(100), fullBucket(400)],
  },
  {
    host: 'virtual-interfaces',
    counters: (t) => ({
      eth0: 100 * t,
      lo: 1000 * t,
      lo0: 1000 * t,
      cali0a1b2c: 1000 * t,
      veth0a1b2c: 1000 * t,
    }),
    expected: [fullBucket(100), fullBucket(100), fullBucket(100)],
  },
];

apiTest.describe('metrics_ui_hosts: network datafeeds', { tag: '@local-stateful-classic' }, () => {
  apiTest.beforeAll(async ({ esClient }) => {
    await esClient.indices.delete({ index: INDEX, ignore_unavailable: true });
    await esClient.indices.create({
      index: INDEX,
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          'host.name': { type: 'keyword' },
          'system.network.name': { type: 'keyword' },
          'system.network.in.bytes': { type: 'long' },
          'system.network.out.bytes': { type: 'long' },
        },
      },
    });

    const operations = range((BUCKETS * BUCKET_S) / PERIOD_S).flatMap((sample) => {
      const t = sample * PERIOD_S;
      return scenarios.flatMap(({ host, counters }) =>
        Object.entries(counters(t)).flatMap(([name, bytes]) => [
          { index: {} },
          {
            '@timestamp': START + t * 1000,
            'host.name': host,
            'system.network.name': name,
            'system.network.in.bytes': bytes,
            // Different from `in`, so that reading the wrong field fails the test
            'system.network.out.bytes': 2 * bytes,
          },
        ])
      );
    });
    const { errors } = await esClient.bulk({ index: INDEX, operations, refresh: true });
    expect(errors).toBe(false);
  });

  apiTest.afterAll(async ({ esClient }) => {
    await esClient.indices.delete({ index: INDEX, ignore_unavailable: true });
  });

  for (const { direction, factor } of [
    { direction: 'in', factor: 1 },
    { direction: 'out', factor: 2 },
  ]) {
    apiTest(
      `hosts_network_${direction} sums the traffic of all physical interfaces without spikes`,
      async ({ apiClient, esClient, samlAuth }) => {
        const { cookieHeader } = await samlAuth.asMlPoweruser();
        const res = await apiClient.get('internal/ml/modules/get_module/metrics_ui_hosts', {
          headers: { ...INTERNAL_API_HEADERS, ...cookieHeader },
          responseType: 'json',
        });
        expect(res).toHaveStatusCode(200);

        const { jobs, datafeeds } = res.body as {
          jobs: Array<{ id: string; config: estypes.MlJobConfig }>;
          datafeeds: Array<{ id: string; config: estypes.MlDatafeedConfig }>;
        };
        const jobId = `hosts_network_${direction}`;
        const { analysis_config, data_description } = jobs.find(({ id }) => id === jobId)!.config;
        const { job_id, ...datafeedConfig } = datafeeds.find(
          ({ id }) => id === `datafeed-${jobId}`
        )!.config;

        const rows = (await esClient.ml.previewDatafeed({
          start: START,
          end: START + BUCKETS * BUCKET_S * 1000,
          job_config: { analysis_config, data_description },
          datafeed_config: { ...datafeedConfig, indices: [INDEX] },
        })) as unknown as Array<Record<string, number | string>>;

        for (const { host, expected } of scenarios) {
          const values = rows
            .filter((row) => row['host.name'] === host)
            .sort((a, b) => Number(a['@timestamp']) - Number(b['@timestamp']))
            .map((row) => row[`bytes_${direction}_derivative`]);
          expect(values, host).toStrictEqual(expected.map((bytes) => bytes * factor));
        }
      }
    );
  }
});
