/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsqlRollupApiKeyService } from './esql_rollup_api_key';

export const createEsqlRollupApiKeyServiceMock = (): jest.Mocked<EsqlRollupApiKeyService> =>
  ({
    grant: jest.fn().mockResolvedValue({ id: 'new-key-id', apiKey: 'new-key' }),
    store: jest.fn().mockResolvedValue(undefined),
    getDecrypted: jest.fn().mockResolvedValue(undefined),
    invalidate: jest.fn().mockResolvedValue(undefined),
    invalidateAndDelete: jest.fn().mockResolvedValue(undefined),
  }) as unknown as jest.Mocked<EsqlRollupApiKeyService>;
