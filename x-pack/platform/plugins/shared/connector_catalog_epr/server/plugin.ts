/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFile } from 'fs/promises';
import type { CoreSetup, Logger, Plugin, PluginInitializerContext } from '@kbn/core/server';
import type { PluginSetupContract as ActionsPluginSetupContract } from '@kbn/actions-plugin/server';
import { checkEprManifestUpdate } from './check_manifest_update';
import type { ConnectorCatalogEprConfig } from './config';
import { createEprCatalogSource } from './epr_catalog_source';

const readGpgKey = async (path: string): Promise<string> => {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    throw new Error(
      `Unable to read the GPG key that checks the EPR package signature at ${path} (xpack.connectorCatalogEpr.gpgKeyPath): ${error.code ?? error.message}`
    );
  }
};

export interface ConnectorCatalogEprPluginSetupDeps {
  actions: ActionsPluginSetupContract;
}

export class ConnectorCatalogEprPlugin implements Plugin<
  void,
  void,
  ConnectorCatalogEprPluginSetupDeps
> {
  private readonly logger: Logger;
  private readonly config: ConnectorCatalogEprConfig;
  private readonly kibanaVersion: string;

  constructor(initializerContext: PluginInitializerContext<ConnectorCatalogEprConfig>) {
    this.logger = initializerContext.logger.get();
    this.config = initializerContext.config.get();
    this.kibanaVersion = initializerContext.env.packageInfo.version;
  }

  public setup(_core: CoreSetup, { actions }: ConnectorCatalogEprPluginSetupDeps) {
    const { enabled, registryUrl, packageName, gpgKeyPath, maxPackageSize } = this.config;
    if (!enabled) {
      return;
    }

    actions.registerConnectorCatalogSource({
      name: `EPR package ${packageName} at ${registryUrl}`,
      // `read` goes through the actions network settings: proxy, TLS and allowedHosts.
      createSource: ({ read }) =>
        createEprCatalogSource({
          registryUrl,
          packageName,
          kibanaVersion: this.kibanaVersion,
          readPublicKey: () => readGpgKey(gpgKeyPath),
          read,
          maxUnpackedBytes: maxPackageSize.getValueInBytes(),
          logger: this.logger,
        }),
      checkManifestUpdate: checkEprManifestUpdate,
    });
  }

  public start() {}

  public stop() {}
}
