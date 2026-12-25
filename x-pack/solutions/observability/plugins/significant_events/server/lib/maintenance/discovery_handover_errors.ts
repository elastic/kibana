/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SpaceId } from '@kbn/core-spaces-common';
import type { DiscoveryHandoverState } from './discovery_handover_types';

/**
 * Thrown by `purgeDiscovery` for a space whose Discovery isn't fully retired yet. Temporary: it
 * goes away with the legacy Discovery code.
 */
export class DiscoveryNotRetiredError extends Error {
  constructor(
    public readonly spaceId: SpaceId,
    public readonly state: DiscoveryHandoverState
  ) {
    super(
      `Discovery can't be purged in space "${spaceId}": it is ${state}, and only a retired space can be purged`
    );
    this.name = 'DiscoveryNotRetiredError';
  }
}
