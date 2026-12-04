/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Joins the parts of a map key, such as two service names, so `a` + `bc` and `ab` + `c` give
 * different keys. A NUL character does not occur in a space id, a source id or a service name.
 */
export const KEY_SEPARATOR = '\u0000';

/** One map key from its parts, such as `joinKey(source, target)`. */
export const joinKey = (...parts: readonly string[]): string => parts.join(KEY_SEPARATOR);

/** Every tunable of the service dependency map, in one place. */
export const DEPENDENCY_MAP_SETTINGS = {
  /** Minutes a read map stays fresh; an older one is served and read again in the background. */
  refresh_minutes: 60,
  /**
   * Minutes after a failed or partial read before the next try. It doubles for each refresh in a
   * row that is not complete, up to `refresh_minutes`, so a source whose queries never finish is
   * not read every few minutes.
   */
  retry_after_minutes: 10,
  /**
   * Minutes the last complete map is served, marked `partial`, while refreshes keep failing. After
   * that the source reads `unavailable`.
   */
  max_stale_minutes: 360,
  /** Seconds one refresh may run, on its own abort signal, whatever the callers' signals. */
  refresh_deadline_seconds: 120,
  /**
   * Seconds a caller waits for the first read of a source. A slower read goes on in the background
   * and the caller gets `unavailable`, so the next call finds the map.
   */
  first_read_wait_seconds: 15,
  /**
   * Most hops `neighborhoodOf` follows, whatever the caller asks, so an answer stays small enough
   * to hand to a model.
   */
  max_graph_depth: 5,
  /**
   * Most edges `neighborhoodOf` returns. The nearest come first, downstream before upstream; the
   * rest are counted in `omitted_edges`.
   */
  max_graph_edges: 100,
  /** Most service names the refresh's activity note lists; the total is always given. */
  max_note_services: 10,
} as const;
