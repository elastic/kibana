/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { tags } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';
import { apiTest } from '../../fixtures';

const ALERTING_HEADERS = {
  'kbn-xsrf': 'scout',
  'x-elastic-internal-origin': 'kibana',
  'Content-Type': 'application/json;charset=UTF-8',
} as const;

const EXPECTED_APM_TEMPLATE_IDS = [
  'apm-adaptive-latency',
  'apm-dependency-failure-rate',
  'apm-dependency-latency',
  'apm-error-count',
  'apm-failed-transaction-rate',
  'apm-latency',
];

const SPACE_ID = `apm-rule-templates-${randomUUID()}`;
const TEMPLATE_API_BASE = `/s/${SPACE_ID}/internal/alerting/v2/rule_templates`;
const RULES_API_BASE = `/s/${SPACE_ID}/api/alerting/v2/rules`;

apiTest.describe(
  'APM rule templates provider API',
  { tag: [...tags.stateful.classic, ...tags.serverless.observability.complete] },
  () => {
    let adminHeaders: Record<string, string>;
    const createdRuleIds: string[] = [];

    apiTest.beforeAll(async ({ apiServices, samlAuth }) => {
      await apiServices.spaces.create({ id: SPACE_ID });
      const { cookieHeader } = await samlAuth.asInteractiveUser('admin');
      adminHeaders = { ...ALERTING_HEADERS, ...cookieHeader };
    });

    apiTest.afterAll(async ({ apiClient, apiServices }) => {
      try {
        for (const id of createdRuleIds) {
          await apiClient.delete(`${RULES_API_BASE}/${encodeURIComponent(id)}`, {
            headers: adminHeaders,
          });
        }
      } finally {
        await apiServices.spaces.delete(SPACE_ID);
      }
    });

    apiTest('exposes all six APM rule templates and the apm tag', async ({ apiClient }) => {
      const listResponse = await apiClient.get(`${TEMPLATE_API_BASE}?tags=apm&per_page=100`, {
        headers: adminHeaders,
      });
      expect(listResponse).toHaveStatusCode(200);
      const ids = (listResponse.body.items as Array<{ id: string }>).map(({ id }) => id).sort();
      expect(ids).toStrictEqual(EXPECTED_APM_TEMPLATE_IDS);

      const tagsResponse = await apiClient.get(`${TEMPLATE_API_BASE}/tags?search=apm`, {
        headers: adminHeaders,
      });
      expect(tagsResponse).toHaveStatusCode(200);
      expect(tagsResponse.body.tags).toContain('apm');
    });

    apiTest(
      'retrieves an APM template by id and installs a rule that increments rule_count',
      async ({ apiClient }) => {
        const getResponse = await apiClient.get(`${TEMPLATE_API_BASE}/apm-latency`, {
          headers: adminHeaders,
        });
        expect(getResponse).toHaveStatusCode(200);
        expect(getResponse.body).toMatchObject({ id: 'apm-latency', engine: 'v2' });
        expect(getResponse.body.rule.query.base).toContain('SET unmapped_fields = "nullify";');

        const installResponse = await apiClient.post(`${TEMPLATE_API_BASE}/apm-latency/_install`, {
          headers: adminHeaders,
          body: {
            ...getResponse.body.rule,
            enabled: false,
            metadata: {
              ...getResponse.body.rule.metadata,
              name: 'Installed APM latency rule',
            },
          },
        });
        expect(installResponse).toHaveStatusCode(201);
        createdRuleIds.push(installResponse.body.id);

        const listResponse = await apiClient.get(`${TEMPLATE_API_BASE}?tags=apm&per_page=100`, {
          headers: adminHeaders,
        });
        expect(listResponse).toHaveStatusCode(200);
        const latency = (listResponse.body.items as Array<{ id: string; rule_count: number }>).find(
          ({ id }) => id === 'apm-latency'
        );
        expect(latency?.rule_count).toBe(1);
      }
    );
  }
);
