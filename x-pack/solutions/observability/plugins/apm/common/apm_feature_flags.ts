/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mapValues } from 'lodash';

export enum ApmFeatureFlagName {
  AgentConfigurationAvailable = 'agentConfigurationAvailable',
  ConfigurableIndicesAvailable = 'configurableIndicesAvailable',
  InfrastructureTabAvailable = 'infrastructureTabAvailable',
  InfraUiAvailable = 'infraUiAvailable',
  MigrationToFleetAvailable = 'migrationToFleetAvailable',
  SourcemapApiAvailable = 'sourcemapApiAvailable',
  StorageExplorerAvailable = 'storageExplorerAvailable',
  RuleFormV2Enabled = 'ruleFormV2Enabled',
}

const apmFeatureFlagMap = {
  [ApmFeatureFlagName.AgentConfigurationAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.ConfigurableIndicesAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.InfrastructureTabAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.InfraUiAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.MigrationToFleetAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.SourcemapApiAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.StorageExplorerAvailable]: {
    default: true,
  },
  [ApmFeatureFlagName.RuleFormV2Enabled]: {
    default: false,
  },
};

type ApmFeatureFlagMap = typeof apmFeatureFlagMap;

export type ApmFeatureFlags = {
  [TApmFeatureFlagName in keyof ApmFeatureFlagMap]: ValueOfApmFeatureFlag<TApmFeatureFlagName>;
};

export type ValueOfApmFeatureFlag<TApmFeatureFlagName extends ApmFeatureFlagName> =
  ApmFeatureFlagMap[TApmFeatureFlagName]['default'];

export function getApmFeatureFlags(): ApmFeatureFlags {
  return mapValues(apmFeatureFlagMap, (value, key) => value.default);
}

/**
 * The constants below are for feature flags defined using the Feature Flags service
 * (https://github.com/elastic/kibana/tree/main/src/core/packages/feature-flags#readme)
 */

// to be removed in https://github.com/elastic/kibana/issues/300607
export const APM_SERVICE_MAP_GROUPING_ENABLED_FEATURE_FLAG_KEY = 'apm.serviceMapGroupingEnabled';

// Off (fallback false) until https://github.com/elastic/kibana/issues/302264 turns it on for Serverless
export const APM_MANAGED_TAIL_SAMPLING_ENABLED_FEATURE_FLAG_KEY = 'apm.managedTailSamplingEnabled';

// Not a flag of APM's own: the one that gates the traces latency map in Discover
// (`FEATURE_FLAGS.IS_TRACES_LATENCY_MAP_ENABLED` in @kbn/unified-chart-section-viewer).
export const OBSERVABILITY_TRACES_LATENCY_MAP_ENABLED_FEATURE_FLAG_KEY =
  'observability.tracesLatencyMapEnabled';

// Off (fallback false) until Managed RUM is generally available
export const APM_MANAGED_RUM_ENABLED_FEATURE_FLAG_KEY = 'apm.managedRumEnabled';
