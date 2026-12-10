/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { isNotFoundError, isResponseError } from '@kbn/es-errors';
import type { IndexStorageSettings, IStorageClient } from '@kbn/storage-adapter';
import { StorageIndexAdapter, types } from '@kbn/storage-adapter';
import type { OwnedService, Team } from '../../common/ownership';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';
import type { OwnershipStore, OwnershipStoredDoc } from './ownership_store';

/** Alias / template name. Must not be a prefix of another Nightshift storage name. */
export const OWNERSHIP_INDEX_NAME = '.kibana-nightshift-ownership';

/**
 * Mapping changes must stay additive: the adapter applies them with `putMapping`.
 * Teams and services are opaque blobs (`enabled: false`); listing filters in the client.
 */
export const ownershipStorageSettings = {
  name: OWNERSHIP_INDEX_NAME,
  schema: {
    properties: {
      spaceId: types.keyword({}),
      teams: types.object({ enabled: false }),
      services: types.object({ enabled: false }),
      updatedAt: types.date({}),
    },
  },
} satisfies IndexStorageSettings;

export type OwnershipStorageSettings = typeof ownershipStorageSettings;

/** Stored shape: `_id` is the Kibana space id; attributes live in `_source`. */
export interface OwnershipDocument {
  spaceId: string;
  teams: Team[];
  services?: OwnedService[];
  updatedAt: string;
}

export type OwnershipStorageClient = IStorageClient<OwnershipStorageSettings, OwnershipDocument>;

export const createOwnershipStorageClient = ({
  esClient,
  logger,
}: {
  esClient: ElasticsearchClient;
  logger: Logger;
}): OwnershipStorageClient => {
  const adapter = new StorageIndexAdapter<OwnershipStorageSettings, OwnershipDocument>(
    esClient,
    logger,
    ownershipStorageSettings
  );
  return adapter.getClient();
};

const toAttributes = (doc: OwnershipDocument): NightshiftOwnershipAttributes => ({
  teams: doc.teams ?? [],
  ...(doc.services && doc.services.length > 0 ? { services: doc.services } : {}),
});

const toDocument = (
  spaceId: string,
  attributes: NightshiftOwnershipAttributes
): OwnershipDocument => ({
  spaceId,
  teams: attributes.teams,
  ...(attributes.services && attributes.services.length > 0
    ? { services: attributes.services }
    : {}),
  updatedAt: new Date().toISOString(),
});

/**
 * One ownership document per Kibana space in `.kibana-nightshift-ownership`. Path A is ES-only:
 * the Saved Object type stays registered but unused so a morning purge + rescan fills this index.
 */
export const createOwnershipEsStore = ({
  getEsClient,
  logger,
}: {
  getEsClient: () => ElasticsearchClient;
  logger: Logger;
}): OwnershipStore => {
  let client: OwnershipStorageClient | undefined;
  const storage = (): OwnershipStorageClient => {
    if (!client) {
      client = createOwnershipStorageClient({ esClient: getEsClient(), logger });
    }
    return client;
  };

  return {
    read: async (spaceId): Promise<OwnershipStoredDoc | undefined> => {
      try {
        const hit = await storage().get({ id: spaceId, seq_no_primary_term: true });
        if (!hit._source) {
          return undefined;
        }
        return {
          attributes: toAttributes(hit._source),
          ...(typeof hit._seq_no === 'number' && typeof hit._primary_term === 'number'
            ? { seqNo: hit._seq_no, primaryTerm: hit._primary_term }
            : {}),
        };
      } catch (error) {
        if (isNotFoundError(error)) {
          return undefined;
        }
        // Empty index / missing alias before the first write: treat as empty space.
        if (isResponseError(error) && error.statusCode === 404) {
          return undefined;
        }
        throw error;
      }
    },

    write: async (spaceId, attributes, occ) => {
      const document = toDocument(spaceId, attributes);
      if (occ) {
        await storage().index({
          id: spaceId,
          document,
          refresh: 'wait_for',
          if_seq_no: occ.seqNo,
          if_primary_term: occ.primaryTerm,
        });
        return;
      }
      // First write for this space: create so a concurrent create 409s instead of overwriting.
      await storage().index({
        id: spaceId,
        document,
        refresh: 'wait_for',
        op_type: 'create',
      });
    },

    delete: async (spaceId) => {
      const result = await storage().delete({ id: spaceId, refresh: 'wait_for' });
      if (result.result === 'not_found') {
        return;
      }
    },
  };
};
