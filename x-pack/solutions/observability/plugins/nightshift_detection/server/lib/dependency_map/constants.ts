/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** NUL never occurs in a space id, source id or service name, so joined keys cannot collide. */
export const KEY_SEPARATOR = '\u0000';

export const joinKey = (...parts: readonly string[]): string => parts.join(KEY_SEPARATOR);

export const DEPENDENCY_MAP_SETTINGS = {
  /** Minutes a read map stays fresh; an older one is served while it is read again. */
  refresh_minutes: 60,
  /** Minutes before retrying a non-complete read; doubles per failure in a row, up to `refresh_minutes`. */
  retry_after_minutes: 10,
  /**
   * Minutes the last complete map is served as `partial` while refreshes fail; then `unavailable`. Checked
   * when a refresh settles, so a map can be served up to `refresh_minutes` past it.
   */
  max_stale_minutes: 360,
  /** Seconds one refresh may run, on its own abort signal. */
  refresh_deadline_seconds: 120,
  /** Seconds a caller waits for a source's first read; a slower read continues and the caller gets `unavailable`. */
  first_read_wait_seconds: 15,
  /** Most hops `neighborhoodOf` follows, to keep answers small enough for a model. */
  max_graph_depth: 5,
  /** Most edges `neighborhoodOf` returns; the rest are counted in `omitted_edges`. */
  max_graph_edges: 100,
  /** Most service names the refresh's activity note lists. */
  max_note_services: 10,
} as const;
