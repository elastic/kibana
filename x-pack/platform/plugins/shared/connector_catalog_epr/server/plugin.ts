/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { PluginSetupContract as ActionsPluginSetupContract } from '@kbn/actions-plugin/server';
import type { PackageRegistryPluginSetup } from '@kbn/package-registry-plugin/server';
import { checkEprManifestUpdate } from './check_manifest_update';
import type { ConnectorCatalogEprConfig } from './config';
import { createEprCatalogSource } from './epr_catalog_source';

export interface ConnectorCatalogEprPluginSetupDeps {
  actions: ActionsPluginSetupContract;
  packageRegistry: PackageRegistryPluginSetup;
}

export class ConnectorCatalogEprPlugin implements Plugin<
  void,
  void,
  ConnectorCatalogEprPluginSetupDeps
> {
  private readonly logger: Logger;
  private readonly config: ConnectorCatalogEprConfig;

  constructor(initializerContext: PluginInitializerContext<ConnectorCatalogEprConfig>) {
    this.logger = initializerContext.logger.get();
    this.config = initializerContext.config.get();
  }

  public setup(_core: CoreSetup, { actions, packageRegistry }: ConnectorCatalogEprPluginSetupDeps) {
    const { enabled, packageName, includePrerelease, maxPackageSize } = this.config;
    if (!enabled) {
      return;
    }

    actions.registerConnectorCatalogSource({
      name: `Package ${packageName} from ${packageRegistry.location}`,
      // The package registry reads through `read`, which applies the actions network settings:
      // proxy, TLS and allowedHosts.
      createSource: ({ read }) =>
        createEprCatalogSource({
          client: packageRegistry.createClient({ read }),
          packageName,
          includePrerelease,
          maxUnpackedBytes: maxPackageSize.getValueInBytes(),
          logger: this.logger,
        }),
      checkManifestUpdate: checkEprManifestUpdate,
    });
  }

  public start() {}

  public stop() {}
}
