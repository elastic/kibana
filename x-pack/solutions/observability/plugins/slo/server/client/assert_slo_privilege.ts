/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import { SecurityException } from '../errors';

export type SloApiPrivilege = 'slo_read' | 'slo_write';

interface Params {
  authz?: SecurityPluginSetup['authz'];
  request: KibanaRequest;
  spaceId: string;
  privilege: SloApiPrivilege;
}

export const assertSloPrivilege = async ({
  authz,
  request,
  spaceId,
  privilege,
}: Params): Promise<void> => {
  if (request.authzResult?.[privilege] === true) {
    return;
  }

  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return;
  }

  const { hasAllRequested } = await authz
    .checkPrivilegesWithRequest(request)
    .atSpace(spaceId, { kibana: [authz.actions.api.get(privilege)] });

  if (!hasAllRequested) {
    throw new SecurityException(
      `Missing the [${privilege}] privilege for SLOs in space [${spaceId}]`
    );
  }
};
