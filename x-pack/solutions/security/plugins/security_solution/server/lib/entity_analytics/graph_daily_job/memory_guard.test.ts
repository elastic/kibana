/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GraphJobMemoryError, memoryGuard, readContainerMemory } from './memory_guard';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

describe('memoryGuard', () => {
  it('is nothing where the process has no container limit', () => {
    expect(memoryGuard(256 * MB, { limit: () => 0, available: () => 8 * GB })).toBeUndefined();
    expect(
      memoryGuard(256 * MB, { limit: () => Number.MAX_VALUE, available: () => 8 * GB })
    ).toBeUndefined();
  });

  it('lets the job go on while the reserve is free, and stops it once it is not', () => {
    let available = 900 * MB;
    const guard = memoryGuard(256 * MB, { limit: () => 2 * GB, available: () => available });

    expect(guard?.limitBytes).toBe(2 * GB);
    expect(() => guard?.check('pass-1')).not.toThrow();

    available = 255 * MB;
    expect(() => guard?.check('writeDetails')).toThrow(GraphJobMemoryError);
    try {
      guard?.check('writeDetails');
    } catch (error) {
      expect(error).toMatchObject({
        where: 'writeDetails',
        availableBytes: 255 * MB,
        limitBytes: 2 * GB,
        message:
          "Kibana's container has 255 MB left of 2048 MB at writeDetails: the graph daily job stopped before the container was killed",
      });
    }
  });

  it('says whether the job could hold more and still leave the reserve', () => {
    const guard = memoryGuard(256 * MB, { limit: () => 2 * GB, available: () => 900 * MB });

    expect(guard?.fits(600 * MB)).toBe(true);
    expect(guard?.fits(644 * MB)).toBe(true);
    expect(guard?.fits(645 * MB)).toBe(false);
  });
});

describe('readContainerMemory', () => {
  afterEach(() => jest.restoreAllMocks());

  /** Kibana in a container of 2 GB that Node says has `available` bytes left. */
  const inContainer = (available: number) => {
    jest.spyOn(process, 'constrainedMemory').mockReturnValue(2 * GB);
    jest.spyOn(process, 'availableMemory').mockReturnValue(available);
  };
  const files =
    (contents: Record<string, string>) =>
    (path: string): string | undefined =>
      contents[path];

  it('takes the file cache off the usage, from a cgroup v2 container', () => {
    // 1,827 MB used, as when a run stopped itself in the walk: 600 MB of it file cache.
    inContainer(221 * MB);
    const usage = readContainerMemory(
      files({
        '/sys/fs/cgroup/memory.current': `${1827 * MB}\n`,
        '/sys/fs/cgroup/memory.stat': [
          `anon ${1150 * MB}`,
          `file ${610 * MB}`,
          `kernel ${60 * MB}`,
          `shmem ${10 * MB}`,
          `inactive_file ${450 * MB}`,
          `active_file ${150 * MB}`,
          'pgfault 12345',
        ].join('\n'),
      })
    );

    expect(usage).toMatchObject({
      source: 'cgroup v2',
      limitBytes: 2 * GB,
      usageBytes: 1827 * MB,
      fileCacheBytes: 600 * MB,
      availableBytes: 821 * MB,
      stat: { anon: 1150 * MB, file: 610 * MB, inactive_file: 450 * MB, active_file: 150 * MB },
    });
    expect(usage.stat).not.toHaveProperty('pgfault');
  });

  it('reads a cgroup v1 container too', () => {
    inContainer(448 * MB);
    const usage = readContainerMemory(
      files({
        '/sys/fs/cgroup/memory/memory.usage_in_bytes': `${1600 * MB}`,
        '/sys/fs/cgroup/memory/memory.stat': [
          `cache ${1 * MB}`,
          `total_rss ${1200 * MB}`,
          `total_cache ${390 * MB}`,
          `total_inactive_file ${300 * MB}`,
          `total_active_file ${80 * MB}`,
        ].join('\n'),
      })
    );

    expect(usage).toMatchObject({
      source: 'cgroup v1',
      fileCacheBytes: 380 * MB,
      availableBytes: 828 * MB,
    });
  });

  it("uses Node's figure where the container's files can't be read", () => {
    inContainer(221 * MB);

    expect(readContainerMemory(files({}))).toEqual({
      source: 'node',
      limitBytes: 2 * GB,
      usageBytes: 1827 * MB,
      fileCacheBytes: 0,
      availableBytes: 221 * MB,
    });
  });

  it("uses Node's figure where the files are of another container than the process's", () => {
    // The files say 6 GB used: the host's, not this container's 2 GB.
    inContainer(900 * MB);
    const usage = readContainerMemory(
      files({
        '/sys/fs/cgroup/memory.current': `${6 * GB}`,
        '/sys/fs/cgroup/memory.stat': `inactive_file ${2 * GB}\nactive_file ${GB}`,
      })
    );

    expect(usage).toMatchObject({ source: 'node', availableBytes: 900 * MB });
  });

  it("has no limit, and Node's figure, outside a container", () => {
    jest.spyOn(process, 'constrainedMemory').mockReturnValue(0);
    jest.spyOn(process, 'availableMemory').mockReturnValue(8 * GB);

    expect(readContainerMemory(files({}))).toMatchObject({
      source: 'node',
      limitBytes: 0,
      usageBytes: 0,
      availableBytes: 8 * GB,
    });
  });
});
