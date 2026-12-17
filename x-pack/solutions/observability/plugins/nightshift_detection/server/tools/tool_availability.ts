/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolAvailabilityConfig } from '@kbn/agent-builder-server';
import type { Logger } from '@kbn/core/server';
import type { NightshiftSpaceGate } from '@kbn/nightshift-shared';
import { NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE } from '@kbn/nightshift-shared';
import type { AvailabilityService } from '../lib/availability/availability_service';

export const AVAILABILITY_CACHE_TTL_SECONDS = 60;

/**
 * Lists the tools only where detection can run: a space Nightshift runs in, and a deployment that
 * meets the engine's requirements. `getAvailability` is lazy because the service depends on start
 * contracts that do not exist when the tools are registered at setup.
 */
export const createToolAvailability = ({
  getAvailability,
  spaceGate,
  logger,
}: {
  getAvailability: () => Pick<AvailabilityService, 'getUnavailableReason'>;
  spaceGate: () => Pick<NightshiftSpaceGate, 'isSupportedSpace'>;
  logger: Pick<Logger, 'warn'>;
}): ToolAvailabilityConfig => ({
  cacheMode: 'space',
  // A failed check is cached as `unavailable` like any result, so keep the window short.
  cacheTtl: AVAILABILITY_CACHE_TTL_SECONDS,
  handler: async ({ spaceId }) => {
    // A rejection here would fail the whole tool listing, so a failed check hides only these tools.
    try {
      if (!(await spaceGate().isSupportedSpace(spaceId))) {
        return { status: 'unavailable', reason: NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE };
      }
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
