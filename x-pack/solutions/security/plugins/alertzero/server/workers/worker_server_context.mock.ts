/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { ALERTZERO_FEATURE_FLAGS } from '.';
import { createAlertZeroFeatureFlagValues } from '../feature_flags';
import type { WorkerServerContext } from './types';

const notStarted = (): never => {
  throw new Error('not started');
};

/**
 * A context as it is before `start`, unless overridden: required services throw, optional ones
 * return `undefined`, and an undeclared flag throws, as in production.
 */
export const createWorkerServerContextMock = (
  overrides: Partial<WorkerServerContext> = {}
): WorkerServerContext => ({
  logger: loggerMock.create(),
  getActionsService: jest.fn(notStarted),
  getConversations: jest.fn(notStarted),
  getProposalsPlugin: jest.fn(notStarted),
  getContextEngine: jest.fn(() => undefined),
  getPrincipal: jest.fn(() => null),
  getInference: jest.fn(() => undefined),
  getSearchInferenceEndpoints: jest.fn(() => undefined),
  getMitreDataClient: jest.fn(() => undefined),
  getFleetAgentService: jest.fn(() => undefined),
  getTaskManager: jest.fn(notStarted),
  getWorkflowsManagement: jest.fn(() => undefined),
  getInternalEsClient: jest.fn(notStarted),
  isContextEngineEnabled: jest.fn(async () => false),
  assertStarted: jest.fn(notStarted),
  getFeatureFlag: jest.fn(createAlertZeroFeatureFlagValues(ALERTZERO_FEATURE_FLAGS).get),
  ...overrides,
});
