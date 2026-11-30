/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PluginInitializerContext,
  CoreSetup,
  CoreStart,
  Plugin,
  Logger,
} from '@kbn/core/server';
import { map, type Subscription } from 'rxjs';
import { OpenFeature } from '@openfeature/server-sdk';
import type { LogLevelId } from '@kbn/logging';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import { DATA_VIEW_SAVED_OBJECT_TYPE } from '@kbn/data-views-plugin/common';
import { ProviderWrapper, type ProviderAdapter } from './provider_wrapper';
import {
  createConfidenceAdapter,
  createConfigCatAdapter,
  createLaunchDarklyAdapter,
} from './provider_adapters';
import { initializeMetadata, MetadataService } from '../common/metadata_service';
import { registerUsageCollector } from './usage';
import type { CloudExperimentsConfigType } from './config';

interface CloudExperimentsPluginSetupDeps {
  cloud: CloudSetup;
  usageCollection: UsageCollectionSetup;
}

const ROLLOUT_EVALUATION_PROBE_FLAGS = ['cloudExperiments.rolloutEvaluationProbe'] as const;

export class CloudExperimentsPlugin implements Plugin<void, void, CloudExperimentsPluginSetupDeps> {
  private readonly logger: Logger;
  private readonly metadataService: MetadataService;
  private readonly rolloutEvaluationProbeSubscriptions: Subscription[] = [];

  constructor(private readonly initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
    const config = initializerContext.config.get<CloudExperimentsConfigType>();

    this.metadataService = new MetadataService(
      { metadata_refresh_interval: config.metadata_refresh_interval },
      this.logger.get('metadata')
    );

    const hasProviderConfig = Boolean(
      config.launch_darkly || config.config_cat || config.confidence
    );
    if (!hasProviderConfig && !initializerContext.env.mode.dev) {
      // Devs might rely on `feature_flags.overrides` instead of a provider.
      throw new Error(
        'One of xpack.cloud_integrations.experiments.{launch_darkly,config_cat,confidence} configurations should exist'
      );
    }
  }

  public setup(core: CoreSetup, deps: CloudExperimentsPluginSetupDeps) {
    // Ideally we should have something like this for the browser as well.
    core.logging.configure(
      this.initializerContext.config.create<CloudExperimentsConfigType>().pipe(
        map(({ launch_darkly: { client_log_level: clientLogLevel = 'none' } = {} }) => {
          const logLevel = clientLogLevel.replace('none', 'off') as LogLevelId;
          return { loggers: [{ name: 'launch-darkly', level: logLevel, appenders: [] }] };
        })
      )
    );

    initializeMetadata({
      metadataService: this.metadataService,
      initializerContext: this.initializerContext,
      cloud: deps.cloud,
      featureFlags: core.featureFlags,
      logger: this.logger,
    });

    const providerAdapter = this.createProviderAdapter();
    const provider = providerAdapter && new ProviderWrapper(providerAdapter);
    if (provider) {
      core.featureFlags.setProvider(provider);
      // Called on every page render: failing here would break the UI, so fall back to the default values.
      core.featureFlags.setInitialFeatureFlagsGetter(async () => {
        try {
          return (await provider.getAllFlags(OpenFeature.getContext())) ?? {};
        } catch (error) {
          this.logger.warn(`Failed to get the initial feature flags: ${error}`);
          return {};
        }
      });
    }

    registerUsageCollector(deps.usageCollection, async () =>
      provider?.getAllFlags(OpenFeature.getContext())
    );
  }

  public start(core: CoreStart) {
    this.subscribeToRolloutEvaluationProbes(core);

    this.metadataService.start({
      hasDataFetcher: async () => await this.addHasDataMetadata(core),
    });
  }

  public stop() {
    this.rolloutEvaluationProbeSubscriptions.forEach((subscription) => subscription.unsubscribe());
    this.metadataService.stop();
  }

  private subscribeToRolloutEvaluationProbes(core: CoreStart): void {
    ROLLOUT_EVALUATION_PROBE_FLAGS.forEach((flagName) => {
      this.rolloutEvaluationProbeSubscriptions.push(
        core.featureFlags.getBooleanValue$(flagName, false).subscribe()
      );
    });
  }

  private createProviderAdapter(): ProviderAdapter | undefined {
    const {
      launch_darkly: ldConfig,
      confidence,
      config_cat: configCatConfig,
    } = this.initializerContext.config.get<CloudExperimentsConfigType>();
    const { packageInfo } = this.initializerContext.env;

    if (ldConfig) {
      return createLaunchDarklyAdapter({
        sdkKey: ldConfig.sdk_key,
        logger: this.logger.get('launch-darkly'),
        application: {
          id: 'kibana-server',
          version:
            packageInfo.buildFlavor === 'serverless' ? packageInfo.buildSha : packageInfo.version,
        },
      });
    }

    if (configCatConfig) {
      return createConfigCatAdapter({
        sdkKey: configCatConfig.sdk_key,
        logger: this.logger.get('config-cat'),
        pollIntervalSeconds: configCatConfig.poll_interval.asSeconds(),
      });
    }

    if (confidence) {
      return createConfidenceAdapter({
        providerOptions: {
          flagClientSecret: confidence.sdk_key,
          encryptionKey: confidence.encryption_key,
          stateUpdateInterval: confidence.poll_interval.asMilliseconds(),
        },
        getContext: () => OpenFeature.getContext(),
        logger: this.logger.get('confidence'),
      });
    }
  }

  private async addHasDataMetadata(core: CoreStart): Promise<{ has_data: boolean }> {
    const repo = core.savedObjects.createInternalRepository();
    const { total } = await repo.find({ type: DATA_VIEW_SAVED_OBJECT_TYPE, perPage: 0 });
    return { has_data: total > 0 };
  }
}
