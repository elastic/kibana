/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BOOT_SPLASH_MAX_WAIT_MS, dismissBootSplash } from './boot_splash';

const addRing = (methods: Record<string, unknown> = {}) => {
  document.body.innerHTML =
    '<div id="kbn_loading_message"><div class="euiLoadingElasticRing"></div></div>';
  const ring = document.querySelector('.euiLoadingElasticRing')!;
  Object.assign(ring, methods);
  return ring;
};

describe('dismissBootSplash', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    jest.useRealTimers();
  });

  it('does nothing when the splash has no ring', async () => {
    document.body.innerHTML = '<div id="kbn_loading_message"><img /></div>';

    await expect(dismissBootSplash()).resolves.toBeUndefined();
  });

  it('does nothing when the ring script did not run', async () => {
    addRing();

    await expect(dismissBootSplash()).resolves.toBeUndefined();
  });

  it('waits for the ring to exit', async () => {
    let exited = false;
    addRing({
      exit: jest.fn(async () => {
        await Promise.resolve();
        exited = true;
      }),
    });

    await dismissBootSplash();

    expect(exited).toBe(true);
  });

  it('does not wait longer than the maximum for a ring that never answers', async () => {
    jest.useFakeTimers();
    addRing({ exit: () => new Promise(() => {}) });

    const done = jest.fn();
    dismissBootSplash().then(done);

    await jest.advanceTimersByTimeAsync(BOOT_SPLASH_MAX_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });
});
