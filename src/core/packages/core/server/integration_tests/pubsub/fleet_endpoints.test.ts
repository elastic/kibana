/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { Client } from '@elastic/elasticsearch';
import type { TestElasticsearchUtils } from '@kbn/core-test-helpers-kbn-server';
import { createTestServers } from '@kbn/core-test-helpers-kbn-server';
import { probeFleetEndpointsOnBothIndexKinds } from '@kbn/core-pubsub-server-internal';
import { kibanaServerTestUser } from '@kbn/test';

describe('Fleet checkpoint endpoints for the durable event bus, on a basic license', () => {
  let esServer: TestElasticsearchUtils;
  let kibanaSystemClient: Client;

  beforeAll(async () => {
    const { startES } = createTestServers({
      adjustTimeout: (t: number) => jest.setTimeout(t),
      settings: { es: { license: 'basic' } },
    });
    esServer = await startES();
    // Kibana's own client sends this origin, which system indices require.
    kibanaSystemClient = new Client({
      node: esServer.hosts[0],
      auth: kibanaServerTestUser,
      headers: { 'x-elastic-product-origin': 'kibana' },
    });
  });

  afterAll(async () => {
    await kibanaSystemClient?.close();
    await esServer?.stop();
  });

  it('lets kibana_system wake up on new writes and read them all, in order, on both index kinds', async () => {
    const { regularIndex, systemIndex } =
      await probeFleetEndpointsOnBothIndexKinds(kibanaSystemClient);

    expect(regularIndex.steps.filter(({ ok }) => !ok)).toEqual([]);
    expect(systemIndex.steps.filter(({ ok }) => !ok)).toEqual([]);
  });
});
