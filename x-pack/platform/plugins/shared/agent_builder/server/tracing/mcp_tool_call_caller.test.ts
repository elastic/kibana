/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import { getUserFromRequest } from '../services/utils';
import { loadMcpToolCallCaller } from './mcp_tool_call_caller';
import { DISABLED_TRACING_SETTINGS } from './privacy_settings';

jest.mock('../services/utils');

describe('loadMcpToolCallCaller', () => {
  it('keeps the API key and the client of the caller when the user cannot be resolved', async () => {
    jest.mocked(getUserFromRequest).mockRejectedValue(new Error('lookup failed'));
    const security = securityServiceMock.createStart();
    jest.mocked(security.authc.getCurrentUser).mockReturnValue({
      username: 'jane',
      api_key: { id: 'key-id', name: 'claude-code-key' },
    } as AuthenticatedUser);

    const caller = await loadMcpToolCallCaller({
      request: httpServerMock.createKibanaRequest({ headers: { 'user-agent': 'claude-code/2.1' } }),
      security,
      esClient: elasticsearchServiceMock.createElasticsearchClient(),
      userProfile: { bulkGet: jest.fn() },
      privacySettings: { ...DISABLED_TRACING_SETTINGS, enabled: true, includeUserData: true },
      logger: loggingSystemMock.createLogger(),
    });

    expect(caller).toEqual({
      apiKeyId: 'key-id',
      apiKeyName: 'claude-code-key',
      userAgent: 'claude-code/2.1',
    });
  });
});
