/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, KibanaRequest, Logger } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { GetScopedClients } from '../routes/utils/types';
import type { ResourceInstallState } from '../services';
import type { SLOPluginStartDependencies } from '../types';
import type { SloClient } from '.';
import { createSloClient } from '.';

export type SloClientFactory = (
  request: KibanaRequest,
  options: { enforcePrivileges: boolean }
) => Promise<SloClient>;

interface Params {
  core: CoreSetup<SLOPluginStartDependencies>;
  getScopedClients: GetScopedClients;
  resourceInstallState: Pick<ResourceInstallState, 'ensureInstalled'>;
  authz?: SecurityPluginSetup['authz'];
  logger: Logger;
}

export const createSloClientFactory = ({
  core,
  getScopedClients,
  resourceInstallState,
  authz,
  logger,
}: Params): SloClientFactory => {
  return async (request, { enforcePrivileges }) => {
    const [coreStart, pluginsStart] = await core.getStartServices();
    const spaceId =
      (await pluginsStart.spaces?.spacesService.getActiveSpace(request))?.id ?? 'default';

    return createSloClient({
      request,
      logger,
      spaceId,
      esClient: coreStart.elasticsearch.client.asInternalUser,
      scopedClusterClient: coreStart.elasticsearch.client.asScoped(request),
      soClient: coreStart.savedObjects.getScopedClient(request),
      getScopedClients,
      resourceInstallState,
      licensing: pluginsStart.licensing,
      authz,
      username: coreStart.security.authc.getCurrentUser(request)?.username,
      basePath: coreStart.http.basePath,
      enforcePrivileges,
    });
  };
};
