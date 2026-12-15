/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GraphJobMemoryError, memoryGuard } from './memory_guard';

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
