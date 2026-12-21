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
  flatKeys,
  postUsageStats,
  testData,
  type UsageStats,
} from '../fixtures';

const { LOCAL_ONLY_TAGS } = testData;

const MONITORING_COLLECTION_SETTING = 'xpack.monitoring.collection.enabled';
const APM_TELEMETRY_TASK_TIMEOUT_MS = 120_000;

const MANDATORY_FIELDS = [
  'cluster_name',
  'cluster_stats.cluster_uuid',
  'cluster_stats.indices.completion',
  'cluster_stats.indices.count',
  'cluster_stats.indices.docs',
  'cluster_stats.indices.fielddata',
  'cluster_stats.indices.query_cache',
  'cluster_stats.indices.segments',
  'cluster_stats.indices.shards',
  'cluster_stats.indices.store',
  'cluster_stats.nodes.count',
  'cluster_stats.nodes.discovery_types',
  'cluster_stats.nodes.fs',
  'cluster_stats.nodes.jvm',
  'cluster_stats.nodes.network_types',
  'cluster_stats.nodes.os',
  'cluster_stats.nodes.plugins',
  'cluster_stats.nodes.process',
  'cluster_stats.nodes.versions',
  'cluster_stats.status',
  'cluster_stats.timestamp',
  'cluster_uuid',
  'collection',
  'license.expiry_date',
  'license.expiry_date_in_millis',
  'license.issue_date',
  'license.issue_date_in_millis',
  'license.issued_to',
  'license.issuer',
  'license.max_nodes',
  'license.start_date_in_millis',
  'license.status',
  'license.type',
  'license.uid',
  'stack_stats.kibana.count',
  'stack_stats.kibana.dashboard',
  'stack_stats.kibana.graph_workspace',
  'stack_stats.kibana.index_pattern',
  'stack_stats.kibana.indices',
  'stack_stats.kibana.os',
  'stack_stats.kibana.plugins',
  'stack_stats.kibana.search',
  'stack_stats.kibana.versions',
  'stack_stats.kibana.visualization',
  'stack_stats.xpack.ccr',
  'stack_stats.xpack.transform',
  'stack_stats.xpack.graph',
  'stack_stats.xpack.ilm',
  'stack_stats.xpack.logstash',
  'stack_stats.xpack.ml',
  'stack_stats.xpack.monitoring',
  'stack_stats.xpack.rollup',
  'stack_stats.xpack.security',
  'stack_stats.xpack.sql',
  'stack_stats.xpack.watcher',
  'timestamp',
  'version',
];

