/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { withTimeout } from '@kbn/std';

type BootSplashRing = HTMLElement & {
  exit?: () => Promise<void> | void;
};

/** The ring has its own fade timing. This only stops a ring that never answers. */
export const BOOT_SPLASH_MAX_WAIT_MS = 2000;

/**
 * The default boot splash has EUI's static loading ring (see `template.tsx`).
 * `exit()` settles the ring, then fades the ring and its mark out. It returns a
 * promise that resolves when the fade ends. The text and the progress bar fade
 * with it (see `styles.tsx`). Without the ring (a custom logo, or a failed
 * script) there is nothing to do.
 */
export async function dismissBootSplash(): Promise<void> {
  const ring = document.querySelector<BootSplashRing>(
    '#kbn_loading_message .euiLoadingElasticRing'
  );
  if (typeof ring?.exit !== 'function') return;

  await withTimeout({
    promise: Promise.resolve(ring.exit()),
    timeoutMs: BOOT_SPLASH_MAX_WAIT_MS,
  });
}
