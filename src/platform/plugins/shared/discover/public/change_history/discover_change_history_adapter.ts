/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  mapChangeHistoryHttpError,
  type ChangeHistoryAdapter,
  type ChangeHistoryDetail,
  type ListChangeHistoryResult,
} from '@kbn/change-history-ui';
import { buildPath, type HttpSetup } from '@kbn/core-http-browser';
import {
  DISCOVER_SESSION_HISTORY_API_PATH,
  DISCOVER_SESSION_INTERNAL_API_VERSION as version,
} from '../../common/constants';

const CHANGE_PATH = `${DISCOVER_SESSION_HISTORY_API_PATH}/{changeId}`;

export const createDiscoverChangeHistoryAdapter = ({
  http,
  canRestore,
  onRestored,
}: {
  http: HttpSetup;
  canRestore: boolean;
  /** Called once the session was restored on the server, so the app can load it. */
  onRestored: () => Promise<unknown>;
}): ChangeHistoryAdapter => ({
  listChanges: async ({ objectId, page, signal }) => {
    try {
      return await http.get<ListChangeHistoryResult>(
        buildPath(DISCOVER_SESSION_HISTORY_API_PATH, { id: objectId }),
        // the API is 1-indexed, the adapter is 0-indexed
        { query: { page: page.index + 1, per_page: page.size }, version, signal }
      );
    } catch (error) {
      throw mapChangeHistoryHttpError(error);
    }
  },
  getChange: async ({ objectId, changeId, signal }) => {
    try {
      return await http.get<ChangeHistoryDetail>(
        buildPath(CHANGE_PATH, { id: objectId, changeId }),
        { version, signal }
      );
    } catch (error) {
      throw mapChangeHistoryHttpError(error);
    }
  },
  restoreChange: canRestore
    ? async ({ objectId, changeId, signal }) => {
        try {
          await http.post(buildPath(`${CHANGE_PATH}/_restore`, { id: objectId, changeId }), {
            version,
            signal,
          });
        } catch (error) {
          throw mapChangeHistoryHttpError(error);
        }
        await onRestored();
      }
    : undefined,
});
