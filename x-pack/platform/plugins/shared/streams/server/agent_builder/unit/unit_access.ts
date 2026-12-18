/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, KibanaRequest, Logger } from '@kbn/core/server';
import { OBSERVABILITY_STREAMS_ENABLE_CANVAS } from '@kbn/management-settings-ids';
import { STREAMS_V2_API_PRIVILEGES } from '../../../common/constants';
import type { ComponentCatalogueService } from '../../lib/component_catalogue/component_catalogue_service';
import type { UnitConfigHooks } from '../../lib/unit_config/types';
import type { GetScopedClients, RouteHandlerScopedClients } from '../../routes/types';
import type { StreamsPluginStartDependencies } from '../../types';

export interface UnitToolDependencies {
  core: CoreSetup<StreamsPluginStartDependencies>;
  getScopedClients: GetScopedClients;
  unitConfigHooks: UnitConfigHooks;
  componentCatalogue: ComponentCatalogueService;
  /** False when `xpack.streams.distributor.url` is unset: no draft can be checked then. */
  isDistributorConfigured: boolean;
  logger: Logger;
}

export type UnitPrivilege = keyof typeof STREAMS_V2_API_PRIVILEGES;

const DENIED_MESSAGES: Record<UnitPrivilege, string> = {
  read: 'The user does not have the privilege to view the Streams Map.',
  manage: 'The user can view the Streams Map and does not have the privilege to change it.',
};

/** The caller may not use the unit this way. The message is written for the agent to pass on. */
export class UnitAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnitAccessError';
  }
}

/**
 * The scoped clients of a caller who may use the unit with `privilege`, or a `UnitAccessError`.
 * The unit saved objects are read with an internal client, so the unit routes rely on their route
 * privileges alone. A tool has no route, and repeats those checks here.
 */
export const getUnitClients = async ({
  core,
  getScopedClients,
  request,
  spaceId,
  privilege,
}: Pick<UnitToolDependencies, 'core' | 'getScopedClients'> & {
  request: KibanaRequest;
  spaceId: string;
  privilege: UnitPrivilege;
}): Promise<RouteHandlerScopedClients> => {
  const clients = await getScopedClients({ request });

  if (!(await clients.uiSettingsClient.get<boolean>(OBSERVABILITY_STREAMS_ENABLE_CANVAS))) {
    throw new UnitAccessError('The Streams Map is not enabled in this space.');
  }

  if (clients.isSecurityEnabled) {
    const [, { security }] = await core.getStartServices();
    const { hasAllRequested } = await security.authz
      .checkPrivilegesWithRequest(request)
      .atSpace(spaceId, {
        kibana: [security.authz.actions.api.get(STREAMS_V2_API_PRIVILEGES[privilege])],
      });
    if (!hasAllRequested) {
      throw new UnitAccessError(DENIED_MESSAGES[privilege]);
    }
  }

  return clients;
};
