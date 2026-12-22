/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@kbn/scout/api';
import { apiTest } from '@kbn/scout';

const PROMETHEUS_PATH = 'api/monitoring_collection/v1/prometheus';

// The counter registered by src/platform/test_plugins/otel_metrics/server/monitoring/metrics.ts
const TEST_COUNTER_SERIES = /request_count_total\{otel_scope_name="dummyMetric"\} (\d+)/;

const getTestCounterValue = (scrape: string): number => {
  const match = scrape.match(TEST_COUNTER_SERIES);
  return match ? Number(match[1]) : 0;
};

// Local only: relies on the otel_metrics test plugin and on
// `monitoring_collection.opentelemetry.metrics.prometheus.enabled`, both set at Kibana boot
// by the default stateful config set and unavailable on Elastic Cloud.
apiTest.describe('Prometheus endpoint', { tag: ['@local-stateful-classic'] }, () => {
  let headers: Record<string, string>;

  apiTest.beforeAll(async ({ requestAuth }) => {
    const { apiKeyHeader } = await requestAuth.getApiKey('viewer');
    // Both routes have internal access, which Scout servers restrict to internal-origin requests.
    headers = { 'kbn-xsrf': 'scout', 'x-elastic-internal-origin': 'kibana', ...apiKeyHeader };
  });

  apiTest('exports OpenTelemetry metrics in the Prometheus format', async ({ apiClient }) => {
    // The counter is process-wide and may already have been incremented by earlier runs
    // against the same Kibana, so compare against its current value.
    const before = await apiClient.get<string>(PROMETHEUS_PATH, { headers, responseType: 'text' });
    const counterBefore = getTestCounterValue(before.body ?? '');

    const generateResponse = await apiClient.post('api/generate_otel_metrics', { headers });
    expect(generateResponse).toHaveStatusCode(200);

    const response = await apiClient.get<string>(PROMETHEUS_PATH, {
      headers,
      responseType: 'text',
    });
    expect(response).toHaveStatusCode(200);

    const cleanResponseText = response.body.replace(/\s+/g, ' ');

    await apiTest.step('exposes the resource attributes', async () => {
      expect(cleanResponseText).toMatch(
        /^# HELP target_info Target metadata # TYPE target_info gauge target_info\{/
      );
      expect(cleanResponseText).toMatch(/service_name="[^"]+"/);
      expect(cleanResponseText).toMatch(/service_version="[^"]+"/);
      expect(cleanResponseText).toMatch(/service_instance_id="[^"]+"/);
    });

    await apiTest.step('exposes the counter incremented by the request', async () => {
      expect(cleanResponseText).toMatch(
        /# HELP request_count_total Counts total number of requests # TYPE request_count_total counter /
      );
      expect(getTestCounterValue(cleanResponseText)).toBeGreaterThan(counterBefore);
    });
  });
});
