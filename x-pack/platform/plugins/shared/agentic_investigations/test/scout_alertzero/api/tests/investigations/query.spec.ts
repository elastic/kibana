/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags, type ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import {
  apiTest,
  AB_CONVERSATIONS_PATH,
  INTERNAL_HEADERS,
  INVESTIGATION_ASSIGNEES_PATH,
  INVESTIGATION_BY_ID_PATH,
  INVESTIGATIONS_PATH,
  INVESTIGATIONS_SEVERITY_BUCKETS_PATH,
  INVESTIGATIONS_SEVERITY_COUNTS_PATH,
  INVESTIGATIONS_IMPACTED_ENTITIES_PATH,
  PUBLIC_HEADERS,
  cleanupSubjects,
  deleteConversations,
  expectCreated,
  seedInvestigation,
  seedSubject,
} from '../../fixtures';

interface InvestigationSummaryBody {
  id: string;
  title: string;
  metadata: { status: string; severity?: string; summary?: string };
  in_progress: boolean;
  subjects: Array<{ type: string; id: string; summary?: string }>;
  impact?: { entities: Array<{ id: string; name?: string }> };
}

interface SeverityCounts {
  low: number;
  medium: number;
  high: number;
  critical: number;
}

interface BucketsBody {
  buckets: Array<{ start: string; counts: SeverityCounts }>;
}

const HOUR_MS = 3600 * 1000;

interface ListBody {
  results: InvestigationSummaryBody[];
  pagination: { total: number; page: number; per_page: number };
}

// Unique per run so other suites' investigations never match the filters.
const RUN = `scout-query-${Date.now()}`;

