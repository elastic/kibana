/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { promisify } from 'util';
import { deflate } from 'zlib';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Artifact } from '@kbn/fleet-plugin/server';
import { bulkCreateApmSourceMaps } from './bulk_create_apm_source_maps';

const doDeflate = promisify(deflate);

describe('bulkCreateApmSourceMaps', () => {
  it('does not apply the list route size cap to stored artifacts', async () => {
    const body = {
      serviceName: 'service_name',
      serviceVersion: '1.0.0',
      bundleFilepath: 'http://localhost:3000/main.js',
      sourceMap: { version: 3, sources: [], mappings: 'a'.repeat(2048) },
    };
    const artifact = {
      id: 'artifact-id',
      created: '2024-01-01T00:00:00.000Z',
      body: (await doDeflate(JSON.stringify(body))).toString('base64'),
    } as Artifact;
    const bulk = jest.fn().mockResolvedValue({ items: [] });

    await bulkCreateApmSourceMaps({
      artifacts: [artifact],
      internalESClient: { bulk } as unknown as ElasticsearchClient,
    });

    expect(bulk).toHaveBeenCalledTimes(1);
  });
});
