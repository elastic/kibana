/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { Logger } from '@kbn/core/server';
import type { AvailabilityService } from '../lib/availability/availability_service';

export const AVAILABILITY_CACHE_TTL_SECONDS = 60;

/**
 * Lists the tools only where detection can run: the default space, and a deployment that meets
 * the engine's requirements. `getAvailability` is lazy because the service depends on start
 * contracts that do not exist when the tools are registered at setup.
 */
export const createToolAvailability = ({
  getAvailability,
  logger,
}: {
  getAvailability: () => Pick<AvailabilityService, 'getUnavailableReason'>;
  logger: Pick<Logger, 'warn'>;
}): ToolAvailabilityConfig => ({
  cacheMode: 'space',
  // A failed check is cached as `unavailable` like any result, so keep the window short.
  cacheTtl: AVAILABILITY_CACHE_TTL_SECONDS,
  handler: async ({ spaceId }) => {
    if (spaceId !== DEFAULT_SPACE_ID) {
      return {
        status: 'unavailable',
        reason: `Nightshift detection only runs in the "${DEFAULT_SPACE_ID}" space.`,
      };
    }
    // A rejection here would fail the whole tool listing, so a failed check hides only these tools.
    try {
      const reason = await getAvailability().getUnavailableReason();
      return reason === undefined
        ? { status: 'available' }
        : { status: 'unavailable', reason: `Nightshift detection is unavailable (${reason}).` };
    } catch (error) {
      logger.warn(
        `Could not check the Nightshift detection requirements, so its tools are hidden: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return {
        status: 'unavailable',
        reason: 'Nightshift detection could not check its requirements.',
      };
    }
  },
});
