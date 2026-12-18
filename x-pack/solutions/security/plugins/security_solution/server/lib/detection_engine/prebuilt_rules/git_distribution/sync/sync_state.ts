/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract, SavedObjectsType } from '@kbn/core/server';
import { schema } from '@kbn/config-schema';
import { SECURITY_SOLUTION_SAVED_OBJECT_INDEX } from '@kbn/core-saved-objects-server';
import type { FeedLinks } from '../content_source';

export const LIBRARY_SYNC_STATE_SO_TYPE = 'security-rule-library-sync-state';

export type LibrarySyncStatus = 'synced' | 'failed';

/** One document per library: where the library's assets were last brought to. */
export interface LibrarySyncState {
  libraryId: string;
  revisionId: string;
  seq: number;
  syncedAt: string;
  status: LibrarySyncStatus;
  error?: string;
  /** Where else the feed is served, as learned by the last sync. */
  links?: FeedLinks;
}

const syncStateSchemaV1 = schema.object({
  libraryId: schema.string(),
  revisionId: schema.string(),
  seq: schema.number(),
  syncedAt: schema.string(),
  status: schema.oneOf([schema.literal('synced'), schema.literal('failed')]),
  error: schema.maybe(schema.string()),
  links: schema.maybe(
    schema.object({
      bundlesUrl: schema.maybe(schema.string({ maxLength: 2048 })),
      repoUrl: schema.maybe(schema.string({ maxLength: 2048 })),
    })
  ),
});

export const librarySyncStateType: SavedObjectsType = {
  name: LIBRARY_SYNC_STATE_SO_TYPE,
  indexPattern: SECURITY_SOLUTION_SAVED_OBJECT_INDEX,
  hidden: false,
  namespaceType: 'agnostic',
  management: {
    importableAndExportable: false,
  },
  mappings: {
    dynamic: false,
    properties: {
      libraryId: { type: 'keyword' },
      revisionId: { type: 'keyword' },
      seq: { type: 'long' },
      syncedAt: { type: 'date' },
      status: { type: 'keyword' },
    },
  },
  modelVersions: {
    '1': {
      changes: [],
      schemas: {
        forwardCompatibility: syncStateSchemaV1.extends({}, { unknowns: 'ignore' }),
        create: syncStateSchemaV1,
      },
    },
  },
};

export interface LibrarySyncStateStore {
  read(libraryId: string): Promise<LibrarySyncState | undefined>;
  write(state: LibrarySyncState): Promise<void>;
}

export function createLibrarySyncStateStore(
  savedObjectsClient: SavedObjectsClientContract
): LibrarySyncStateStore {
  return {
    read: async (libraryId) => {
      try {
        const { attributes } = await savedObjectsClient.get<LibrarySyncState>(
          LIBRARY_SYNC_STATE_SO_TYPE,
          libraryId
        );

        return attributes;
      } catch (error) {
        if (error.output?.statusCode === 404) {
          return undefined;
        }

        throw error;
      }
    },

    write: async (state) => {
      await savedObjectsClient.create<LibrarySyncState>(LIBRARY_SYNC_STATE_SO_TYPE, state, {
        id: state.libraryId,
        overwrite: true,
      });
    },
  };
}
