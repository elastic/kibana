/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ServiceMapGroupEdgeResponse } from '@kbn/apm-api-shared';
import {
  apiTest,
  COMMON_HEADERS,
  getServiceMapGroupEdge,
  SERVICE_MAP_STATS_BACKEND,
  SERVICE_MAP_STATS_END_DATE,
  SERVICE_MAP_STATS_FRONTEND,
  SERVICE_MAP_STATS_START_DATE,
} from '../../fixtures';

/**
 * The service map stats fixture writes one successful destination span per minute.
 * Synthtrace stores one service-destination metric per span times this many calls.
 */
const SPANS_PER_DESTINATION_METRIC = 5;
const MINUTES =
  (new Date(SERVICE_MAP_STATS_END_DATE).getTime() -
    new Date(SERVICE_MAP_STATS_START_DATE).getTime()) /
  60_000;
const CALLS = SPANS_PER_DESTINATION_METRIC * MINUTES;

apiTest.describe(
  'Service map group edge stats',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let headers: Record<string, string>;

    apiTest.beforeAll(async ({ samlAuth }) => {
      const { cookieHeader } = await samlAuth.asInteractiveUser('viewer');
      headers = { ...COMMON_HEADERS, ...cookieHeader };
    });

    apiTest('returns per-connection stats that add up to the summary', async ({ apiClient }) => {
      const response = await getServiceMapGroupEdge(apiClient, {
        headers,
        query: {
          start: SERVICE_MAP_STATS_START_DATE,
          end: SERVICE_MAP_STATS_END_DATE,
          environment: 'production',
        },
        connections: [
          {
            source: SERVICE_MAP_STATS_FRONTEND,
            target: SERVICE_MAP_STATS_BACKEND,
            serviceName: SERVICE_MAP_STATS_FRONTEND,
            resources: [SERVICE_MAP_STATS_BACKEND],
          },
          {
            source: SERVICE_MAP_STATS_FRONTEND,
            target: 'missing',
            serviceName: SERVICE_MAP_STATS_FRONTEND,
            resources: ['missing:9'],
          },
        ],
      });

      expect(response).toHaveStatusCode(200);
      const body = response.body as ServiceMapGroupEdgeResponse;
      expect(body.partial).toBe(false);
      expect(body.stats).toStrictEqual([
        {
          source: SERVICE_MAP_STATS_FRONTEND,
          target: SERVICE_MAP_STATS_BACKEND,
          calls: CALLS,
          throughput: CALLS / MINUTES,
          failureRate: 0,
        },
        {
          source: SERVICE_MAP_STATS_FRONTEND,
          target: 'missing',
          calls: 0,
          throughput: 0,
          failureRate: null,
        },
      ]);
      expect(body.summary).toStrictEqual({
        calls: CALLS,
        sourceCount: 1,
        targetCount: 2,
        throughput: CALLS / MINUTES,
        failureRate: 0,
      });
    });
  }
);