// Local only: the tests change a cluster setting and expect a single Kibana and no monitored cluster.
apiTest.describe('Telemetry usage with monitoring disabled', { tag: LOCAL_ONLY_TAGS }, () => {
  let cookieHeader: Record<string, string>;
  let restoreMonitoringCollection: (() => Promise<unknown>) | undefined;

  const getLocalStats = async (apiClient: ApiClientFixture): Promise<UsageStats> => {
    const response = await postUsageStats(apiClient, { cookieHeader, unencrypted: true });
    expect(response).toHaveStatusCode(200);
    expect(response.body).toHaveLength(1);
    return response.body[0].stats;
  };

  apiTest.beforeAll(async ({ esClient, kbnClient, samlAuth }) => {
    apiTest.setTimeout(APM_TELEMETRY_TASK_TIMEOUT_MS + 60_000);

    const { persistent } = await esClient.cluster.getSettings({ flat_settings: true });
    const previousValue = persistent[MONITORING_COLLECTION_SETTING] ?? null;
    restoreMonitoringCollection = () =>
      esClient.cluster.putSettings({
        persistent: { [MONITORING_COLLECTION_SETTING]: previousValue },
      });
    await esClient.cluster.putSettings({ persistent: { [MONITORING_COLLECTION_SETTING]: false } });

    // The APM usage is only reported once `apm-telemetry-task` has stored it.
    await expect
      .poll(
        async () => {
          const { saved_objects: savedObjects } = await kbnClient.savedObjects.find<{
            services_per_agent?: Record<string, number>;
          }>({ type: 'apm-telemetry' });
          return savedObjects.some(({ attributes }) => attributes.services_per_agent !== undefined);
        },
        { timeout: APM_TELEMETRY_TASK_TIMEOUT_MS }
      )
      .toBe(true);

    ({ cookieHeader } = await samlAuth.asInteractiveUser('viewer'));
  });

  apiTest.afterAll(async () => {
    await restoreMonitoringCollection?.();
  });

  apiTest('passes the schema validation', async ({ apiClient }) => {
    assertLocalStatsMatchSchema(await getLocalStats(apiClient));
  });

  apiTest('passes ad-hoc enforced validations', async ({ apiClient }) => {
    const stats = await getLocalStats(apiClient);
    const { kibana, xpack } = stats.stack_stats;
    const { plugins } = kibana;

    expect(stats.collection).toBe('local');
    expect(stats.collectionSource).toBe('local_xpack');

    // License should exist in X-Pack
    expect(typeof stats.license.issuer).toBe('string');
    expect(stats.license.status).toBe('active');

    expect(kibana.count).toBe(1);
    expect(kibana.indices).toBe(1);

    expect(typeof kibana.dashboard.total).toBe('number');
    expect(typeof kibana.graph_workspace.total).toBe('number');
    expect(typeof kibana.index_pattern.total).toBe('number');
    expect(typeof kibana.search.total).toBe('number');
    expect(typeof kibana.visualization.total).toBe('number');

    expect(typeof plugins.apm.services_per_agent).toBe('object');
    expect(typeof plugins.infraops.last_24_hours).toBe('object');
    expect(typeof plugins.kql.defaultQueryLanguage).toBe('string');
    expect(typeof plugins.maps.timeCaptured).toBe('string');
    expect(plugins.maps.attributes).toBeUndefined();
    expect(plugins.maps.id).toBeUndefined();
    expect(plugins.maps.type).toBeUndefined();

    // Saved Objects Count collector
    const savedObjectsCounts = plugins.saved_objects_counts;
    expect(savedObjectsCounts.total).toBeGreaterThan(0); // At least the `config` document should be there
    const configCount = savedObjectsCounts.by_type.find(({ type }) => type === 'config');
    // One `config` document per space, so other suites on the same server can add to it.
    expect(configCount?.count).toBeGreaterThanOrEqual(1);
    expect(savedObjectsCounts.others).toBe(0); // Unless there's a bug/unexpected situation, it should be 0
    expect(savedObjectsCounts.non_registered_types).toStrictEqual([]); // During tests, we shouldn't expect to list types that are not registered.

    expect(plugins.reporting.enabled).toBe(true);
    expect(typeof plugins.rollups.index_patterns).toBe('object');
    expect(plugins.spaces.available).toBe(true);
    expect(typeof plugins.fileUpload.file_upload.index_creation_count).toBe('number');

    expect(typeof kibana.os.platforms[0].platform).toBe('string');
    expect(kibana.os.platforms[0].count).toBe(1);
    expect(typeof kibana.os.platformReleases[0].platformRelease).toBe('string');
    expect(kibana.os.platformReleases[0].count).toBe(1);

    expect(typeof xpack.graph).toBe('object');
    expect(typeof xpack.transform).toBe('object');
    expect(typeof xpack.transform.available).toBe('boolean');
    expect(typeof xpack.transform.enabled).toBe('boolean');
    expect(typeof xpack.ilm).toBe('object');
    expect(typeof xpack.logstash).toBe('object');
    expect(typeof xpack.ml).toBe('object');
    expect(typeof xpack.monitoring).toBe('object');
    expect(typeof xpack.rollup).toBe('object');
  });

  apiTest('includes the mandatory fields', async ({ apiClient }) => {
    const fields = flatKeys(await getLocalStats(apiClient));
    const missingFields = MANDATORY_FIELDS.filter((field) => !fields.includes(field));

    expect(missingFields).toStrictEqual([]);
  });

  apiTest('includes core saved objects indices usage stats', async ({ apiClient }) => {
    const stats = await getLocalStats(apiClient);
    const { indices } = stats.stack_stats.kibana.plugins.core.services.savedObjects;

    for (const alias of ['.kibana', '.kibana_task_manager']) {
      const index = indices.find((item) => item.alias === alias);

      expect(index, `saved objects index ${alias}`).toBeDefined();
      expect(index?.docsCount).toBeGreaterThanOrEqual(0);
      expect(index?.docsDeleted).toBeGreaterThanOrEqual(0);
      expect(index?.storeSizeBytes).toBeGreaterThanOrEqual(0);
      expect(index?.primaryStoreSizeBytes).toBeGreaterThanOrEqual(0);
      expect(index?.savedObjectsDocsCount).toBeGreaterThanOrEqual(0);
    }
  });
});
