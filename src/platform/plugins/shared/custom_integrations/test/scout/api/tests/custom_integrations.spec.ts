/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { apiTest, tags } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

interface CustomIntegration {
  id: string;
  categories: string[];
  eprOverlap?: string;
}

const COMMON_HEADERS = {
  'kbn-xsrf': 'kibana',
  'x-elastic-internal-origin': 'kibana',
};

apiTest.describe('Custom integrations', { tag: tags.stateful.classic }, () => {
  let cookieHeader: Record<string, string>;

  apiTest.beforeAll(async ({ samlAuth }) => {
    ({ cookieHeader } = await samlAuth.asInteractiveUser('viewer'));
  });

  apiTest('returns the integrations that can be appended', async ({ apiClient }) => {
    const response = await apiClient.get('internal/customIntegrations/appendCustomIntegrations', {
      headers: { ...COMMON_HEADERS, ...cookieHeader },
    });

    expect(response).toHaveStatusCode(200);
    const integrations: CustomIntegration[] = response.body;

    // Other plugins register these at runtime, so the total is not asserted: it changes whenever one of them does.
    expect(integrations.find(({ id }) => id === 'sample_data_all')).toMatchObject({
      type: 'ui_link',
      shipper: 'sample_data',
      categories: ['custom'],
    });
    const notAppendable = integrations.filter(
      ({ categories, eprOverlap }) => categories.length === 0 || eprOverlap
    );
    expect(notAppendable.map(({ id }) => id)).toStrictEqual([]);
  });

  apiTest('returns the integrations that replace EPR packages', async ({ apiClient }) => {
    const response = await apiClient.get(
      'internal/customIntegrations/replacementCustomIntegrations',
      { headers: { ...COMMON_HEADERS, ...cookieHeader } }
    );

    expect(response).toHaveStatusCode(200);
    const integrations: CustomIntegration[] = response.body;

    // The beats tutorials that `home` registers, matched by the EPR package they overlap with.
    expect(integrations.find(({ eprOverlap }) => eprOverlap === 'nginx')).toMatchObject({
      type: 'ui_link',
      shipper: 'beats',
    });
    const notReplacement = integrations.filter(
      ({ categories, eprOverlap }) => categories.length === 0 || !eprOverlap
    );
    expect(notReplacement.map(({ id }) => id)).toStrictEqual([]);
  });
});
