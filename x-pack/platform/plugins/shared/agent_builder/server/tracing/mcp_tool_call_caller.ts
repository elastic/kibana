/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Span } from '@opentelemetry/api';
import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-server';
import { UserAttributes } from '@kbn/inference-tracing';
import { getUserFromRequest } from '../services/utils';
import { getUserAgent } from '../utils/user_agent';
import { API_KEY_ID_ATTR, API_KEY_NAME_ATTR, USER_AGENT_ORIGINAL_ATTR } from './attributes';
import type { TracingPrivacySettings } from './privacy_settings';
import { loadTracedUserProfile } from './traced_user_profile';

export interface McpToolCallCaller {
  userId?: string;
  username?: string;
  email?: string;
  fullName?: string;
  apiKeyId?: string;
  apiKeyName?: string;
  userAgent?: string;
}

/**
 * Resolves who made an MCP tool call: the user, the API key they authenticated with, and their client.
 * Resolves to an empty caller when the identity cannot be read.
 */
export const loadMcpToolCallCaller = async ({
  request,
  security,
  esClient,
  userProfile,
  privacySettings,
  logger,
}: {
  request: KibanaRequest;
  security: SecurityServiceStart;
  esClient: ElasticsearchClient;
  userProfile: Pick<UserProfileServiceStart, 'bulkGet'>;
  privacySettings: TracingPrivacySettings;
  logger: Logger;
}): Promise<McpToolCallCaller> => {
  // Known without a lookup, so kept when the user cannot be resolved.
  const caller: McpToolCallCaller = { userAgent: getUserAgent(request) };
  try {
    const { id: apiKeyId, name: apiKeyName } =
      security.authc.getCurrentUser(request)?.api_key ?? {};
    Object.assign(caller, { apiKeyId, apiKeyName });

    const { id: userId, username } = await getUserFromRequest({ request, security, esClient });
    const { email, fullName } = await loadTracedUserProfile({
      userId,
      privacySettings,
      userProfile,
      logger,
    });

    return { ...caller, userId, username, email, fullName };
  } catch (error) {
    // Tracing must never fail the call it describes.
    logger.warn(`Failed to resolve the caller of an MCP tool call for tracing: ${error.message}`);
    return caller;
  }
};

/**
 * Records the caller of an MCP tool call on its span.
 */
export const setMcpToolCallCallerAttributes = (span: Span, caller: McpToolCallCaller): void => {
  const attributes = {
    [UserAttributes.UserId]: caller.userId,
    [UserAttributes.UserName]: caller.username,
    [UserAttributes.UserEmail]: caller.email,
    [UserAttributes.UserFullName]: caller.fullName,
    [API_KEY_ID_ATTR]: caller.apiKeyId,
    [API_KEY_NAME_ATTR]: caller.apiKeyName,
    [USER_AGENT_ORIGINAL_ATTR]: caller.userAgent,
  };

  for (const [key, value] of Object.entries(attributes)) {
    if (value) {
      span.setAttribute(key, value);
    }
  }
};
