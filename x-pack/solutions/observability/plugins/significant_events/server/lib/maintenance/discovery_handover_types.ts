/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Temporary, like the rest of the Discovery handover. Kept apart from the handover logic so the
// error class and the server entry don't load it.

/** Every handover state, in order. */
export const DISCOVERY_HANDOVER_STATES = ['active', 'retiring', 'retired', 'purged'] as const;

/**
 * A later build may add a state; treat one you don't know as `retiring`.
 * - `active`: Discovery watches the space.
 * - `retiring`: retire started or failed partway; Discovery may still run, purge is refused.
 * - `retired`: Discovery's per-space workflows and rules are off; the engine watches the space.
 * - `purged`: those workflows and rules are deleted.
 */
export type DiscoveryHandoverState = (typeof DISCOVERY_HANDOVER_STATES)[number];

/** Where a space stands in the handover of its detection from Discovery to the engine. */
export interface DiscoveryHandover {
  state: DiscoveryHandoverState;
  /** Per-space Discovery workflow documents that retire turned off, for purge to uninstall. */
  workflowIds: string[];
  /** Rules behind the space's knowledge indicator queries that retire turned off. */
  ruleIds: string[];
  /** What the last retire, purge or reassert couldn't do. `target` is for logs, not to match on. */
  failures: Array<{ target: string; error: string }>;
}

/** Whether a stored string is a handover state this build knows. */
export const isHandoverState = (value: string): value is DiscoveryHandoverState =>
  (DISCOVERY_HANDOVER_STATES as readonly string[]).includes(value);
