/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceServerSetup, InferenceServerStart } from './types';

const createSetupContractMock = (): jest.Mocked<InferenceServerSetup> => {
  return {
    registerFeatureEndpointResolver: jest.fn(),
  };
};

const createStartContractMock = (): jest.Mocked<InferenceServerStart> => {
  return {
    getClient: jest.fn(),
    getChatModel: jest.fn(),
    resolveFeatureConnector: jest.fn(),
    getConnectorList: jest.fn(),
    getDefaultConnector: jest.fn(),
    getConnectorById: jest.fn(),
    getConnectorsByIds: jest.fn(),
    getClientWithoutRequest: jest.fn(),
    getConnectorByIdWithoutClientRequest: jest.fn(),
    getInferenceEndpointById: jest.fn(),
    getTokenBudgetStatus: jest.fn().mockResolvedValue([]),
    installTokenUsageDashboard: jest.fn(),
  };
};

export const inferenceMock = {
  createSetupContract: createSetupContractMock,
  createStartContract: createStartContractMock,
};
