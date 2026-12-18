/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTransferTracker } from './transfer_stats';

describe('createTransferTracker', () => {
  it('counts requests and the body bytes that are read', async () => {
    const baseFetch = jest.fn(async () => new Response('hello world')) as unknown as typeof fetch;
    const tracker = createTransferTracker('repo', baseFetch);

    expect(tracker.stats()).toEqual({
      requests: 0,
      bytes: 0,
      bySource: { repo: { requests: 0, bytes: 0 } },
    });

    const response = await tracker.fetch('http://localhost/a');

    expect(await response.text()).toBe('hello world');
    await (await tracker.fetch('http://localhost/b')).arrayBuffer();

    expect(tracker.stats()).toEqual({
      requests: 2,
      bytes: 22,
      bySource: { repo: { requests: 2, bytes: 22 } },
    });
  });
});
