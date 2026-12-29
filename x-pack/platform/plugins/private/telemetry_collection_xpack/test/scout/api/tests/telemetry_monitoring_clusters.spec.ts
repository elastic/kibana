/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  assertLocalStatsMatchSchema,
  assertMonitoringStatsMatchSchema,
  deleteMonitoringArchives,
  loadMonitoringArchive,
  postUsageStats,
  testData,
  type UsageStats,
} from '../fixtures';
import basicClusterFixture from '../fixtures/monitoring_basic_cluster.json';
import multiClusterFixture from '../fixtures/monitoring_multicluster.json';

const { LOCAL_ONLY_TAGS, MONITORING_ARCHIVES } = testData;

const withTimestamp = <T extends object>(fixture: T[], timestamp: string) =>
  fixture.map((item) => ({ ...item, timestamp }));

const omitCacheDetails = (monitoring: UsageStats[]) =>
  monitoring.map(({ cacheDetails, ...item }) => item);

// The monitoring cluster uuid is the uuid of the test cluster, so it changes on every run.
const withFixedLogstashMonitoringClusterUuid = (monitoring: UsageStats[]): UsageStats[] =>
  monitoring.map((item) => {
    const { logstash } = item.stack_stats;
    if (!logstash) {
      return item;
    }
    return {
      ...item,
      stack_stats: {
        ...item.stack_stats,
        logstash: {
          ...logstash,
          cluster_stats: {
            ...logstash.cluster_stats,
            monitoringClusterUuid: 'integrationTestClusterUuid',
          },
        },
      },
    };
  });

// Local only: the tests own every `.monitoring-*` index and expect no other monitored cluster.
apiTest.describe('Telemetry usage of monitored clusters', { tag: LOCAL_ONLY_TAGS }, () => {
  const timestamp = new Date().toISOString();
  let cookieHeader: Record<string, string>;

  const getClusterStats = async (apiClient: ApiClientFixture) => {
    const response = await postUsageStats(apiClient, {
      cookieHeader,
      unencrypted: true,
      refreshCache: true,
    });
    expect(response).toHaveStatusCode(200);

    const [local, ...monitoring]: UsageStats[] = response.body.map(
      ({ stats }: { stats: UsageStats }) => stats
    );
    return { local, monitoring };
  };

  apiTest.beforeAll(async ({ samlAuth }) => {
    ({ cookieHeader } = await samlAuth.asInteractiveUser('viewer'));
  });

  apiTest.afterEach(async ({ esClient }) => {
    await deleteMonitoringArchives(esClient);
  });

  apiTest(
    'multiple clusters pass the schema validations',
    async ({ apiClient, esArchiver, esClient }) => {
      await loadMonitoringArchive(
        { esArchiver, esClient },
        MONITORING_ARCHIVES.multicluster,
        timestamp
      );

      const { local, monitoring } = await getClusterStats(apiClient);

      expect(monitoring).toHaveLength(3);
      assertLocalStatsMatchSchema(local);
      monitoring.forEach(assertMonitoringStatsMatchSchema);
    }
  );

  apiTest('loads multiple trial-license clusters', async ({ apiClient, esArchiver, esClient }) => {
    await loadMonitoringArchive(
      { esArchiver, esClient },
      MONITORING_ARCHIVES.multicluster,
      timestamp
    );

    const { local, monitoring } = await getClusterStats(apiClient);

    expect(local.collectionSource).toBe('local_xpack');
    expect(omitCacheDetails(withFixedLogstashMonitoringClusterUuid(monitoring))).toStrictEqual(
      withTimestamp(multiClusterFixture, timestamp)
    );
  });

  apiTest('loads a non-expiring basic cluster', async ({ apiClient, esArchiver, esClient }) => {
    await loadMonitoringArchive(
      { esArchiver, esClient },
      MONITORING_ARCHIVES.basicCluster,
      timestamp
    );

    const { local, monitoring } = await getClusterStats(apiClient);

    expect(local.collectionSource).toBe('local_xpack');
    expect(omitCacheDetails(monitoring)).toStrictEqual(
      withTimestamp(basicClusterFixture, timestamp)
    );
  });
});
