/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMemoryProbe } from '.';

const blockFor = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // a synchronous draw: the main thread's own ticks cannot run
  }
};

const waitFor = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('createMemoryProbe', () => {
  const env = process.env.ISOMER_MEMORY_PROBE;

  beforeEach(() => {
    process.env.ISOMER_MEMORY_PROBE = '1';
    jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    process.env.ISOMER_MEMORY_PROBE = env;
    jest.restoreAllMocks();
  });

  it('is disabled without ISOMER_MEMORY_PROBE', () => {
    delete process.env.ISOMER_MEMORY_PROBE;
    const probe = createMemoryProbe('off');
    expect(probe.enabled).toBe(false);
    expect(probe.done()).toBeUndefined();
  });

  it('samples RSS from its own thread while the main thread is blocked', async () => {
    // the first probe starts the sampler thread
    createMemoryProbe('start').done();
    await waitFor(200);

    const probe = createMemoryProbe('blocked');
    blockFor(200);
    const record = probe.done();

    expect(record?.peak.samples).toBeGreaterThan(10);
    expect(record?.peak.rss).toBeGreaterThan(0);
  });
});
