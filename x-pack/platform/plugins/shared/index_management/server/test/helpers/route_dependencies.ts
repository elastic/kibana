/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { handleEsError } from '../../shared_imports';
import { IndexDataEnricher } from '../../services';
import type { RouteDependencies } from '../../types';

export const routeDependencies: Omit<RouteDependencies, 'router'> = {
  logger: loggingSystemMock.createLogger(),
  config: {
    isSecurityEnabled: jest.fn().mockReturnValue(true),
    isLegacyTemplatesEnabled: true,
    isIndexStatsEnabled: true,
    isSizeAndDocCountEnabled: false,
    isVectorCountEnabled: false,
    isDataStreamStatsEnabled: true,
    enableMappingsSourceFieldSection: true,
    enableTogglingDataRetention: true,
    enableProjectLevelRetentionChecks: false,
    enableFailureStoreRetentionDisabling: true,
  },
  indexDataEnricher: new IndexDataEnricher(),
  lib: {
    handleEsError,
  },
};
