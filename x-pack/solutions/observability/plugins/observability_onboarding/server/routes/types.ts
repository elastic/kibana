/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
} from '@kbn/core/server';
import { z, boundedString, unboundedString, lazySchema } from '@kbn/zod/v4';
import type { ObservabilityOnboardingServerRouteRepository } from '.';
import type { EsLegacyConfigService } from '../services/es_legacy_config_service';
import type {
  ObservabilityOnboardingPluginSetupDependencies,
  ObservabilityOnboardingPluginStartDependencies,
  ObservabilityOnboardingRequestHandlerContext,
} from '../types';
import type { ObservabilityOnboardingConfig } from '../config';

export type { ObservabilityOnboardingServerRouteRepository };

export interface ObservabilityOnboardingRouteHandlerResources {
  context: ObservabilityOnboardingRequestHandlerContext;
  logger: Logger;
  request: KibanaRequest;
  response: KibanaResponseFactory;
  plugins: {
    [key in keyof ObservabilityOnboardingPluginSetupDependencies]: {
      setup: Required<ObservabilityOnboardingPluginSetupDependencies>[key];
      start: () => Promise<Required<ObservabilityOnboardingPluginStartDependencies>[key]>;
    };
  };
  core: {
    setup: CoreSetup;
    start: () => Promise<CoreStart>;
  };
  config: ObservabilityOnboardingConfig;
  kibanaVersion: string;
  services: {
    esLegacyConfigService: EsLegacyConfigService;
  };
}

export interface ObservabilityOnboardingRouteCreateOptions {
  xsrfRequired?: boolean;
}

export const IntegrationRT = lazySchema(() =>
  z.object({
    installSource: z.union([z.literal('registry'), z.literal('custom')]),
    pkgName: boundedString({ maxLength: 256 }),
    pkgVersion: boundedString({ maxLength: 64 }),
    title: boundedString({ maxLength: 512 }),
    config: unboundedString({ reason: 'Elastic Agent integration YAML config can exceed 64KB' }),
    dataStreams: z
      .array(
        z.object({
          type: boundedString({ maxLength: 128 }),
          dataset: boundedString({ maxLength: 256 }),
        })
      )
      .max(500),
    kibanaAssets: z
      .array(
        z.object({
          type: boundedString({ maxLength: 128 }),
          id: boundedString({ maxLength: 256 }),
        })
      )
      .max(1000),
    metadata: z.object({ hostname: boundedString({ maxLength: 512 }) }).optional(),
  })
);

export type InstalledIntegration = z.infer<typeof IntegrationRT>;

export const LogsDetectLoadingStepPayloadRT = lazySchema(() =>
  z.object({
    os: boundedString({ maxLength: 128 }),
    arch: boundedString({ maxLength: 128 }),
  })
);

export const ElasticAgentStepPayloadRT = lazySchema(() =>
  z.object({
    agentId: boundedString({ maxLength: 256 }),
  })
);

export type ElasticAgentStepPayload = z.infer<typeof ElasticAgentStepPayloadRT>;

export const InstallIntegrationsStepPayloadRT = lazySchema(() => z.array(IntegrationRT).max(100));

export type InstallIntegrationsStepPayload = z.infer<typeof InstallIntegrationsStepPayloadRT>;

export const StepProgressPayloadRT = lazySchema(() =>
  z.union([
    LogsDetectLoadingStepPayloadRT,
    ElasticAgentStepPayloadRT,
    InstallIntegrationsStepPayloadRT,
  ])
);

export type StepProgressPayload = z.infer<typeof StepProgressPayloadRT>;
