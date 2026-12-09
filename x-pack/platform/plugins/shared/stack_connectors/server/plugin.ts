/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext, Plugin, CoreSetup } from '@kbn/core/server';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { PluginSetupContract as ActionsPluginSetupContract } from '@kbn/actions-plugin/server';
import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';

import type { EncryptedSavedObjectsPluginStart } from '@kbn/encrypted-saved-objects-plugin/server';

import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { SpacesPluginSetup } from '@kbn/spaces-plugin/server';
import { registerInferenceConnectorsUsageCollector } from './usage/inference/inference_connectors_usage_collector';
import { registerConnectorTypes } from './connector_types';
import {
  getWellKnownEmailServiceRoute,
  getWebhookSecretHeadersKeyRoute,
  getHttpSecretQueryParamsKeyRoute,
} from './routes';
import type { ExperimentalFeatures } from '../common/experimental_features';
import { parseExperimentalConfigValue } from '../common/experimental_features';
import type { ConfigSchema as StackConnectorsConfigType } from './config';
import { registerConnectorTypesFromSpecs } from './connector_types_from_spec';

export interface ConnectorsPluginsSetup {
  actions: ActionsPluginSetupContract;
  usageCollection?: UsageCollectionSetup;
  cloud?: CloudSetup;
}

export interface ConnectorsPluginsStart {
  encryptedSavedObjects: EncryptedSavedObjectsPluginStart;
  actions: ActionsPluginStartContract;
  spaces: SpacesPluginSetup;
}

export class StackConnectorsPlugin implements Plugin<
  void,
  void,
  ConnectorsPluginsSetup,
  ConnectorsPluginsStart
> {
  private config: StackConnectorsConfigType;
  readonly experimentalFeatures: ExperimentalFeatures;

  private cloud?: CloudSetup;

  constructor(context: PluginInitializerContext) {
    this.config = context.config.get();
    this.experimentalFeatures = parseExperimentalConfigValue(this.config.enableExperimental || []);
  }

  // Trial detection for the Elastic-managed email SMTP relay (the `elastic_cloud` service).
  // ECH and Serverless trials both run with an `enterprise` ES license, so the license type cannot
  // identify a trial. The Cloud plugin resolves it from the config set by the control plane.
  private isElasticCloudTrial = async (): Promise<boolean> => this.cloud?.isInTrial() ?? false;

  public setup(core: CoreSetup<ConnectorsPluginsStart>, plugins: ConnectorsPluginsSetup) {
    const router = core.http.createRouter();
    const { actions } = plugins;

    this.cloud = plugins.cloud;

    const awsSesConfig = actions.getActionsConfigurationUtilities().getAwsSesConfig();

    getWellKnownEmailServiceRoute(router, awsSesConfig);
    getWebhookSecretHeadersKeyRoute(router, core.getStartServices);
    getHttpSecretQueryParamsKeyRoute(router, core.getStartServices);

    registerConnectorTypes({
      actions,
      publicBaseUrl: core.http.basePath.publicBaseUrl,
      experimentalFeatures: this.experimentalFeatures,
      config: this.config,
      isElasticCloudTrial: this.isElasticCloudTrial,
      getUiSettingsClient: async (savedObjectsClient) => {
        const [coreStart] = await core.getStartServices();
        return coreStart.uiSettings.asScopedToClient(savedObjectsClient);
      },
      getInternalEsClient: async () => {
        const [coreStart] = await core.getStartServices();
        return coreStart.elasticsearch.client.asInternalUser;
      },
    });

    if (this.experimentalFeatures.connectorsFromSpecs) {
      registerConnectorTypesFromSpecs({ actions });
    }

    if (plugins.usageCollection) {
      registerInferenceConnectorsUsageCollector(plugins.usageCollection, core);
    }
  }

  public start() {}

  public stop() {}
}
