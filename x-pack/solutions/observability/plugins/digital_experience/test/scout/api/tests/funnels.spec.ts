/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, type ApiClientFixture } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import type { ApplicationFunnelResponse, FunnelDefinition } from '../../../../common/funnels';
import {
  deleteFunnelData,
  FUNNEL_APP,
  FUNNEL_CHECKOUT_STEPS,
  FUNNEL_EXPECTED,
  ingestFunnelData,
} from '../../common/fixtures/funnel_data';
import { testData } from '../fixtures';
import { DIGITAL_EXPERIENCE_TAGS } from '../../tags';
import { FLAG_ON_OVERRIDE, FLAG_RESET_OVERRIDE } from '../../feature_flag';

const { COMMON_HEADERS } = testData;

const HOUR_MS = 3_600_000;

const FUNNEL_PATH = `internal/digital_experience/applications/${FUNNEL_APP}/funnels/results`;

const CHECKOUT: FunnelDefinition['steps'] = [
  {
    id: 'cart',
    matches: [{ step: { type: 'page', key: FUNNEL_CHECKOUT_STEPS.page }, mode: 'is' }],
  },
  {
    id: 'checkout',
    matches: [{ step: { type: 'click', key: FUNNEL_CHECKOUT_STEPS.click }, mode: 'is' }],
  },
  {
    id: 'paid',
    matches: [{ step: { type: 'action', key: FUNNEL_CHECKOUT_STEPS.action }, mode: 'is' }],
  },
];

apiTest.describe('Digital Experience funnel API', { tag: DIGITAL_EXPERIENCE_TAGS }, () => {
  let adminHeaders: Record<string, string>;
  let query: URLSearchParams;

  apiTest.beforeAll(async ({ apiServices, esClient, samlAuth }) => {
    await apiServices.core.settings(FLAG_ON_OVERRIDE);
    adminHeaders = {
      ...COMMON_HEADERS,
      ...(await samlAuth.asInteractiveUser('admin')).cookieHeader,
    };
    const startMs = Date.now() - 3 * HOUR_MS;
    await ingestFunnelData(esClient, startMs);
    query = new URLSearchParams({
      start: new Date(startMs - HOUR_MS).toISOString(),
      end: new Date().toISOString(),
    });
  });

  apiTest.afterAll(async ({ apiServices, esClient }) => {
    await deleteFunnelData(esClient);
    await apiServices.core.settings(FLAG_RESET_OVERRIDE);
  });

  const run =
    (apiClient: ApiClientFixture) =>
    (body: Partial<FunnelDefinition> & { maxIdentities?: number }) =>
      apiClient.post(`${FUNNEL_PATH}?${query}`, {
        headers: adminHeaders,
        responseType: 'json',
        body: { steps: CHECKOUT, ...body },
      });

  const reached = (response: { body: unknown }): number[] =>
    (response.body as ApplicationFunnelResponse).steps.map((step) => step.reached);

  apiTest('counts a checkout funnel by session', async ({ apiClient }) => {
    const response = await run(apiClient)({
      countBy: { type: 'session' },
      scope: 'withinSession',
    });

    expect(response).toHaveStatusCode(200);
    expect(reached(response)).toStrictEqual([...FUNNEL_EXPECTED.bySession]);
  });

  apiTest(
    'counts a person once however many sessions their steps are in',
    async ({ apiClient }) => {
      const withinSession = await run(apiClient)({
        countBy: { type: 'user' },
        scope: 'withinSession',
      });
      const acrossSessions = await run(apiClient)({
        countBy: { type: 'user' },
        scope: 'acrossSessions',
      });

      expect(reached(withinSession)).toStrictEqual([...FUNNEL_EXPECTED.byUserWithinSession]);
      expect(reached(acrossSessions)).toStrictEqual([...FUNNEL_EXPECTED.byUserAcrossSessions]);
      expect((acrossSessions.body as ApplicationFunnelResponse).identifiedShare).toBeCloseTo(
        FUNNEL_EXPECTED.identifiedShare
      );
    }
  );

  apiTest(
    'reads every event when there are no more identities than it allows',
    async ({ apiClient }) => {
      const response = await run(apiClient)({ countBy: { type: 'user' }, maxIdentities: 1000 });

      expect((response.body as ApplicationFunnelResponse).sampling).toStrictEqual({
        rate: 1,
        sampled: false,
        key: 'identity',
      });
    }
  );

  apiTest(
    'refuses what is reserved but not built, and an unbounded read',
    async ({ apiClient }) => {
      const reserved = await run(apiClient)({
        holdConstant: 'attributes.elastic.attributes.account',
      });
      const unbounded = await run(apiClient)({ maxIdentities: 1e9 });

      expect(reserved).toHaveStatusCode(400);
      expect(unbounded).toHaveStatusCode(400);
    }
  );
});
