/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_SIGNALS_INDEX, SIGNALS_INDEX_KEY } from '../common/constants';
import { DEFAULT_ALERT_SAMPLE_SIZE } from './lib/entity_analytics/risk_score/constants';
import type { ExperimentalFeatures } from '../common/experimental_features';
import { parseExperimentalConfigValue } from '../common/experimental_features';
import { getDefaultConfigSettings } from '../common/config_settings';
import type { ConfigType } from './config';
import { duration } from 'moment';

export const createMockConfig = (): ConfigType => {
  const enableExperimental: Array<keyof ExperimentalFeatures> = [];

  return {
    [SIGNALS_INDEX_KEY]: DEFAULT_SIGNALS_INDEX,
    maxRuleImportExportSize: 10000,
    maxRuleImportPayloadBytes: 10485760,
    maxTimelineImportExportSize: 10000,
    maxTimelineImportPayloadBytes: 10485760,
    enableExperimental,
    packagerTaskInterval: '60s',
    packagerTaskTimeout: '5m',
    packagerTaskPackagePolicyUpdateBatchSize: 10,
    completeExternalResponseActionsTaskInterval: '60s',
    completeExternalResponseActionsTaskTimeout: '20m',
    prebuiltRulesPackageVersion: '',
    alertMergeStrategy: 'missingFields',
    alertIgnoreFields: [],
    maxUploadResponseActionFileBytes: 26214400,
    maxEndpointScriptFileSize: 26214400,
    disableEndpointRuleAutoInstall: false,
    settings: getDefaultConfigSettings(),
    experimentalFeatures: parseExperimentalConfigValue(enableExperimental).features,
    enabled: true,
    enableUiSettingsValidations: false,
    entityAnalytics: {
      riskEngine: {
        alertSampleSizePerShard: DEFAULT_ALERT_SAMPLE_SIZE,
        esqlProfiling: true,
        esqlProfilingInterval: 20,
      },
      blastRadius: {
        requestsInFlight: 1,
        maxRelationshipsRead: 100_000_000,
        runRecord: false,
      },
      graphDailyJob: {
        requestsInFlight: 1,
        maxEntities: 10_000_000,
        maxRelationshipsRead: 100_000_000,
        fixes: 10,
        passes: 20,
        riskTolerance: 0.001,
        memoryReserveMb: 256,
        estimatedBytesPerEntity: 250,
      },
      assetCriticality: {
        csvUpload: {
          errorRetries: 3,
          maxBulkRequestBodySizeBytes: 10_485_760,
        },
      },
      alertEntityIdBackfill: {
        enabled: true,
      },
      entityStore: {
        frequency: duration('1m'),
        syncDelay: duration('5m'),
        developer: {
          pipelineDebugMode: false,
        },
      },
      monitoring: {
        privileges: {
          users: {
            maxPrivilegedUsersAllowed: 10000,
            csvUpload: {
              errorRetries: 3,
              maxBulkRequestBodySizeBytes: 10_485_760,
            },
          },
        },
      },
    },
  };
};

const withExperimentalFeature = (
  config: ConfigType,
  feature: keyof ExperimentalFeatures
): ConfigType => {
  const enableExperimental = config.enableExperimental.concat(feature);
  return {
    ...config,
    enableExperimental,
    experimentalFeatures: parseExperimentalConfigValue(enableExperimental).features,
  };
};

export const configMock = {
  createDefault: createMockConfig,
  withExperimentalFeature,
};
