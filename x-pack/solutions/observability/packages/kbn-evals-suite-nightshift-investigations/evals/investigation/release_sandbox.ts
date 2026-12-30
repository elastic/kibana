/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import { SANDBOX_SESSION_FINISH_API_PATH } from '@kbn/nightshift-investigations-plugin/common';

/**
 * Releases a completed eval conversation's sandbox pod early (best-effort) so eval shards do not
 * leave claimed pods sitting idle for the sandbox TTL. Never throws.
 */
export const releaseEvalSandbox = async (
  fetch: HttpHandler,
  sessionId: string | undefined
): Promise<void> => {
  if (!sessionId) return;
  try {
    await fetch(SANDBOX_SESSION_FINISH_API_PATH(sessionId), {
      method: 'POST',
      body: JSON.stringify({ reason: 'eval' }),
    });
  } catch {
    // Best-effort teardown: must never fail or alter an eval outcome.
  }
};
