/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { GetScopedClients } from '../routes/utils/types';
import type { ResourceInstallState } from '../services';
import type { SLOPluginStartDependencies } from '../types';
import type { SloClientFactory } from '.';
import { createSloClient } from '.';
import { getRequestScopedClients } from './create_get_scoped_clients';

interface Params {
  core: CoreSetup<SLOPluginStartDependencies>;
  getScopedClients: GetScopedClients;
  resourceInstallState: Pick<ResourceInstallState, 'ensureInstalled'>;
  authz?: SecurityPluginSetup['authz'];
  logger: Logger;
  isDev: boolean;
}

export const createSloClientFactory = ({
  core,
  getScopedClients,
  resourceInstallState,
  authz,
  logger,
  isDev,
}: Params): SloClientFactory => {
  return async (request) => {
    const [coreStart, pluginsStart] = await core.getStartServices();
    const { soClient, scopedClusterClient } = await getRequestScopedClients({
      coreStart,
      request,
      isDev,
    });

    return createSloClient({
      request,
      logger,
      spaceId: pluginsStart.spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID,
      scopedClusterClient,
      soClient,
      getScopedClients,
      resourceInstallState,
      licensing: pluginsStart.licensing,
      authz,
    });
  };
};