apiTest.describe(
  'GET /internal/investigations/investigations — investigation query API',
  { tag: [...tags.stateful.classic] },
  () => {
    let cookieHeader: Record<string, string>;
    let highId: string;
    let lowId: string;
    let closedId: string;
    let escalationId: string;

    apiTest.beforeAll(async ({ samlAuth, apiClient, esClient }) => {
      ({ cookieHeader } = await samlAuth.asInteractiveUser('admin'));

      highId = await seedInvestigation(apiClient, cookieHeader, {
        title: `${RUN} checkout latency`,
        metadata: { status: 'open', severity: 'high', summary: `${RUN} checkout is slow` },
        impactEntities: [{ id: `${RUN}-checkout`, name: `${RUN}-checkout-service` }],
      });
      lowId = await seedInvestigation(apiClient, cookieHeader, {
        title: `${RUN} cart errors`,
        metadata: { status: 'open', severity: 'low', summary: `${RUN} cart errors` },
        impactEntities: [{ id: `${RUN}-cart` }],
      });
      closedId = await seedInvestigation(apiClient, cookieHeader, {
        title: `${RUN} closed`,
        metadata: { status: 'closed', severity: 'critical', summary: `${RUN} resolved` },
        impactEntities: [{ id: `${RUN}-checkout` }],
      });

      // Subjects have no HTTP write route; seed them into the index (see `subject_index.ts`).
      await seedSubject(esClient, {
        conversationId: highId,
        type: 'alert',
        id: `${RUN}-alert-1`,
        summary: 'High latency',
      });
      await seedSubject(esClient, {
        conversationId: highId,
        type: 'manual',
        id: `${RUN}-question-1`,
        summary: 'Why is checkout slow?',
      });
      await seedSubject(esClient, { conversationId: lowId, type: 'alert', id: `${RUN}-alert-2` });
      await seedSubject(esClient, {
        conversationId: closedId,
        type: 'alert',
        id: `${RUN}-alert-1`,
      });

      const escalation = await apiClient.post(AB_CONVERSATIONS_PATH, {
        headers: { ...PUBLIC_HEADERS, ...cookieHeader },
        body: {
          title: `${RUN} escalation`,
          template_id: 'escalation',
          access_control: { access_mode: 'public' },
          metadata: { status: 'open' },
        },
        responseType: 'json',
      });
      escalationId = expectCreated(escalation, 'escalation');
    });

    apiTest.afterAll(async ({ apiClient, esClient }) => {
      await cleanupSubjects(esClient, [highId, lowId, closedId]);
      await deleteConversations(apiClient, [highId, lowId, closedId, escalationId], cookieHeader);
    });

    const list = async (apiClient: ApiClientFixture, query: string) =>
      apiClient.get(`${INVESTIGATIONS_PATH}?${query}`, {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

    apiTest('GET by id joins metadata, subjects, and impact', async ({ apiClient }) => {
      const response = await apiClient.get(INVESTIGATION_BY_ID_PATH(highId), {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toMatchObject({
        id: highId,
        title: `${RUN} checkout latency`,
        metadata: { status: 'open', severity: 'high', summary: `${RUN} checkout is slow` },
        in_progress: false,
        proposals: [],
        impact: {
          entities: [{ id: `${RUN}-checkout`, name: `${RUN}-checkout-service` }],
        },
      });
      expect(
        (response.body as InvestigationSummaryBody).subjects.map(({ type, id }) => `${type}:${id}`)
      ).toStrictEqual([`alert:${RUN}-alert-1`, `manual:${RUN}-question-1`]);
    });

    apiTest(
      'GET by id returns 404 for a conversation that is not an investigation',
      async ({ apiClient }) => {
        const response = await apiClient.get(INVESTIGATION_BY_ID_PATH(escalationId), {
          headers: { ...INTERNAL_HEADERS, ...cookieHeader },
          responseType: 'json',
        });

        expect(response).toHaveStatusCode(404);
      }
    );

    apiTest('GET by id returns 404 for an unknown id', async ({ apiClient }) => {
      const response = await apiClient.get(INVESTIGATION_BY_ID_PATH(`${RUN}-missing`), {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(404);
    });

    apiTest('filters by subject id, open and closed alike', async ({ apiClient }) => {
      const response = await list(apiClient, `subject_id=${RUN}-alert-1`);

      expect(response).toHaveStatusCode(200);
      const ids = (response.body as ListBody).results.map(({ id }) => id);
      expect(ids.sort()).toStrictEqual([highId, closedId].sort());
    });

    apiTest('finds the open investigation holding a subject', async ({ apiClient }) => {
      const response = await list(
        apiClient,
        `subject_type=alert&subject_id=${RUN}-alert-1&status=open&sort_field=updated_at`
      );

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).toStrictEqual([highId]);
    });

    apiTest('filters by subject type and id together', async ({ apiClient }) => {
      const response = await list(
        apiClient,
        `subject_type=manual&subject_id=${RUN}-question-1&subject_id=${RUN}-alert-2`
      );

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).toStrictEqual([highId]);
    });

    apiTest('intersects subject and entity filters', async ({ apiClient }) => {
      const response = await list(
        apiClient,
        `subject_id=${RUN}-alert-1&subject_id=${RUN}-alert-2&entity=${RUN}-cart`
      );

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).toStrictEqual([lowId]);
    });

    apiTest('filters by impacted entity, open and closed alike', async ({ apiClient }) => {
      const response = await list(apiClient, `entity=${RUN}-checkout`);

      expect(response).toHaveStatusCode(200);
      const ids = (response.body as ListBody).results.map(({ id }) => id);
      expect(ids.sort()).toStrictEqual([highId, closedId].sort());
    });

    apiTest('filters by impacted entity and status together', async ({ apiClient }) => {
      const response = await list(apiClient, `entity=${RUN}-checkout&status=open`);

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).toStrictEqual([highId]);
    });

    apiTest('filters by impacted entity id or name', async ({ apiClient }) => {
      const byId = await list(apiClient, `entity=${RUN}-cart`);
      expect(byId).toHaveStatusCode(200);
      expect((byId.body as ListBody).results.map(({ id }) => id)).toStrictEqual([lowId]);

      const byName = await list(apiClient, `entity=${RUN}-checkout-service`);
      expect(byName).toHaveStatusCode(200);
      expect((byName.body as ListBody).results.map(({ id }) => id)).toStrictEqual([highId]);
    });

    apiTest('matches any of several impacted entities', async ({ apiClient }) => {
      const response = await list(
        apiClient,
        `entity=${RUN}-cart&entity=${RUN}-checkout-service&sort_field=title&sort_order=asc`
      );

      expect(response).toHaveStatusCode(200);
      const { results }: ListBody = response.body;
      expect(results.map(({ id }) => id)).toStrictEqual([lowId, highId]);
    });

    apiTest('filters by severity and free text, sorted by severity', async ({ apiClient }) => {
      const response = await list(
        apiClient,
        `query=${RUN}&severity=low&severity=critical&sort_field=severity&sort_order=desc`
      );

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).toStrictEqual([
        closedId,
        lowId,
      ]);
    });

    apiTest(
      'in_progress=false includes idle investigations; true excludes them',
      async ({ apiClient }) => {
        const idle = await list(apiClient, `query=${RUN}&in_progress=false`);
        expect(idle).toHaveStatusCode(200);
        expect((idle.body as ListBody).results.map(({ id }) => id).sort()).toStrictEqual(
          [highId, lowId, closedId].sort()
        );
        expect((idle.body as ListBody).results.every(({ in_progress: busy }) => !busy)).toBe(true);

        const busy = await list(apiClient, `query=${RUN}&in_progress=true`);
        expect(busy).toHaveStatusCode(200);
        expect((busy.body as ListBody).results).toStrictEqual([]);
      }
    );

    apiTest('pages a filtered list and reports the total', async ({ apiClient }) => {
      const first = await list(apiClient, `query=${RUN}&per_page=2&page=1&sort_field=created_at`);
      const second = await list(apiClient, `query=${RUN}&per_page=2&page=2&sort_field=created_at`);

      expect(first).toHaveStatusCode(200);
      expect(second).toHaveStatusCode(200);
      const firstBody = first.body as ListBody;
      const secondBody = second.body as ListBody;
      expect(firstBody.pagination).toStrictEqual({ total: 3, page: 1, per_page: 2 });
      expect(firstBody.results).toHaveLength(2);
      expect(secondBody.results).toHaveLength(1);
      const all = [...firstBody.results, ...secondBody.results].map(({ id }) => id);
      expect(new Set(all).size).toBe(3);
      // Newest first by default.
      expect(firstBody.results[0].id).toBe(closedId);
    });

    apiTest('filters by status on the conversation search path', async ({ apiClient }) => {
      // No subject or entity filter, so candidates come from the Agent Builder search filter.
      const open = await list(apiClient, `query=${RUN}&status=open`);
      expect(open).toHaveStatusCode(200);
      expect((open.body as ListBody).results.map(({ id }) => id).sort()).toStrictEqual(
        [highId, lowId].sort()
      );

      const closed = await list(apiClient, `query=${RUN}&status=closed`);
      expect(closed).toHaveStatusCode(200);
      expect((closed.body as ListBody).results.map(({ id }) => id)).toStrictEqual([closedId]);
    });

    apiTest('filters by creation date', async ({ apiClient }) => {
      const low = await apiClient.get(INVESTIGATION_BY_ID_PATH(lowId), {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
      const lowCreatedAt = (low.body as { created_at: string }).created_at;

      const after = await list(
        apiClient,
        `query=${RUN}&created_after=${encodeURIComponent(lowCreatedAt)}`
      );
      expect(after).toHaveStatusCode(200);
      expect((after.body as ListBody).results.map(({ id }) => id).sort()).toStrictEqual(
        [lowId, closedId].sort()
      );

      const before = await list(
        apiClient,
        `query=${RUN}&created_before=${encodeURIComponent(lowCreatedAt)}`
      );
      expect(before).toHaveStatusCode(200);
      expect((before.body as ListBody).results.map(({ id }) => id).sort()).toStrictEqual(
        [highId, lowId].sort()
      );
    });

    apiTest('never returns conversations on another template', async ({ apiClient }) => {
      const response = await list(apiClient, `query=${RUN}&per_page=100`);

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id)).not.toContain(escalationId);
    });

    apiTest('counts the filtered investigations per severity', async ({ apiClient }) => {
      const response = await apiClient.get(`${INVESTIGATIONS_SEVERITY_COUNTS_PATH}?query=${RUN}`, {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body).toStrictEqual({ low: 1, medium: 0, high: 1, critical: 1 });
    });

    const severityBuckets = async (apiClient: ApiClientFixture, query: string, hours = 3) => {
      const now = Date.now();
      const range = `created_after=${new Date(now - (hours - 1) * HOUR_MS).toISOString()}&created_before=${new Date(now + HOUR_MS).toISOString()}`;
      return apiClient.get(
        `${INVESTIGATIONS_SEVERITY_BUCKETS_PATH}?${range}&bucket_size_seconds=3600&${query}`,
        { headers: { ...INTERNAL_HEADERS, ...cookieHeader }, responseType: 'json' }
      );
    };

    const sumCounts = ({ buckets }: BucketsBody): SeverityCounts =>
      buckets.reduce(
        (sum, { counts }) => ({
          low: sum.low + counts.low,
          medium: sum.medium + counts.medium,
          high: sum.high + counts.high,
          critical: sum.critical + counts.critical,
        }),
        { low: 0, medium: 0, high: 0, critical: 0 }
      );

    apiTest(
      'counts the filtered investigations per time bucket and severity',
      async ({ apiClient }) => {
        const response = await severityBuckets(apiClient, `query=${RUN}`);

        expect(response).toHaveStatusCode(200);
        expect(response.body.buckets).toHaveLength(3);
        expect(sumCounts(response.body)).toStrictEqual({ low: 1, medium: 0, high: 1, critical: 1 });

        const open = await severityBuckets(apiClient, `query=${RUN}&status=open`);
        expect(sumCounts(open.body)).toStrictEqual({
          low: 1,
          medium: 0,
          high: 1,
          critical: 0,
        });
      }
    );

    apiTest('returns 400 for a range of more than 200 buckets', async ({ apiClient }) => {
      const response = await severityBuckets(apiClient, `query=${RUN}`, 201);

      expect(response).toHaveStatusCode(400);
    });

    const impactedEntities = async (apiClient: ApiClientFixture, query: string) => {
      const now = Date.now();
      const range = `created_after=${new Date(now - HOUR_MS).toISOString()}&created_before=${new Date(now + HOUR_MS).toISOString()}`;
      return apiClient.get(`${INVESTIGATIONS_IMPACTED_ENTITIES_PATH}?${range}&${query}`, {
        headers: { ...INTERNAL_HEADERS, ...cookieHeader },
        responseType: 'json',
      });
    };

    apiTest(
      'counts the investigations that list each impacted entity name',
      async ({ apiClient }) => {
        const query = `${RUN}-entities`;
        const shared = `${RUN}-entities-shared`;
        const ids = await Promise.all([
          seedInvestigation(apiClient, cookieHeader, {
            title: `${query} open`,
            metadata: { status: 'open' },
            impactEntities: [
              { id: `${RUN}-entities-a`, name: shared },
              { id: `${RUN}-entities-b`, name: shared },
            ],
          }),
          seedInvestigation(apiClient, cookieHeader, {
            title: `${query} closed`,
            metadata: { status: 'closed', severity: 'low' },
            impactEntities: [{ id: `${RUN}-entities-c`, name: shared }],
          }),
        ]);
        try {
          const all = await impactedEntities(apiClient, `query=${query}`);
          expect(all).toHaveStatusCode(200);
          expect(all.body).toStrictEqual({
            entities: [{ name: shared, count: 2 }],
            truncated: false,
          });

          const open = await impactedEntities(apiClient, `query=${query}&status=open`);
          expect(open).toHaveStatusCode(200);
          expect(open.body.entities).toStrictEqual([{ name: shared, count: 1 }]);
        } finally {
          await deleteConversations(apiClient, ids, cookieHeader);
        }
      }
    );

    apiTest('returns 400 for impacted entities without created_before', async ({ apiClient }) => {
      const response = await apiClient.get(
        `${INVESTIGATIONS_IMPACTED_ENTITIES_PATH}?created_after=${new Date().toISOString()}`,
        { headers: { ...INTERNAL_HEADERS, ...cookieHeader }, responseType: 'json' }
      );

      expect(response).toHaveStatusCode(400);
    });

    apiTest('reads the requested ids', async ({ apiClient }) => {
      const response = await list(apiClient, `id=${highId}&id=${lowId}&per_page=100`);

      expect(response).toHaveStatusCode(200);
      expect((response.body as ListBody).results.map(({ id }) => id).sort()).toStrictEqual(
        [highId, lowId].sort()
      );
    });

    apiTest(
      'matches investigations without a severity for severity=none',
      async ({ apiClient }) => {
        const unratedId = await seedInvestigation(apiClient, cookieHeader, {
          title: `${RUN}-unrated question`,
          metadata: { status: 'open', summary: `${RUN}-unrated summary` },
          impactEntities: [{ id: `${RUN}-unrated-entity` }],
        });
        try {
          const unrated = await list(apiClient, `query=${RUN}-unrated&severity=none`);
          expect(unrated).toHaveStatusCode(200);
          expect((unrated.body as ListBody).results.map(({ id }) => id)).toStrictEqual([unratedId]);

          const rated = await list(apiClient, `query=${RUN}&severity=none&per_page=100`);
          expect((rated.body as ListBody).results.map(({ id }) => id)).toStrictEqual([unratedId]);
        } finally {
          await deleteConversations(apiClient, [unratedId], cookieHeader);
        }
      }
    );

    apiTest('filters by assignee and sorts by title', async ({ apiClient }) => {
      const query = `${RUN}-assigned`;
      const [alphaId, betaId, charlieId] = await Promise.all(
        ['Alpha', 'beta', 'Charlie'].map((name) =>
          seedInvestigation(apiClient, cookieHeader, { title: `${query} ${name}` })
        )
      );
      const assign = async (id: string, assignees: string[]) => {
        const response = await apiClient.put(INVESTIGATION_ASSIGNEES_PATH(id), {
          headers: { ...INTERNAL_HEADERS, ...cookieHeader },
          body: { assignees },
          responseType: 'json',
        });
        expect(response).toHaveStatusCode(200);
      };
      const listIds = async (params: string) => {
        const response = await list(apiClient, `query=${query}&${params}`);
        expect(response).toHaveStatusCode(200);
        const { results }: ListBody = response.body;
        return results.map(({ id }) => id);
      };
      try {
        await assign(alphaId, [`${RUN}-user-a`]);
        await assign(betaId, [`${RUN}-user-b`]);

        const assignedToAIds = await listIds(`assignee=${RUN}-user-a`);
        expect(assignedToAIds).toStrictEqual([alphaId]);
        const unassignedIds = await listIds('assignee=none');
        expect(unassignedIds).toStrictEqual([charlieId]);
        const assignedToAOrBIds = await listIds(
          `assignee=${RUN}-user-a&assignee=${RUN}-user-b&sort_field=title`
        );
        expect(assignedToAOrBIds).toStrictEqual([betaId, alphaId]);
        const ascendingIds = await listIds('sort_field=title&sort_order=asc');
        expect(ascendingIds).toStrictEqual([alphaId, betaId, charlieId]);
        const descendingIds = await listIds('sort_field=title&sort_order=desc');
        expect(descendingIds).toStrictEqual([charlieId, betaId, alphaId]);

        await assign(betaId, []);
        const unassignedAfterClearIds = await listIds(
          'assignee=none&sort_field=title&sort_order=asc'
        );
        expect(unassignedAfterClearIds).toStrictEqual([betaId, charlieId]);
      } finally {
        await deleteConversations(apiClient, [alphaId, betaId, charlieId], cookieHeader);
      }
    });

    apiTest('returns 400 for an out-of-range page size', async ({ apiClient }) => {
      const response = await list(apiClient, 'per_page=101');

      expect(response).toHaveStatusCode(400);
    });
  }
);
