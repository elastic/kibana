/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlExecutionRepository } from './esql_execution_repository';

export const createEsqlExecutionRepositoryMock = (): jest.Mocked<EsqlExecutionRepository> =>
  ({
    grantApiKey: jest.fn().mockResolvedValue({ id: 'new-key-id', apiKey: 'new-key' }),
    create: jest.fn().mockResolvedValue(undefined),
    bulkGet: jest.fn().mockResolvedValue(new Map()),
    getDecryptedApiKey: jest.fn().mockResolvedValue(undefined),
    updateProgress: jest.fn().mockResolvedValue(undefined),
    invalidateApiKey: jest.fn().mockResolvedValue(undefined),
    invalidateAndDelete: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<EsqlExecutionRepository>;
