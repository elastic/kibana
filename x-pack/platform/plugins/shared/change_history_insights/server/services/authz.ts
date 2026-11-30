/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';

export const hasProviderPrivileges = async ({
  request,
  spaceId,
  security,
  requiredPrivileges,
}: {
  readonly request: KibanaRequest;
  readonly spaceId: string;
  readonly security: SecurityPluginStart | undefined;
  readonly requiredPrivileges: readonly string[] | undefined;
}): Promise<boolean> => {
  if (!requiredPrivileges?.length) return true;
  if (!security?.authz.mode.useRbacForRequest(request)) return true;

  const kibana = requiredPrivileges.map((privilege) =>
    security.authz.actions.api.actionFromRouteTag(privilege)
  );
  const { hasAllRequested } = await security.authz
    .checkPrivilegesWithRequest(request)
    .atSpace(spaceId, { kibana });
  return hasAllRequested;
};
