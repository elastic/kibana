/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail } from '@kbn/alertzero-common';

/** The start of the trail is this many nodes from its beginning. */
export const INITIAL_FIT_NODE_COUNT = 6;

/**
 * The nodes of the start of the trail: the first six (the rule, the alerts, the batch, their connectors
 * and the first verdict) so the origin is legible, and the evidence note, which sits above the batch,
 * outside the first rank, and would otherwise be cut off.
 */
export const getStartViewNodeIds = (trail: Trail): string[] => {
  const ids = trail.nodes.slice(0, INITIAL_FIT_NODE_COUNT).map(({ id }) => id);
  const noteIds = trail.nodes
    .filter(({ type, id }) => type === 'evidence' && !ids.includes(id))
    .map(({ id }) => id);

  return [...ids, ...noteIds];
};
