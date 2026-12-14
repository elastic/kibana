/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cloud can ask to wait before the next request ('Retry-After' on a 429 or 5xx). This remembers it
 * for the current process, so the tests that follow a rejected request do not send more requests to
 * a console that told us to back off.
 */

/** A longer 'Retry-After' is not followed in full: the console is tried again after this long. */
const MAX_COOLDOWN_MS = 5 * 60_000;

const blockedUntil = new Map<string, number>();

/** Remembers that requests to 'host' should wait for 'retryAfterMs' from now. */
export const blockCloudHost = (host: string, retryAfterMs: number): void => {
  const until = Date.now() + Math.min(retryAfterMs, MAX_COOLDOWN_MS);
  blockedUntil.set(host, Math.max(until, blockedUntil.get(host) ?? 0));
};

/** Milliseconds left until requests to 'host' are allowed again, 0 when they are. */
export const getCloudHostCooldownMs = (host: string): number =>
  Math.max(0, (blockedUntil.get(host) ?? 0) - Date.now());

/** Forgets every cool-down, for tests. */
export const resetCloudHostCooldowns = (): void => {
  blockedUntil.clear();
};
