/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { TestServerlessESUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServerlessInstances } from '@kbn/core-test-helpers-kbn-server';
import { probeFleetEndpointsOnBothIndexKinds } from '@kbn/core-pubsub-server-internal';

describe('Fleet checkpoint endpoints for the durable event bus, on serverless ES', () => {
  let serverlessES: TestServerlessESUtils;

  beforeAll(async () => {
    const { startES } = createTestServerlessInstances({
      adjustTimeout: jest.setTimeout,
    });
    serverlessES = await startES();
  });

  afterAll(async () => {
    await serverlessES?.stop();
  });

  it('wakes up on new writes and reads them all, in order, on both index kinds', async () => {
    const client = serverlessES
      .getClient()
      .child({ headers: { 'x-elastic-product-origin': 'kibana' } });
    const { regularIndex, systemIndex } = await probeFleetEndpointsOnBothIndexKinds(client);

    expect(regularIndex.steps.filter(({ ok }) => !ok)).toEqual([]);
    expect(systemIndex.steps.filter(({ ok }) => !ok)).toEqual([]);
  });
});
