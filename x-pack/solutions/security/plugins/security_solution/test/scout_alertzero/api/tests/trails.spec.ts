/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ALERTZERO_TRAILS_SUMMARY_URL,
  ALERTZERO_TRAILS_URL,
  buildTrailAlertUrl,
  buildTrailBatchUrl,
  TRAIL_RANGES,
  type TrailListResponse,
  type TrailResolution,
  type TrailSummary,
} from '@kbn/alertzero-common';
import type { ApiClientFixture, KibanaRole, SamlAuth } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import {
  ALERTZERO_READ_NO_PROPOSALS_ROLE,
  apiTest,
  enableAlertZeroInSpace,
  runCleanupSteps,
  SECURITY_READ_ONLY_ROLE,
  spaceUrl,
  tags,
  TRAILS_READER_ROLE,
  withHuntHeaders,
} from '../fixtures';

const RUN = Date.now();
// A fresh space has no alerts index and no batch runs, so every answer below is deterministic
// whatever other suites left in the default space.
const SPACE = `trails-${RUN}`;
const UNKNOWN_ID = `scout-unknown-${RUN}`;
const OVER_LONG_ID = 'x'.repeat(129);
const MAX_LENGTH_ID = 'x'.repeat(128);

interface ErrorBody {
  message?: string;
}

/**
 * Core route authz names the missing Kibana privilege in its 403 body. Asserting on it keeps a
 * 403 from the AlertZero subscription gate or a handler from passing as authz.
 */
const missingPrivilegeMessages = (responses: Array<{ body: unknown }>): string[] =>
  responses.map(({ body }) => (body as ErrorBody).message ?? '');

type TrailQuery = Record<string, string | number>;

/**
 * Request headers for a user holding `role`. Scout backs every custom role of a worker with one
 * user, so a role is applied right before its requests, never once up front for several roles.
 */
const asRole = async (samlAuth: SamlAuth, role: KibanaRole): Promise<Record<string, string>> => {
  const { cookieHeader } = await samlAuth.asInteractiveUser(role);
  return withHuntHeaders(cookieHeader);
};

/** GET a trails route in the suite's space; `query` becomes the query string. */
const getTrails = (
  apiClient: ApiClientFixture,
  headers: Record<string, string>,
  path: string,
  query: TrailQuery = {}
) => {
  const queryString = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)])
  ).toString();
  const url = spaceUrl(path, SPACE);
  return apiClient.get(queryString ? `${url}?${queryString}` : url, {
    headers,
    responseType: 'json',
  });
};

/**
 * The four alert triage trail routes against a live Kibana and Elasticsearch: request
 * validation, route authorization and the shape of an empty or unknown result. Real batch runs,
 * workflow executions and proposals are not seeded, so the resolved-trail graph is covered by
 * the route and service unit tests.
 */
