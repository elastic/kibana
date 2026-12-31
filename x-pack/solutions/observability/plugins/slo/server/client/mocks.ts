/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServiceMock,
  savedObjectsClientMock,
} from '@kbn/core/server/mocks';
import { rulesClientMock } from '@kbn/alerting-plugin/server/rules_client.mock';
import { createSloTelemetryReporterMock } from '../lib/telemetry/slo_telemetry_service.mock';
import {
  createSLORepositoryMock,
  createSLOSettingsRepositoryMock,
  createSummaryTransformManagerMock,
  createTransformManagerMock,
} from '../services/mocks';

export const createSloClientScopedClientsMock = () => ({
  scopedClusterClient: elasticsearchServiceMock.createScopedClusterClient(),
  internalSoClient: savedObjectsClientMock.create(),
  spaceId: 'my-space',
  repository: createSLORepositoryMock(),
  settingsRepository: createSLOSettingsRepositoryMock(),
  transformManager: createTransformManagerMock(),
  summaryTransformManager: createSummaryTransformManagerMock(),
  telemetry: createSloTelemetryReporterMock(),
  username: 'elastic',
  basePath: httpServiceMock.createBasePath(),
  getRulesClient: jest.fn().mockResolvedValue(rulesClientMock.create()),
});
