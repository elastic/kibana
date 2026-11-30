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
import { LaunchDarklyProvider } from '@launchdarkly/openfeature-node-server';
import { PollingMode } from '@configcat/sdk';
import type { LogLevelId } from '@kbn/logging';
import type { UsageCollectionSetup } from '@kbn/usage-collection-plugin/server';
import type { CloudSetup } from '@kbn/cloud-plugin/server';
import { DATA_VIEW_SAVED_OBJECT_TYPE } from '@kbn/data-views-plugin/common';
import { ConfigCatLoggerWrapper } from './configcat_logger_wrapper';
import { ConfigCatProviderWrapper } from './configcat_provider_wrapper';
import { ConfidenceProviderWrapper } from './confidence_provider_wrapper';
import { initializeMetadata, MetadataService } from '../common/metadata_service';
import { getAllFlags, registerUsageCollector } from './usage';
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

    const openFeatureProvider = this.createOpenFeatureProvider();
    if (openFeatureProvider) {
      core.featureFlags.setProvider(openFeatureProvider.provider);
      core.featureFlags.setInitialFeatureFlagsGetter(async () => openFeatureProvider.getAllFlags());
    }

    registerUsageCollector(deps.usageCollection, async () => openFeatureProvider?.getAllFlags());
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

  private createOpenFeatureProvider() {
    const {
      launch_darkly: ldConfig,
      confidence,
      config_cat: configCatConfig,
    } = this.initializerContext.config.get<CloudExperimentsConfigType>();

    if (ldConfig) {
      const provider = new LaunchDarklyProvider(ldConfig.sdk_key, {
        logger: this.logger.get('launch-darkly'),
        application: {
          id: 'kibana-server',
          version:
            this.initializerContext.env.packageInfo.buildFlavor === 'serverless'
              ? this.initializerContext.env.packageInfo.buildSha
              : this.initializerContext.env.packageInfo.version,
        },
      });
      return {
        provider,
        getAllFlags: async () => {
          const context = OpenFeature.getContext();
          const { flags } = await getAllFlags(provider.getClient(), context);
          return flags;
        },
      };
    }

    if (configCatConfig) {
      const provider = ConfigCatProviderWrapper.create(
        configCatConfig.sdk_key,
        PollingMode.AutoPoll,
        {
          logger: new ConfigCatLoggerWrapper(this.logger.get('config-cat')),
          pollIntervalSeconds: configCatConfig.poll_interval.asSeconds(),
        }
      );
      return {
        provider,
        getAllFlags: async () => {
          return provider.getAllFlags(OpenFeature.getContext());
        },
      };
    }

    if (confidence) {
      const provider = new ConfidenceProviderWrapper({
        flagClientSecret: confidence.sdk_key,
        encryptionKey: confidence.encryption_key,
        stateUpdateInterval: confidence.poll_interval.asMilliseconds(),
      });
      return {
        provider,
        getAllFlags: async () => {
          return provider.getAllFlags(OpenFeature.getContext());
        },
      };
    }
  }

  private async addHasDataMetadata(core: CoreStart): Promise<{ has_data: boolean }> {
    const repo = core.savedObjects.createInternalRepository();
    const { total } = await repo.find({ type: DATA_VIEW_SAVED_OBJECT_TYPE, perPage: 0 });
    return { has_data: total > 0 };
  }
}
