/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client as EsClient } from '@elastic/elasticsearch';
import type { ChangeHistoryDocument } from '@kbn/change-history';
import { DATA_STREAM_NAME as CHANGE_HISTORY_DATA_STREAM } from '@kbn/change-history';
import { SYSTEM_INDICES_SUPERUSER, SYSTEM_INDICES_SUPERUSER_PASSWORD } from '@kbn/es';
import type { ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { createEsClientForTesting } from '@kbn/test-es-server';
import {
  DISCOVER_SESSION_HISTORY_DATASET,
  DISCOVER_SESSION_HISTORY_MODULE,
  DISCOVER_SESSION_HISTORY_OBJECT_TYPE,
} from '../../../../../server/change_history/constants';

const SYSTEM_INDICES_SUPERUSER_ROLE = 'system_indices_superuser';
const POLL_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 500;

export interface DiscoverSessionHistoryService {
  /** Change history events of a session in a space, oldest first. */
  find: (sessionId: string, spaceId?: string) => Promise<ChangeHistoryDocument[]>;
  /** Polls until the session has at least `min` events in the space. */
  waitForAtLeast: (
    sessionId: string,
    min: number,
    spaceId?: string
  ) => Promise<ChangeHistoryDocument[]>;
  /** Removes the history of the given sessions only. */
  cleanUp: (sessionIds: string[]) => Promise<void>;
}

const DEFAULT_SPACE_ID = 'default';

/**
 * `.kibana_change_history` is a restricted system data stream, so it is read with a
 * `system_indices_superuser` client that sends the Kibana product-origin header. The native user
 * is pre-provisioned on local serverless; on stateful it is created here.
 */
const createHistoryEsClient = async (
  esClient: EsClient,
  config: ScoutTestConfig
): Promise<EsClient> => {
  if (!config.serverless) {
    await esClient.security.putRole({
      name: SYSTEM_INDICES_SUPERUSER_ROLE,
      refresh: 'wait_for',
      cluster: ['all'],
      indices: [{ names: ['*'], privileges: ['all'], allow_restricted_indices: true }],
      applications: [{ application: '*', privileges: ['*'], resources: ['*'] }],
      run_as: ['*'],
    });
    await esClient.security.putUser({
      username: SYSTEM_INDICES_SUPERUSER,
      refresh: 'wait_for',
      password: SYSTEM_INDICES_SUPERUSER_PASSWORD,
      roles: [SYSTEM_INDICES_SUPERUSER_ROLE],
    });
  }

  return createEsClientForTesting({
    esUrl: config.hosts.elasticsearch,
    authOverride: {
      username: SYSTEM_INDICES_SUPERUSER,
      password: SYSTEM_INDICES_SUPERUSER_PASSWORD,
    },
    isCloud: config.isCloud,
  }).child({ headers: { 'x-elastic-product-origin': 'kibana' } });
};

export const getDiscoverSessionHistoryService = ({
  esClient,
  config,
}: {
  esClient: EsClient;
  config: ScoutTestConfig;
}): DiscoverSessionHistoryService => {
  let historyClient: Promise<EsClient> | undefined;
  const getClient = () => (historyClient ??= createHistoryEsClient(esClient, config));

  const baseFilter = [
    { term: { 'event.module': DISCOVER_SESSION_HISTORY_MODULE } },
    { term: { 'event.dataset': DISCOVER_SESSION_HISTORY_DATASET } },
    { term: { 'object.type': DISCOVER_SESSION_HISTORY_OBJECT_TYPE } },
  ];

  const find: DiscoverSessionHistoryService['find'] = async (
    sessionId,
    spaceId = DEFAULT_SPACE_ID
  ) => {
    const client = await getClient();
    await client.indices.refresh({ index: CHANGE_HISTORY_DATA_STREAM, ignore_unavailable: true });
    const result = await client.search<ChangeHistoryDocument>({
      index: CHANGE_HISTORY_DATA_STREAM,
      query: {
        bool: {
          filter: [
            ...baseFilter,
            { term: { 'object.id': sessionId } },
            { term: { 'kibana.space_ids': spaceId } },
          ],
        },
      },
      sort: [{ 'object.sequence': 'asc' }],
      size: 100,
    });
    return result.hits.hits.map((hit) => hit._source as ChangeHistoryDocument);
  };

  const waitForAtLeast: DiscoverSessionHistoryService['waitForAtLeast'] = async (
    sessionId,
    min,
    spaceId = DEFAULT_SPACE_ID
  ) => {
    await expect
      .poll(() => find(sessionId, spaceId).then((events) => events.length), {
        timeout: POLL_TIMEOUT_MS,
        intervals: [POLL_INTERVAL_MS],
      })
      .toBeGreaterThanOrEqual(min);
    return find(sessionId, spaceId);
  };

  const cleanUp: DiscoverSessionHistoryService['cleanUp'] = async (sessionIds) => {
    if (sessionIds.length === 0) return;
    const client = await getClient();
    // Events are logged without a refresh, so make them searchable before deleting by query
    await client.indices.refresh({ index: CHANGE_HISTORY_DATA_STREAM, ignore_unavailable: true });
    await client.deleteByQuery({
      index: CHANGE_HISTORY_DATA_STREAM,
      query: { bool: { filter: [...baseFilter, { terms: { 'object.id': sessionIds } }] } },
      refresh: true,
      ignore_unavailable: true,
    });
  };

  return { find, waitForAtLeast, cleanUp };
};