apiTest.describe('AlertZero trails - routes', { tag: [...tags.stateful.classic] }, () => {
  apiTest.beforeAll(async ({ apiServices, samlAuth, apiClient }) => {
    await apiServices.spaces.create({ id: SPACE, name: SPACE });
    await apiServices.spaces.setSolutionView({ id: SPACE, solution: 'security' });
    const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
    await enableAlertZeroInSpace({
      apiClient,
      headers: withHuntHeaders(cookieHeader),
      spaceId: SPACE,
    });
  });

  apiTest.afterAll(async ({ apiServices }) => {
    await runCleanupSteps([
      { name: `delete space ${SPACE}`, run: () => apiServices.spaces.delete(SPACE) },
    ]);
  });

  apiTest(
    'GET trails rejects a range outside 24h/7d/30d with 400',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_URL, {
        range: '1y',
      });

      expect(response).toHaveStatusCode(400);
      expect((response.body as ErrorBody).message).toContain('[request query.range]');
    }
  );

  apiTest('GET trails rejects perPage 51 with 400', async ({ apiClient, samlAuth }) => {
    const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
    const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_URL, {
      perPage: 51,
    });

    expect(response).toHaveStatusCode(400);
    expect((response.body as ErrorBody).message).toContain('[request query.perPage]');
  });

  for (const page of [0, 201]) {
    apiTest(`GET trails rejects page ${page} with 400`, async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_URL, { page });

      expect(response).toHaveStatusCode(400);
      expect((response.body as ErrorBody).message).toContain('[request query.page]');
    });
  }

  apiTest(
    'GET trails accepts the last page and the largest page size',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_URL, {
        page: 200,
        perPage: 50,
      });

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailListResponse).toStrictEqual({
        items: [],
        total: 0,
        page: 200,
        perPage: 50,
      });
    }
  );

  apiTest(
    'GET trails returns items and total for an authorised user',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_URL);

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailListResponse).toStrictEqual({
        items: [],
        total: 0,
        page: 1,
        perPage: 20,
      });
    }
  );

  for (const range of TRAIL_RANGES) {
    apiTest(
      `GET trails/summary returns the five counters for ${range}`,
      async ({ apiClient, samlAuth }) => {
        const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
        const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_SUMMARY_URL, {
          range,
        });

        expect(response).toHaveStatusCode(200);
        // The fresh space has no alerts index, which counts zero rather than failing.
        const { pendingProposals, ...counters } = response.body as TrailSummary;
        expect(counters).toStrictEqual({
          range,
          unit: 'alerts',
          truePositive: 0,
          falsePositive: 0,
          inconclusive: 0,
          failed: 0,
        });
        expect(Number.isInteger(pendingProposals)).toBe(true);
        expect(pendingProposals).toBeGreaterThanOrEqual(0);
      }
    );
  }

  apiTest(
    'GET trails/summary rejects a range outside 24h/7d/30d with 400',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, ALERTZERO_TRAILS_SUMMARY_URL, {
        range: '1y',
      });

      expect(response).toHaveStatusCode(400);
      expect((response.body as ErrorBody).message).toContain('[request query.range]');
    }
  );

  apiTest(
    'GET trails/alert/{id} for an unknown alert returns kind unavailable not_found',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, buildTrailAlertUrl(UNKNOWN_ID));

      // The space has no alerts index: a missing index and a missing alert both read as not_found.
      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'not_found',
      });
    }
  );

  apiTest(
    'GET trails/batch/{id} for an unknown execution returns kind unavailable not_found',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, buildTrailBatchUrl(UNKNOWN_ID));

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailResolution).toStrictEqual({
        kind: 'unavailable',
        reason: 'not_found',
      });
    }
  );

  apiTest(
    'GET trails/batch/{id} accepts a 128 character id and rejects a 129 character one',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const accepted = await getTrails(apiClient, readerHeaders, buildTrailBatchUrl(MAX_LENGTH_ID));
      const rejected = await getTrails(apiClient, readerHeaders, buildTrailBatchUrl(OVER_LONG_ID));

      expect(accepted).toHaveStatusCode(200);
      expect(rejected).toHaveStatusCode(400);
      expect((rejected.body as ErrorBody).message).toContain('[request params.batch_execution_id]');
    }
  );

  apiTest(
    'GET trails/batch/{id} rejects an over-long focusAlertId with 400',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const response = await getTrails(apiClient, readerHeaders, buildTrailBatchUrl(UNKNOWN_ID), {
        focusAlertId: OVER_LONG_ID,
      });

      expect(response).toHaveStatusCode(400);
      expect((response.body as ErrorBody).message).toContain('[request query.focusAlertId]');
    }
  );

  apiTest(
    'GET trails/alert/{id} accepts a 128 character id and rejects a 129 character one',
    async ({ apiClient, samlAuth }) => {
      const readerHeaders = await asRole(samlAuth, TRAILS_READER_ROLE);
      const accepted = await getTrails(apiClient, readerHeaders, buildTrailAlertUrl(MAX_LENGTH_ID));
      const rejected = await getTrails(apiClient, readerHeaders, buildTrailAlertUrl(OVER_LONG_ID));

      expect(accepted).toHaveStatusCode(200);
      expect(rejected).toHaveStatusCode(400);
      expect((rejected.body as ErrorBody).message).toContain('[request params.alert_id]');
    }
  );

  apiTest(
    'a user without the alertzero read privilege gets 403 on each of the four routes',
    async ({ apiClient, samlAuth }) => {
      const securityOnlyHeaders = await asRole(samlAuth, SECURITY_READ_ONLY_ROLE);
      const urls = [
        ALERTZERO_TRAILS_URL,
        ALERTZERO_TRAILS_SUMMARY_URL,
        buildTrailBatchUrl(UNKNOWN_ID),
        buildTrailAlertUrl(UNKNOWN_ID),
      ];
      const responses = [];
      for (const url of urls) {
        responses.push(await getTrails(apiClient, securityOnlyHeaders, url));
      }

      expect(responses.map(({ statusCode }) => statusCode)).toStrictEqual([403, 403, 403, 403]);
      for (const message of missingPrivilegeMessages(responses)) {
        expect(message).toContain('alertzero_read');
      }
    }
  );

  apiTest(
    'a user with alertzero read but without proposals read gets 200 on the list route',
    async ({ apiClient, samlAuth }) => {
      const noProposalsHeaders = await asRole(samlAuth, ALERTZERO_READ_NO_PROPOSALS_ROLE);
      const response = await getTrails(apiClient, noProposalsHeaders, ALERTZERO_TRAILS_URL);

      expect(response).toHaveStatusCode(200);
      expect(response.body as TrailListResponse).toMatchObject({ page: 1, perPage: 20 });
    }
  );

  apiTest(
    'a user with alertzero read but without proposals read gets 403 on summary, batch and alert',
    async ({ apiClient, samlAuth }) => {
      const noProposalsHeaders = await asRole(samlAuth, ALERTZERO_READ_NO_PROPOSALS_ROLE);
      const urls = [
        ALERTZERO_TRAILS_SUMMARY_URL,
        buildTrailBatchUrl(UNKNOWN_ID),
        buildTrailAlertUrl(UNKNOWN_ID),
      ];
      const responses = [];
      for (const url of urls) {
        responses.push(await getTrails(apiClient, noProposalsHeaders, url));
      }

      expect(responses.map(({ statusCode }) => statusCode)).toStrictEqual([403, 403, 403]);
      for (const message of missingPrivilegeMessages(responses)) {
        expect(message).toContain('read_proposals');
      }
    }
  );
});
