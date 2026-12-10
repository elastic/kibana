/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { KbnClient } from '@kbn/scout';
import { getPlaywrightTagsFor, tags } from '@kbn/scout';
import { DISCOVER_SESSION_API_VERSION } from '../../../../../common/constants';
import type { DiscoverSessionHistoryService } from './change_history';

// `.kibana_change_history` is a restricted system stream, readable through the native
// `system_indices_superuser` on stateful and local serverless, but not on cloud serverless (MKI).
export const HISTORY_TEST_TAGS = [
  ...tags.stateful.all,
  ...getPlaywrightTagsFor('serverless', 'search', 'local'),
];

export const BASE_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
} as const;

export const COMMON_HEADERS = {
  ...BASE_HEADERS,
  'elastic-api-version': DISCOVER_SESSION_API_VERSION,
} as const;

export const createId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const buildSession = (title: string) => ({
  title,
  tabs: [
    {
      id: 'main',
      label: 'Main',
      data_source: { type: 'esql', query: 'FROM logs-* | LIMIT 10' },
    },
  ],
});

/**
 * Removes the sessions a suite created and their history. History cleanup runs even if deleting
 * the sessions fails, and a failed session delete is reported instead of ignored.
 */
export const cleanUpSessions = async ({
  kbnClient,
  history,
  sessionIds,
  space,
}: {
  kbnClient: KbnClient;
  history: DiscoverSessionHistoryService;
  sessionIds: string[];
  /** Space the sessions live in; defaults to the default space. */
  space?: string;
}): Promise<void> => {
  try {
    const { deleted, missing } = await kbnClient.savedObjects.bulkDelete({
      objects: sessionIds.map((id) => ({ type: 'search', id })),
      space,
    });
    if (deleted + missing !== sessionIds.length) {
      throw new Error(
        `Expected ${sessionIds.length} Discover sessions to be deleted or missing, got ${deleted} deleted and ${missing} missing`
      );
    }
  } finally {
    await history.cleanUp(sessionIds);
  }
};
