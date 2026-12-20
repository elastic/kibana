/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createOverviewClusterClient } from './overview_cluster';

// Base64 of "us-east-1.aws.found.io$elasticsearch-id$kibana-id"
const CLOUD_ID = `deployment:${Buffer.from('us-east-1.aws.found.io$elasticsearch-id$kibana-id').toString('base64')}`;

describe('createOverviewClusterClient', () => {
  it('posts the query and its parameters to the cluster the Cloud ID names, with the key', async () => {
    const fetchImplementation = jest.fn(
      async () => new Response(JSON.stringify({ columns: [], values: [] }), { status: 200 })
    ) as unknown as typeof fetch;
    const run = createOverviewClusterClient({
      cloudId: CLOUD_ID,
      apiKey: 'the-key',
      fetchImplementation,
    });

    await expect(run('FROM x', [{ a: '1' }])).resolves.toEqual({ columns: [], values: [] });

    const [url, init] = (fetchImplementation as jest.Mock).mock.calls[0];
    expect(url).toBe('https://elasticsearch-id.us-east-1.aws.found.io/_query');
    expect(init.method).toBe('POST');
    expect(init.headers.authorization).toBe('ApiKey the-key');
    expect(JSON.parse(init.body)).toEqual({ query: 'FROM x', params: [{ a: '1' }] });
  });

  it('fails with the status and the start of the answer, never the key', async () => {
    const fetchImplementation = jest.fn(
      async () => new Response('x'.repeat(1000), { status: 403 })
    ) as unknown as typeof fetch;
    const run = createOverviewClusterClient({
      cloudId: CLOUD_ID,
      apiKey: 'the-key',
      fetchImplementation,
    });

    const error = await run('FROM x', []).catch((caught: Error) => caught);
    expect((error as Error).message).toMatch(/failed with 403: x{300}$/);
    expect((error as Error).message).not.toContain('the-key');
  });

  it('rejects something that is not a Cloud ID', () => {
    expect(() => createOverviewClusterClient({ cloudId: 'nonsense', apiKey: 'k' })).toThrow(
      'not a valid Elastic Cloud ID'
    );
  });
});
