/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolAvailabilityConfig, ToolAvailabilityResult } from '@kbn/agent-builder-server';
import { assertSloLicense } from '../../client/assert_slo_license';
import type { SloApiPrivilege } from '../../client/assert_slo_privilege';
import { assertSloPrivilege } from '../../client/assert_slo_privilege';
import type { SloToolDeps } from './types';

export const createSloToolAvailability = ({
  getLicensing,
  authz,
  logger,
  privilege,
}: Pick<SloToolDeps, 'getLicensing' | 'authz' | 'logger'> & {
  privilege: SloApiPrivilege;
}): ToolAvailabilityConfig => ({
  cacheMode: 'space-user',
  handler: async ({ request, spaceId }): Promise<ToolAvailabilityResult> => {
    try {
      await assertSloLicense(await getLicensing());
      await assertSloPrivilege({ authz, request, spaceId, privilege });
      return { status: 'available' };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.debug(`SLO tool unavailable: ${reason}`);
      return { status: 'unavailable', reason };
    }
  },
});
