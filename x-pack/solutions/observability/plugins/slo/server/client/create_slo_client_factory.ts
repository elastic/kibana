/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger } from '@kbn/core/server';
import type { SecurityPluginSetup } from '@kbn/security-plugin/server';
import type { GetScopedClients } from '../routes/utils/types';
import type { ResourceInstallState } from '../services';
import type { SLOPluginStartDependencies } from '../types';
import type { SloClientFactory } from '.';
import { createSloClient } from '.';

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
  return async (request) => {
    const [[, pluginsStart], scopedClients] = await Promise.all([
      core.getStartServices(),
      getScopedClients({ request, logger }),
    ]);

    return createSloClient({
      request,
      logger,
      scopedClients,
      resourceInstallState,
      licensing: pluginsStart.licensing,
      authz,
    });
  };
};
