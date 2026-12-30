/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiClientFixture } from '@kbn/scout-oblt';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest, INTERNAL_HEADERS, K8S_FIXTURE_READER_ROLE } from '../fixtures';

interface DetailsResponse {
  timeseries: Record<string, Record<string, Array<{ x: string; y: number }>>>;
  truncated: boolean;
  queries: Array<{
    indexPattern: string;
    engine: string;
    error: { kind: string; status: number | null; reason: string } | null;
  }>;
}

apiTest.describe(
  'POST /internal/entity_inventory/entities/{type}/_details',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let readerCookieHeader: Record<string, string>;

    // Internal routes are called by the browser with a session cookie, not an API key. The reader
    // role sees only the archive, so indices other suites leave on the cluster cannot add buckets.
    apiTest.beforeAll(async ({ samlAuth }) => {
      ({ cookieHeader: readerCookieHeader } =
        await samlAuth.asInteractiveUser(K8S_FIXTURE_READER_ROLE));
    });

    const postDetails = (apiClient: ApiClientFixture, url: string, body: Record<string, unknown>) =>
      apiClient.post(url, {
        headers: { ...INTERNAL_HEADERS, ...readerCookieHeader },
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
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'checkout',
                'kubernetes.deployment.name': 'cart-api',
              },
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'platform',
                'kubernetes.deployment.name': 'ingress',
              },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries, truncated, queries }: DetailsResponse = response.body;

        expect(truncated).toBe(false);
        expect(queries.map(({ error }) => error)).toStrictEqual(queries.map(() => null));
        expect(timeseries).toStrictEqual({
          'k8s.deployment:scout-cluster/checkout/cart-api': {
            'k8s.container.restarts': [{ x: '2026-11-01T10:00:00.000Z', y: 5 }],
            'k8s.deployment.available': [{ x: '2026-11-01T10:00:00.000Z', y: 3 }],
            'k8s.deployment.desired': [{ x: '2026-11-01T10:00:00.000Z', y: 3 }],
          },
          'k8s.deployment:scout-cluster/platform/ingress': {
            'k8s.container.restarts': [{ x: '2026-11-01T10:00:00.000Z', y: 0 }],
            'k8s.deployment.available': [{ x: '2026-11-01T10:00:00.000Z', y: 1 }],
            'k8s.deployment.desired': [{ x: '2026-11-01T10:00:00.000Z', y: 1 }],
          },
        });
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
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'checkout',
                'kubernetes.deployment.name': 'cart-api',
              },
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'checkout',
                'kubernetes.deployment.name': 'not-deployed',
              },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries }: DetailsResponse = response.body;

        expect(Object.keys(timeseries)).toStrictEqual([
          'k8s.deployment:scout-cluster/checkout/cart-api',
        ]);
        expect(
          Object.hasOwn(timeseries, 'k8s.deployment:scout-cluster/checkout/not-deployed')
        ).toBe(false);
      }
    );

    apiTest(
      'merges the metrics of a deployment read from both the Agent and the OTel source into one entry',
      async ({ apiClient }) => {
        // The archive writes cart-api to state_deployment (available, desired) and k8sclusterreceiver (available, desired, restarts).
        const response = await postDetails(
          apiClient,
          'internal/entity_inventory/entities/k8s.deployment/_details',
          {
            from: '2026-11-01T09:00:00.000Z',
            to: '2026-11-01T11:00:00.000Z',
            entities: [
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'checkout',
                'kubernetes.deployment.name': 'cart-api',
              },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries, queries }: DetailsResponse = response.body;

        expect(
          queries.map(({ indexPattern, engine, error }) => ({ indexPattern, engine, error }))
        ).toStrictEqual([
          { indexPattern: 'metrics-kubernetes.state_deployment-*', engine: 'TS', error: null },
          { indexPattern: 'metrics-kubernetes.state_deployment-*', engine: 'FROM', error: null },
          { indexPattern: 'metrics-k8sclusterreceiver.otel-*', engine: 'TS', error: null },
          { indexPattern: 'metrics-k8sclusterreceiver.otel-*', engine: 'FROM', error: null },
        ]);
        expect(timeseries).toStrictEqual({
          'k8s.deployment:scout-cluster/checkout/cart-api': {
            'k8s.container.restarts': [{ x: '2026-11-01T10:00:00.000Z', y: 5 }],
            'k8s.deployment.available': [{ x: '2026-11-01T10:00:00.000Z', y: 3 }],
            'k8s.deployment.desired': [{ x: '2026-11-01T10:00:00.000Z', y: 3 }],
          },
        });
      }
    );

    apiTest(
      'reads no other deployment for an unmatched requested entity',
      async ({ apiClient }) => {
        // The archive holds cart-api, payments and ingress in this window; none of them may come back.
        const response = await postDetails(
          apiClient,
          'internal/entity_inventory/entities/k8s.deployment/_details',
          {
            from: '2026-11-01T09:00:00.000Z',
            to: '2026-11-01T11:00:00.000Z',
            entities: [
              {
                'orchestrator.cluster.name': 'scout-cluster',
                'kubernetes.namespace': 'checkout',
                'kubernetes.deployment.name': 'not-deployed',
              },
            ],
          }
        );

        expect(response).toHaveStatusCode(200);
        const { timeseries, queries }: DetailsResponse = response.body;

        expect(queries.map(({ error }) => error)).toStrictEqual(queries.map(() => null));
        expect(timeseries).toStrictEqual({});
      }
    );

    apiTest('rejects an empty entity with 400', async ({ apiClient }) => {
      const response = await postDetails(
        apiClient,
        'internal/entity_inventory/entities/k8s.deployment/_details',
        {
          from: '2026-11-01T09:00:00.000Z',
          to: '2026-11-01T11:00:00.000Z',
          entities: [{}],
        }
      );

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toBe(
        'The entity at position 0 does not have a non-null value for every field of any identity of type "k8s.deployment"'
      );
    });

    apiTest('rejects an entity missing a field of its identity with 400', async ({ apiClient }) => {
      const response = await postDetails(
        apiClient,
        'internal/entity_inventory/entities/k8s.deployment/_details',
        {
          from: '2026-11-01T09:00:00.000Z',
          to: '2026-11-01T11:00:00.000Z',
          entities: [
            {
              'orchestrator.cluster.name': 'scout-cluster',
              'kubernetes.namespace': 'checkout',
              'kubernetes.deployment.name': 'cart-api',
            },
            { 'kubernetes.namespace': 'partner-api' },
          ],
        }
      );

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toBe(
        'The entity at position 1 does not have a non-null value for every field of any identity of type "k8s.deployment"'
      );
    });

    apiTest('rejects a field that is not an identity field with 400', async ({ apiClient }) => {
      const response = await postDetails(
        apiClient,
        'internal/entity_inventory/entities/k8s.deployment/_details',
        {
          from: '2026-11-01T09:00:00.000Z',
          to: '2026-11-01T11:00:00.000Z',
          entities: [
            {
              'orchestrator.cluster.name': 'scout-cluster',
              'kubernetes.namespace': 'checkout',
              'kubernetes.deployment.name': 'cart-api',
              'k8s.deployment.uid': 'cart-api-uid',
            },
          ],
        }
      );

      expect(response).toHaveStatusCode(400);
      expect(response.body.message).toBe(
        '"k8s.deployment.uid" is not an identity field of type "k8s.deployment"'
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
