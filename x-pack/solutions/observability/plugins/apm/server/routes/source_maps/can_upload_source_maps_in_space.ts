/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';

/**
 * Checks the upload privileges in a space other than the one of the request.
 */
export const canUploadSourceMapsInSpace = async ({
  authz,
  request,
  spaceId,
}: {
  authz: SecurityPluginStart['authz'] | undefined;
  request: KibanaRequest;
  spaceId: string;
}): Promise<boolean> => {
  // Without RBAC, routes do not enforce Kibana privileges either.
  if (!authz || !authz.mode.useRbacForRequest(request)) {
    return true;
  }
  const { hasAllRequested } = await authz.checkPrivilegesWithRequest(request).atSpace(spaceId, {
    kibana: [authz.actions.api.get('apm'), authz.actions.api.get('apm_write')],
  });
  return hasAllRequested;
};
