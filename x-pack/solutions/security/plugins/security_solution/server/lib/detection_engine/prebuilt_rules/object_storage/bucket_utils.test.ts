/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createMemorySampler, formatMemoryPeak } from './bucket_utils';

describe('createMemorySampler', () => {
  let memoryUsageSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    memoryUsageSpy = jest.spyOn(process, 'memoryUsage');
  });

  afterEach(() => {
    memoryUsageSpy.mockRestore();
    jest.useRealTimers();
  });

  it('reports peak growth over the baseline captured by explicit samples', () => {
    mockMemoryUsage([
      { heapUsed: 100, external: 10, rss: 1000 },
      { heapUsed: 400, external: 15, rss: 1100 },
      { heapUsed: 200, external: 90, rss: 1500 },
      { heapUsed: 150, external: 20, rss: 1200 },
    ]);

    const sampler = createMemorySampler();

    sampler.sample();
    sampler.sample();

    expect(sampler.stop()).toEqual({ heapUsed: 300, external: 80, rss: 500 });
  });

  it('samples periodically', () => {
    mockMemoryUsage([
      { heapUsed: 100, external: 10, rss: 1000 },
      { heapUsed: 900, external: 10, rss: 1000 },
      { heapUsed: 100, external: 10, rss: 1000 },
    ]);

    const sampler = createMemorySampler(50);

    jest.advanceTimersByTime(50);

    expect(sampler.stop()).toEqual({ heapUsed: 800, external: 0, rss: 0 });
  });

  it('never reports negative growth', () => {
    mockMemoryUsage([
      { heapUsed: 500, external: 50, rss: 5000 },
      { heapUsed: 100, external: 10, rss: 1000 },
    ]);

    const sampler = createMemorySampler();

    expect(sampler.stop()).toEqual({ heapUsed: 0, external: 0, rss: 0 });
  });

  it('stops periodic sampling', () => {
    mockMemoryUsage([{ heapUsed: 100, external: 10, rss: 1000 }]);

    const sampler = createMemorySampler(50);

    sampler.stop();
    memoryUsageSpy.mockClear();
    jest.advanceTimersByTime(500);

    expect(memoryUsageSpy).not.toHaveBeenCalled();
  });

  function mockMemoryUsage(
    values: Array<Pick<NodeJS.MemoryUsage, 'heapUsed' | 'external' | 'rss'>>
  ): void {
    const usages = values.map((value) => ({ heapTotal: 0, arrayBuffers: 0, ...value }));
    const last = usages[usages.length - 1];

    memoryUsageSpy.mockImplementation(() => usages.shift() ?? last);
  }
});

describe('formatMemoryPeak', () => {
  it('formats peak growth', () => {
    expect(formatMemoryPeak({ heapUsed: 0, external: 0, rss: 0 })).toMatch(
      /^peak memory growth heap \+.+, external \+.+, rss \+.+$/
    );
  });
});
