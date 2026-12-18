/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { ToolAvailabilityConfig, ToolAvailabilityResult } from '@kbn/agent-builder-server';
import { NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE } from '@kbn/nightshift-shared';
import { nightshiftSpaceGate } from '../../lib/assert_nightshift_space';
import type { SignificantEventsServer } from '../../types';
import { assertSignificantEventsAccess } from '../../routes/utils/assert_significant_events_access';
import {
  assertCanChangeSources,
  assertCanManageSignificantEvents,
} from '../../routes/utils/assert_can_manage_significant_events';

/** How long a space's cached answer lasts, in seconds. */
const SPACE_GATE_CACHE_TTL_SECONDS = 30;

/**
 * Hides a tool while significant events are not accessible. With `requireManagePrivilege`, it is
 * also hidden from users without the Nightshift manage privilege, so they are never asked to
 * confirm a change that would fail. `requireSourceChangePrivilege` does the same for the manage and
 * configure pair that gates changing sources.
 *
 * Outside the space Nightshift runs in, every tool and skill using this is hidden: agent-builder
 * tools do not go through the route factory, so this is the only place that keeps a chat agent in
 * another space from reading or writing Nightshift state there.
 */
export const createSignificantEventsAvailability = ({
  server,
  logger,
  requireManagePrivilege = false,
  requireSourceChangePrivilege = false,
}: {
  server: SignificantEventsServer;
  logger: Logger;
  requireManagePrivilege?: boolean;
  requireSourceChangePrivilege?: boolean;
}): ToolAvailabilityConfig => ({
  // The privilege check depends on the user, so its result cannot be cached per space.
  cacheMode: requireManagePrivilege || requireSourceChangePrivilege ? 'none' : 'space',
  // Short, so a `nightshift.multiSpace.enabled` change shows up in a space's tool list quickly.
  cacheTtl: SPACE_GATE_CACHE_TTL_SECONDS,
  handler: async ({ request, spaceId }): Promise<ToolAvailabilityResult> => {
    if (!(await nightshiftSpaceGate.isSupportedSpace(spaceId))) {
      return { status: 'unavailable', reason: NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE };
    }
    try {
      await assertSignificantEventsAccess({
        server,
        licensing: server.licensing,
      });
      if (requireManagePrivilege) {
        await assertCanManageSignificantEvents({ request, server });
      }
      if (requireSourceChangePrivilege) {
        await assertCanChangeSources({ request, server });
      }
      return { status: 'available' };
    } catch (error) {
      if (error instanceof Error) {
        logger.debug(error.stack ?? error.message);
      } else {
        logger.debug(String(error));
      }
      return {
        status: 'unavailable',
        reason:
          error instanceof Error
            ? error.message
            : 'Significant events access is not available in the current context',
      };
    }
  },
});
