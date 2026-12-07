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
import { createContentHashVerifier } from './content_hash_verifier';
import { createEprCatalogSource } from './epr_catalog_source';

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
    const { enabled, registryUrl, packageName, publicKeyPath, requestTimeout, maxPackageSize } =
      this.config;
    if (!enabled) {
      return;
    }
    if (!publicKeyPath) {
      this.logger.warn(
        'xpack.connectorCatalogEpr.publicKeyPath is not set. The connector catalog is not read from EPR.'
      );
      return;
    }

    actions.registerConnectorCatalogSource({
      name: `EPR package ${packageName} at ${registryUrl}`,
      source: createEprCatalogSource({
        registryUrl,
        packageName,
        kibanaVersion: this.kibanaVersion,
        readPublicKey: () => readFile(publicKeyPath, 'utf8'),
        timeoutMs: requestTimeout.asMilliseconds(),
        maxPackageBytes: maxPackageSize.getValueInBytes(),
        logger: this.logger,
      }),
      verifier: createContentHashVerifier(),
      checkManifestUpdate: checkEprManifestUpdate,
    });
  }

  public start() {}

  public stop() {}
}
