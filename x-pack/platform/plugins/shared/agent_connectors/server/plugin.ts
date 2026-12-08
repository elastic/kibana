/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { PluginSetupContract as ActionsPluginSetup } from '@kbn/actions-plugin/server';
import type { FleetStartContract } from '@kbn/fleet-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { FleetAgentConnectorRunner } from './fleet_agent_connector_runner';

export interface AgentConnectorsSetupDeps {
  actions: ActionsPluginSetup;
}

export interface AgentConnectorsStartDeps {
  fleet: FleetStartContract;
  spaces?: SpacesPluginStart;
}

export class AgentConnectorsPlugin
  implements Plugin<{}, {}, AgentConnectorsSetupDeps, AgentConnectorsStartDeps>
{
  private readonly logger: Logger;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  setup(core: CoreSetup<AgentConnectorsStartDeps>, { actions }: AgentConnectorsSetupDeps) {
    actions.registerAgentConnectorRunner(
      new FleetAgentConnectorRunner({
        logger: this.logger,
        getStartServices: async () => {
          const [coreStart, { fleet, spaces }] = await core.getStartServices();
          return {
            fleet,
            spaces,
            esClient: coreStart.elasticsearch.client.asInternalUser,
            getSoClient: (spaceId: string) =>
              coreStart.savedObjects.getUnsafeInternalClient().asScopedToNamespace(spaceId),
          };
        },
      })
    );
    return {};
  }

  start() {
    return {};
  }
}
