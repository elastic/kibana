/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * POC: "companion" Discover browser tab.
 *
 * Other Kibana apps (e.g. Security) open Discover in a single, reused browser tab identified by
 * {@link DISCOVER_COMPANION_WINDOW_NAME}. When that tab is already running Discover, they send
 * requests over a `BroadcastChannel` instead of navigating it, so Discover updates in place (no
 * full Kibana reload, existing tabs untouched).
 *
 * Only the Discover instance running in the named browser tab handles requests, so Discover tabs
 * the user opened themselves are never hijacked.
 */

/** `window.name` of the reused Discover browser tab */
export const DISCOVER_COMPANION_WINDOW_NAME = 'kbn-discover-companion';

/** `BroadcastChannel` name used to talk to the companion Discover tab */
export const DISCOVER_COMPANION_CHANNEL_NAME = 'kbn-discover-companion';

export interface DiscoverCompanionTimeRange {
  from: string;
  to: string;
}

/** Opens a new Discover tab running the given ES|QL query */
export interface DiscoverCompanionOpenTabRequest {
  type: 'openTab';
  requestId: string;
  sentAt: number;
  esql: string;
  label?: string;
  timeRange?: DiscoverCompanionTimeRange;
}

/** Adds a condition to the query of the currently selected Discover tab */
export interface DiscoverCompanionAddFilterRequest {
  type: 'addFilter';
  requestId: string;
  sentAt: number;
  field: string;
  value: unknown;
  negate?: boolean;
}

export type DiscoverCompanionRequest =
  | DiscoverCompanionOpenTabRequest
  | DiscoverCompanionAddFilterRequest;

export interface DiscoverCompanionAck {
  type: 'ack';
  requestId: string;
  ok: boolean;
  /** Time between the request being sent and the companion having applied it */
  handledInMs: number;
  /** Label of the Discover tab the request was applied to */
  tabLabel?: string;
  error?: string;
}

export type DiscoverCompanionMessage = DiscoverCompanionRequest | DiscoverCompanionAck;
