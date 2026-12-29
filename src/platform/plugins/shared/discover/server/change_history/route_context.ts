/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  IKibanaResponse,
  KibanaResponseFactory,
  RequestHandlerContext,
} from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { AuthzDisabled } from '@kbn/core-security-server';
import type { ChangeHistoryClient } from '@kbn/change-history';
import { SavedSearchType } from '@kbn/saved-search-plugin/common';
import type { DiscoverSessionAttributes } from '@kbn/saved-search-plugin/server';
import { getChangeHistoryClient } from './change_history_service';

const DEFAULT_SPACE_ID = 'default';

export const CHANGE_HISTORY_ROUTE_SECURITY = {
  authz: AuthzDisabled.delegateToSOClient,
} as const;

export const CHANGE_HISTORY_ROUTE_CONFIG = {
  access: 'internal',
  security: CHANGE_HISTORY_ROUTE_SECURITY,
} as const;

export type ChangeHistoryContext =
  | { failed: true; response: IKibanaResponse }
  | { failed?: false; client: ChangeHistoryClient; spaceId: string; currentSequence?: number };

/**
 * Checks access to the target session, then resolves
 * the change history client, the space and the session's current history sequence. History is read
 * with an internal client, so access to the session itself must be verified here.
 * Returns the response to send when the request cannot be served.
 */
export const getChangeHistoryContext = async (
  requestContext: RequestHandlerContext,
  response: KibanaResponseFactory,
  sessionId: string
): Promise<ChangeHistoryContext> => {
  const { core } = await requestContext.resolve(['core']);
  const spaceId = core.savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;

  let currentSequence: number | undefined;
  try {
    const { attributes } = await core.savedObjects.client.get<DiscoverSessionAttributes>(
      SavedSearchType,
      sessionId
    );
    currentSequence = attributes.historySequence;
  } catch (e) {
    if (SavedObjectsErrorHelpers.isNotFoundError(e))
      return { failed: true, response: response.notFound() };
    if (SavedObjectsErrorHelpers.isForbiddenError(e))
      return { failed: true, response: response.forbidden() };
    throw e;
  }

  try {
    const client = await getChangeHistoryClient();
    return { client, spaceId, currentSequence };
  } catch {
    return {
      failed: true,
      response: response.customError({
        statusCode: 503,
        body: { message: 'Change history service is not ready' },
      }),
    };
  }
};
