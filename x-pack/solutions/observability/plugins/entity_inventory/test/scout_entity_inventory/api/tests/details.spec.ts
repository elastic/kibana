/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, INTERNAL_HEADERS } from '../fixtures';

interface DetailsResponse {
  timeseries: Record<string, Record<string, Array<{ x: string; y: number }>>>;
  truncated: boolean;
  queries: Array<{
    indexPattern: string;
    engine: string;
    error: { kind: string; status: number | null; reason: string } | null;
  }>;
}

// Every metric `k8s.deployment` declares; restarts comes from the OpenTelemetry source only.
const DEPLOYMENT_METRICS = [
  'k8s.container.restarts',
  'k8s.deployment.available',
  'k8s.deployment.desired',
];

apiTest.describe(
  'POST /internal/entity_inventory/entities/{type}/_details',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminCookieHeader: Record<string, string>;

    // Internal routes are called by the browser with a session cookie, not an API key.
    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader: adminCookieHeader } = await samlAuth.asInteractiveUser('admin'));
    });

    const postDetails = (apiClient: ApiClientFixture, url: string, body: Record<string, unknown>) =>
      apiClient.post(url, {
        headers: { ...INTERNAL_HEADERS, ...adminCookieHeader },
        body,
        responseType: 'json',
      });

    apiTest(
      'returns a series per metric for each requested deployment, in ascending bucket order',
      async ({ apiClient }) => {
        // The archive writes cart-api and ingress at 10:00:00 and 10:01:00 on 2026-11-01.
        const response = await postDetails(
          apiClient,
          'internal/entity_inventory/entities/k8s.deployment/_details',
          {
            from: '2026-11-01T09:00:00.000Z',
            to: '2026-11-01T11:00:00.000Z',
            entities: [
              { 'kubernetes.namespace': 'checkout', 'kubernetes.deployment.name': 'cart-api' },
              { 'kubernetes.namespace': 'platform', 'kubernetes.deployment.name': 'ingress' },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries, truncated, queries }: DetailsResponse = response.body;

        expect(truncated).toBe(false);
        expect(queries.map(({ error }) => error)).toStrictEqual(queries.map(() => null));
        expect(Object.keys(timeseries).sort()).toStrictEqual([
          'k8s.deployment:checkout/cart-api',
          'k8s.deployment:platform/ingress',
        ]);
        Object.values(timeseries).forEach((pointsByMetric) => {
          expect(Object.keys(pointsByMetric).sort()).toStrictEqual(DEPLOYMENT_METRICS);
          Object.values(pointsByMetric).forEach((points) => {
            expect(points.length).toBeGreaterThan(0);
            points.forEach((point) => {
              expect(Object.keys(point).sort()).toStrictEqual(['x', 'y']);
              expect(typeof point.y).toBe('number');
            });
            const bucketStarts = points.map(({ x }) => Date.parse(x));
            expect(bucketStarts).toStrictEqual(
              [...bucketStarts].sort((first, second) => first - second)
            );
          });
        });

        // cart-api has 3 available replicas in both samples; restarts are 4 then 5, so the last
        // bucket's max is 5, the list's value for the same window.
        const cartApiAvailable =
          timeseries['k8s.deployment:checkout/cart-api']['k8s.deployment.available'];
        expect(cartApiAvailable.map(({ y }) => y)).toStrictEqual(cartApiAvailable.map(() => 3));
        expect(
          timeseries['k8s.deployment:checkout/cart-api']['k8s.container.restarts'].at(-1)?.y
        ).toBe(5);
        expect(
          timeseries['k8s.deployment:platform/ingress']['k8s.deployment.available'].at(-1)?.y
        ).toBe(1);
      }
    );

    apiTest(
      'returns no entry for a requested deployment without documents in the window',
      async ({ apiClient }) => {
        const response = await postDetails(
          apiClient,
          'internal/entity_inventory/entities/k8s.deployment/_details',
          {
            from: '2026-11-01T09:00:00.000Z',
            to: '2026-11-01T11:00:00.000Z',
            entities: [
              { 'kubernetes.namespace': 'checkout', 'kubernetes.deployment.name': 'cart-api' },
              { 'kubernetes.namespace': 'checkout', 'kubernetes.deployment.name': 'not-deployed' },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries }: DetailsResponse = response.body;

        expect(Object.keys(timeseries)).toStrictEqual(['k8s.deployment:checkout/cart-api']);
        expect(Object.hasOwn(timeseries, 'k8s.deployment:checkout/not-deployed')).toBe(false);
      }
    );

    apiTest('rejects a field that is not an identity field with 400', async ({ apiClient }) => {
      const response = await postDetails(
        apiClient,
        'internal/entity_inventory/entities/k8s.deployment/_details',
        {
          from: '2026-11-01T09:00:00.000Z',
          to: '2026-11-01T11:00:00.000Z',
          entities: [
            {
              'kubernetes.namespace': 'checkout',
              'kubernetes.deployment.name': 'cart-api',
              'k8s.cluster.name': 'scout-cluster',
            },
          ],
        }
      );

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toBe(
        '"k8s.cluster.name" is not an identity field of type "k8s.deployment"'
      );
    });

    apiTest('answers 404 for a type with no entity definition', async ({ apiClient }) => {
      const response = await postDetails(
        apiClient,
        'internal/entity_inventory/entities/does.not.exist/_details',
        {
          from: '2026-11-01T09:00:00.000Z',
          to: '2026-11-01T11:00:00.000Z',
          entities: [{ 'kubernetes.namespace': 'checkout' }],
        }
      );

      expect(response).toHaveStatusCode(404);
      expect(response.body.message).toBe(
        'Entity type "does.not.exist" is not available in the entity inventory: no entity definition is registered for it'
      );
    });
  }
);
