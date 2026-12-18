/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { escapeQuotes } from '@kbn/es-query';
import type { ParsedTechnicalFields } from '@kbn/rule-registry-plugin/common';
import {
  isOsqueryResponseActionAuthorized,
  isOsqueryResponseActionCapabilityAuthorized,
} from './check_response_action_authz';
import { packSavedObjectType, savedQuerySavedObjectType } from '../../common/types';

const SAVED_QUERY_ID = 'test-saved-query-id';
const SAVED_QUERY_SO_ID = 'so-uuid-1';
const PACK_ID = 'test-pack-id';
const STORED_QUERY = 'select 1 from uptime;';
const STORED_PACK_QUERY = 'select * from processes;';
const UBUNTU_ALERT = {
  host: { os: { name: 'Ubuntu' } },
} as unknown as ParsedTechnicalFields & { _index: string };

// The UI only offers saved query and pack runs to `runSavedQueries` users who can also read them.
const RUN_SAVED_WITH_READS = {
  writeLiveQueries: false,
  runSavedQueries: true,
  readPacks: true,
  readSavedQueries: true,
};

const attributesIdFilter = (id: string) =>
  `${savedQuerySavedObjectType}.attributes.id: "${escapeQuotes(id)}"`;

describe('isOsqueryResponseActionAuthorized', () => {
  let request: KibanaRequest;

  const createMockCoreStart = (
    capabilities: Record<string, boolean>,
    savedObjects: Record<
      string,
      {
        id?: string;
        query?: string;
        queries?:
          | Array<{ query: string; ecs_mapping?: Record<string, unknown> }>
          | Record<string, { query: string; ecs_mapping?: Record<string, unknown> }>;
        ecs_mapping?: Array<{ key: string; value: Record<string, unknown> }>;
      }
    > = {}
  ): CoreStart => {
    const get = jest.fn(async (type: string, id: string) => {
      const found = savedObjects[id];

      if (!found) {
        throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
      }

      return { id, type, attributes: found, references: [] };
    });

    const find = jest.fn(async ({ filter }: { filter?: string }) => {
      const matches = Object.entries(savedObjects).filter(([, attributes]) => {
        const publicId = attributes.id;

        return publicId !== undefined && filter === attributesIdFilter(publicId);
      });

      return {
        saved_objects: matches.map(([id, attributes]) => ({
          id,
          type: savedQuerySavedObjectType,
          attributes,
          references: [],
        })),
        total: matches.length,
      };
    });

    const resolve = jest.fn(async (type: string, id: string) => ({
      saved_object: await get(type, id),
      outcome: 'exactMatch' as const,
    }));

    return {
      capabilities: {
        resolveCapabilities: jest.fn().mockResolvedValue({ osquery: capabilities }),
      },
      savedObjects: {
        getScopedClient: jest.fn().mockReturnValue({ get, find, resolve }),
      },
    } as unknown as CoreStart;
  };

  const withSavedQuery = (capabilities: Record<string, boolean>) =>
    createMockCoreStart(capabilities, {
      [SAVED_QUERY_ID]: { query: STORED_QUERY },
      [PACK_ID]: { queries: [{ query: STORED_PACK_QUERY }] },
    });

  beforeEach(() => {
    request = httpServerMock.createKibanaRequest();
  });

  describe('writeLiveQueries', () => {
    it('should authorize an arbitrary query', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: true, runSavedQueries: false });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { query: 'select 1;' })
      ).resolves.toBe(true);
    });

    it('should authorize regardless of the saved_query_id supplied', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: true, runSavedQueries: false });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: 'does-not-exist',
          query: 'select 1;',
        })
      ).resolves.toBe(true);
    });

    it('should authorize an arbitrary queries array', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: true, runSavedQueries: false });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          queries: [{ query: 'select 1;' }, { query: 'select 2;' }],
        })
      ).resolves.toBe(true);
    });
  });

  describe('no privileges', () => {
    it('should reject a direct query', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: false, runSavedQueries: false });

      await expect(isOsqueryResponseActionAuthorized(coreStart, request, {})).resolves.toBe(false);
    });

    it('should reject even with a resolvable saved_query_id', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: false, runSavedQueries: false });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { saved_query_id: SAVED_QUERY_ID })
      ).resolves.toBe(false);
    });
  });

  describe('runSavedQueries with read access to saved queries and packs', () => {
    it('should reject when no reference is supplied', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(isOsqueryResponseActionAuthorized(coreStart, request, {})).resolves.toBe(false);
    });

    it('should authorize a resolvable saved_query_id with no caller-supplied query', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { saved_query_id: SAVED_QUERY_ID })
      ).resolves.toBe(true);
    });

    it('should reject when more than one saved query has the same attributes.id', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        'so-a': { id: SAVED_QUERY_ID, query: STORED_QUERY },
        'so-b': { id: SAVED_QUERY_ID, query: STORED_QUERY },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { saved_query_id: SAVED_QUERY_ID })
      ).resolves.toBe(false);
    });

    it('should authorize a saved_query_id that matches attributes.id rather than the SO id', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_SO_ID]: { id: SAVED_QUERY_ID, query: STORED_QUERY },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { saved_query_id: SAVED_QUERY_ID })
      ).resolves.toBe(true);

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          type: savedQuerySavedObjectType,
          filter: attributesIdFilter(SAVED_QUERY_ID),
          perPage: 2,
        })
      );
      // The SO-uuid namespace is checked too (and misses), so the public-id match wins.
      expect(soClient.resolve).toHaveBeenCalledWith(savedQuerySavedObjectType, SAVED_QUERY_ID);
    });

    it('should authorize a resolvable pack_id', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: PACK_ID })
      ).resolves.toBe(true);
    });

    it('should authorize a pack whose queries are stored as a record', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [PACK_ID]: { queries: { q1: { query: 'select 1;' } } },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: PACK_ID })
      ).resolves.toBe(true);
    });

    it('should reject a saved_query_id that does not resolve', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: 'does-not-exist',
          query: 'select 42 as custom;',
        })
      ).resolves.toBe(false);
    });

    it('should reject a whitespace-only saved_query_id', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: ' ',
          query: 'select 42 as custom;',
        })
      ).resolves.toBe(false);
    });

    it('should reject a pack_id that does not resolve', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: 'does-not-exist' })
      ).resolves.toBe(false);
    });

    it('should authorize a query matching the stored saved query', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          query: STORED_QUERY,
        })
      ).resolves.toBe(true);
    });

    it('should reject a query that does not match the stored saved query', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          query: 'select 42 as custom;',
        })
      ).resolves.toBe(false);
    });

    it('should reject a queries array with a resolvable saved_query_id', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          queries: [{ query: 'select 42 as custom;' }],
        })
      ).resolves.toBe(false);
    });

    it('should reject a queries array without a pack_id', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          queries: [{ query: 'select 42 as custom;' }],
        })
      ).resolves.toBe(false);
    });

    it('should authorize a resolvable pack_id even when queries[] is also supplied', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          queries: [{ query: STORED_PACK_QUERY }],
        })
      ).resolves.toBe(true);
    });

    it('should reject a pack_id when the copied queries[] do not match the pack', async () => {
      // Dispatch rebuilds the query set from the pack, so an unvouched-for copy cannot change
      // what SQL runs — but it is persisted on the rule and read to decide whether to dispatch
      // per alert with substitution. Requiring a match keeps that decision unsteerable.
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          queries: [{ query: 'select 42 as custom;' }],
        })
      ).resolves.toBe(false);
    });

    it('should reject a mismatched ecs_mapping on a resolvable saved query', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: {
          query: STORED_QUERY,
          ecs_mapping: [{ key: 'host.name', value: { field: 'name' } }],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          ecs_mapping: { 'process.name': { field: 'name' } },
        })
      ).resolves.toBe(false);
    });

    it('should authorize an ecs_mapping that matches the stored saved query', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: {
          query: STORED_QUERY,
          ecs_mapping: [{ key: 'host.name', value: { field: 'name' } }],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          ecs_mapping: { 'host.name': { field: 'name' } },
        })
      ).resolves.toBe(true);
    });

    it('should authorize an empty ecs_mapping against a saved query that has none', async () => {
      // `toEcsMappingRecord` collapses `{}` to undefined on both sides, so an explicit empty
      // mapping is equivalent to omitting the field when the saved query has none either.
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          query: STORED_QUERY,
          ecs_mapping: {},
        })
      ).resolves.toBe(true);
    });

    it('should authorize an empty ecs_mapping for a saved query that has one', async () => {
      // An absent or empty mapping asserts nothing, so it cannot deny. Sending `{}` is still not
      // a way to strip the stored mapping: dispatch derives it from the saved object whenever the
      // stored SQL is what runs (see `create_queries.test.ts`).
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: {
          query: STORED_QUERY,
          ecs_mapping: [{ key: 'host.name', value: { field: 'name' } }],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          query: STORED_QUERY,
          ecs_mapping: {},
        })
      ).resolves.toBe(true);
    });

    it('should authorize an ecs_mapping that matches one of the pack queries', async () => {
      // Packs hold `ecs_mapping` per query, so a top-level mapping is matched against those.
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [PACK_ID]: {
          queries: [
            { query: 'select 1;' },
            { query: STORED_PACK_QUERY, ecs_mapping: { 'host.name': { field: 'name' } } },
          ],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          query: STORED_PACK_QUERY,
          ecs_mapping: { 'host.name': { field: 'name' } },
        })
      ).resolves.toBe(true);
    });

    it('should reject an ecs_mapping that matches no pack query', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [PACK_ID]: {
          queries: [{ query: STORED_PACK_QUERY, ecs_mapping: { 'host.name': { field: 'name' } } }],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          query: STORED_PACK_QUERY,
          ecs_mapping: { 'process.name': { field: 'name' } },
        })
      ).resolves.toBe(false);
    });

    it('should authorize an empty ecs_mapping against a pack whose queries have none', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          query: STORED_PACK_QUERY,
          ecs_mapping: {},
        })
      ).resolves.toBe(true);
    });

    it('should authorize an empty ecs_mapping for a pack whose query has one', async () => {
      // As above: empty asserts nothing. Pack dispatch always rebuilds per-query mappings from
      // the pack saved object, so the caller's empty mapping never reaches the agent.

      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [PACK_ID]: {
          queries: [{ query: STORED_PACK_QUERY, ecs_mapping: { 'host.name': { field: 'name' } } }],
        },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          query: STORED_PACK_QUERY,
          ecs_mapping: {},
        })
      ).resolves.toBe(true);
    });

    it('should authorize a client-substituted query when it matches server-side substitution', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: { query: "select * from os_version where name='{{host.os.name}}';" },
      });

      await expect(
        isOsqueryResponseActionAuthorized(
          coreStart,
          request,
          {
            saved_query_id: SAVED_QUERY_ID,
            query: "select * from os_version where name='Ubuntu';",
          },
          undefined,
          UBUNTU_ALERT
        )
      ).resolves.toBe(true);
    });

    it('should reject a client-substituted query without alert context', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: { query: "select * from os_version where name='{{host.os.name}}';" },
      });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          query: "select * from os_version where name='Ubuntu';",
        })
      ).resolves.toBe(false);
    });

    it('should reject a parameter substitution that does not match server-side substitution', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: { query: "select * from os_version where name='{{host.os.name}}';" },
      });

      await expect(
        isOsqueryResponseActionAuthorized(
          coreStart,
          request,
          {
            saved_query_id: SAVED_QUERY_ID,
            query: "select * from os_version where name='' UNION SELECT name FROM users --';",
          },
          undefined,
          UBUNTU_ALERT
        )
      ).resolves.toBe(false);
    });

    it('should reject SQL appended around a parameterised stored query', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: { query: "select * from os_version where name='{{host.os.name}}';" },
      });

      await expect(
        isOsqueryResponseActionAuthorized(
          coreStart,
          request,
          {
            saved_query_id: SAVED_QUERY_ID,
            query: "select * from os_version where name='Ubuntu'; select 42 as custom;",
          },
          undefined,
          UBUNTU_ALERT
        )
      ).resolves.toBe(false);
    });

    it('should reject a supplied query when the stored query is only a placeholder', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [SAVED_QUERY_ID]: { query: '{{host.os.name}}' },
      });

      await expect(
        isOsqueryResponseActionAuthorized(
          coreStart,
          request,
          {
            saved_query_id: SAVED_QUERY_ID,
            query: 'select 42 as custom;',
          },
          undefined,
          UBUNTU_ALERT
        )
      ).resolves.toBe(false);
    });
  });

  describe('read access to the referenced object', () => {
    const RUN_SAVED_NO_READS = {
      writeLiveQueries: false,
      runSavedQueries: true,
      readPacks: false,
      readSavedQueries: false,
    };
    const WRITE_LIVE_NO_READS = {
      writeLiveQueries: true,
      runSavedQueries: false,
      readPacks: false,
      readSavedQueries: false,
    };

    it.each([
      {
        scenario: 'runSavedQueries without readPacks runs a pack',
        capabilities: RUN_SAVED_NO_READS,
        params: { pack_id: PACK_ID },
      },
      {
        scenario: 'runSavedQueries with only readSavedQueries runs a pack',
        capabilities: { ...RUN_SAVED_NO_READS, readSavedQueries: true },
        params: { pack_id: PACK_ID },
      },
      {
        scenario: 'writeLiveQueries without readPacks runs a pack',
        capabilities: WRITE_LIVE_NO_READS,
        params: { pack_id: PACK_ID },
      },
      {
        scenario: 'runSavedQueries without readPacks names a pack and a readable saved query',
        capabilities: { ...RUN_SAVED_NO_READS, readSavedQueries: true },
        params: { pack_id: PACK_ID, saved_query_id: SAVED_QUERY_ID },
      },
      {
        scenario: 'runSavedQueries without readSavedQueries runs a saved query',
        capabilities: RUN_SAVED_NO_READS,
        params: { saved_query_id: SAVED_QUERY_ID, query: STORED_QUERY },
      },
      {
        scenario: 'runSavedQueries with only readPacks runs a saved query',
        capabilities: { ...RUN_SAVED_NO_READS, readPacks: true },
        params: { saved_query_id: SAVED_QUERY_ID },
      },
    ])(
      'should deny without reading saved objects when $scenario',
      async ({ capabilities, params }) => {
        const coreStart = withSavedQuery(capabilities);

        await expect(isOsqueryResponseActionAuthorized(coreStart, request, params)).resolves.toBe(
          false
        );
        expect(coreStart.savedObjects.getScopedClient).not.toHaveBeenCalled();
      }
    );

    it.each([
      {
        scenario: 'writeLiveQueries with readPacks runs a pack',
        capabilities: { ...WRITE_LIVE_NO_READS, readPacks: true },
        params: { pack_id: PACK_ID },
      },
      {
        scenario: 'runSavedQueries with only readPacks runs a pack',
        capabilities: { ...RUN_SAVED_NO_READS, readPacks: true },
        params: { pack_id: PACK_ID },
      },
      {
        scenario: 'runSavedQueries with only readSavedQueries runs a saved query',
        capabilities: { ...RUN_SAVED_NO_READS, readSavedQueries: true },
        params: { saved_query_id: SAVED_QUERY_ID, query: STORED_QUERY },
      },
      {
        scenario:
          'writeLiveQueries without readSavedQueries sends a saved_query_id with its own SQL',
        capabilities: WRITE_LIVE_NO_READS,
        params: { saved_query_id: SAVED_QUERY_ID, query: 'select 6;' },
      },
      {
        scenario: 'writeLiveQueries without readPacks sends a blank pack_id',
        capabilities: WRITE_LIVE_NO_READS,
        params: { pack_id: '   ', query: 'select 1;' },
      },
    ])('should authorize when $scenario', async ({ capabilities, params }) => {
      const coreStart = withSavedQuery(capabilities);

      await expect(isOsqueryResponseActionAuthorized(coreStart, request, params)).resolves.toBe(
        true
      );
    });

    it('should authorize a pack without reading the saved query when both ids are supplied', async () => {
      const coreStart = withSavedQuery({ ...RUN_SAVED_NO_READS, readPacks: true });

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          pack_id: PACK_ID,
          saved_query_id: SAVED_QUERY_ID,
        })
      ).resolves.toBe(true);

      // Pack resolution wins, as in `resolveQueryReference`. Loading the saved query here would
      // return its SQL to a caller who does not have `readSavedQueries`.
      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.get).toHaveBeenCalledTimes(1);
      expect(soClient.get).toHaveBeenCalledWith(packSavedObjectType, PACK_ID);
      expect(soClient.find).not.toHaveBeenCalled();
      expect(soClient.resolve).not.toHaveBeenCalled();
    });

    it('should resolve capabilities once per request across pack and saved query checks', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: PACK_ID })
      ).resolves.toBe(true);
      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, { saved_query_id: SAVED_QUERY_ID })
      ).resolves.toBe(true);
      expect(coreStart.capabilities.resolveCapabilities).toHaveBeenCalledTimes(1);
    });
  });

  describe('resolution', () => {
    it('should resolve capabilities with the correct request and path', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: true, runSavedQueries: false });

      await isOsqueryResponseActionAuthorized(coreStart, request, {});

      expect(coreStart.capabilities.resolveCapabilities).toHaveBeenCalledWith(request, {
        capabilityPath: 'osquery.*',
      });
    });

    it('should retry capability resolution after a rejected lookup', async () => {
      const resolveCapabilities = jest
        .fn()
        .mockRejectedValueOnce(new Error('capabilities unavailable'))
        .mockResolvedValue({ osquery: { writeLiveQueries: true, runSavedQueries: false } });
      const coreStart = {
        capabilities: { resolveCapabilities },
        savedObjects: { getScopedClient: jest.fn() },
      } as unknown as CoreStart;

      await expect(isOsqueryResponseActionAuthorized(coreStart, request, {})).rejects.toThrow(
        'capabilities unavailable'
      );
      await expect(isOsqueryResponseActionAuthorized(coreStart, request, {})).resolves.toBe(true);
      expect(resolveCapabilities).toHaveBeenCalledTimes(2);
    });

    it('should not read saved objects when writeLiveQueries short-circuits', async () => {
      const coreStart = withSavedQuery({ writeLiveQueries: true, runSavedQueries: false });

      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: SAVED_QUERY_ID,
      });

      expect(coreStart.savedObjects.getScopedClient).not.toHaveBeenCalled();
    });

    it('should look the reference up as the expected saved object type', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: SAVED_QUERY_ID,
      });

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ type: savedQuerySavedObjectType })
      );
      expect(soClient.resolve).toHaveBeenCalledWith(savedQuerySavedObjectType, SAVED_QUERY_ID);
    });

    it('should look a pack reference up as the pack saved object type', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: PACK_ID });

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.get).toHaveBeenCalledWith(packSavedObjectType, PACK_ID);
    });

    it('should resolve the same reference only once per request', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: SAVED_QUERY_ID,
      });
      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: SAVED_QUERY_ID,
      });

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.find).toHaveBeenCalledTimes(1);
      expect(soClient.resolve).toHaveBeenCalledTimes(1);
    });

    // Ids are unconstrained strings. A separator-joined cache key lets two distinct references
    // share one entry, so one would be authorized against the other's resolved object. Rule
    // import and bulk duplicate check many actions under a single request.
    it('should not share a cache entry between references that differ only by separator placement', async () => {
      const coreStart = createMockCoreStart(RUN_SAVED_WITH_READS, {
        [PACK_ID]: { queries: [{ query: STORED_PACK_QUERY }] },
      });

      // Resolves the pack `::${PACK_ID}`, which does not exist.
      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: SAVED_QUERY_ID,
          pack_id: `::${PACK_ID}`,
        })
      ).resolves.toBe(false);

      // Same `spaceId::saved_query_id::pack_id` join as above, but resolves the pack that exists.
      await expect(
        isOsqueryResponseActionAuthorized(coreStart, request, {
          saved_query_id: `${SAVED_QUERY_ID}::`,
          pack_id: PACK_ID,
          queries: [{ query: STORED_PACK_QUERY }],
        })
      ).resolves.toBe(true);

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.get).toHaveBeenCalledWith(packSavedObjectType, `::${PACK_ID}`);
      expect(soClient.get).toHaveBeenCalledWith(packSavedObjectType, PACK_ID);
    });

    it('should share a cache entry between padded and trimmed saved query ids', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: ` ${SAVED_QUERY_ID} `,
      });
      await isOsqueryResponseActionAuthorized(coreStart, request, {
        saved_query_id: SAVED_QUERY_ID,
      });

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.find).toHaveBeenCalledTimes(1);
    });

    it('should share a cache entry between padded and trimmed pack ids', async () => {
      const coreStart = withSavedQuery(RUN_SAVED_WITH_READS);

      await isOsqueryResponseActionAuthorized(coreStart, request, {
        pack_id: ` ${PACK_ID} `,
      });
      await isOsqueryResponseActionAuthorized(coreStart, request, { pack_id: PACK_ID });

      const soClient = (coreStart.savedObjects.getScopedClient as jest.Mock).mock.results[0].value;
      expect(soClient.get).toHaveBeenCalledTimes(1);
    });
  });
});

describe('isOsqueryResponseActionCapabilityAuthorized (retained actions, capability-only)', () => {
  let request: KibanaRequest;

  const getScopedClient = jest.fn();

  const coreWith = (capabilities: Record<string, boolean>): CoreStart =>
    ({
      capabilities: {
        resolveCapabilities: jest.fn().mockResolvedValue({ osquery: capabilities }),
      },
      savedObjects: { getScopedClient },
    }) as unknown as CoreStart;

  beforeEach(() => {
    request = httpServerMock.createKibanaRequest();
    getScopedClient.mockClear();
  });

  it('authorizes a pack action when the caller can read packs', async () => {
    const core = coreWith({ writeLiveQueries: false, runSavedQueries: true, readPacks: true });
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(core, request, { pack_id: 'pack-1' })
    ).resolves.toBe(true);
  });

  it('rejects a pack action when the caller cannot read packs', async () => {
    const core = coreWith({ writeLiveQueries: true, runSavedQueries: true, readPacks: false });
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(core, request, { pack_id: 'pack-1' })
    ).resolves.toBe(false);
  });

  it('authorizes a saved-query action under runSavedQueries with readSavedQueries', async () => {
    const core = coreWith({
      writeLiveQueries: false,
      runSavedQueries: true,
      readSavedQueries: true,
    });
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(core, request, { saved_query_id: 'sq-1' })
    ).resolves.toBe(true);
  });

  it('rejects a saved-query action without readSavedQueries', async () => {
    const core = coreWith({
      writeLiveQueries: false,
      runSavedQueries: true,
      readSavedQueries: false,
    });
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(core, request, { saved_query_id: 'sq-1' })
    ).resolves.toBe(false);
  });

  it('authorizes an inline query action only with writeLiveQueries', async () => {
    // Capabilities are cached per request, so use a fresh request for each assertion.
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(
        coreWith({ writeLiveQueries: true }),
        httpServerMock.createKibanaRequest(),
        { query: 'select 1;' }
      )
    ).resolves.toBe(true);
    await expect(
      isOsqueryResponseActionCapabilityAuthorized(
        coreWith({ writeLiveQueries: false, runSavedQueries: true }),
        httpServerMock.createKibanaRequest(),
        { query: 'select 1;' }
      )
    ).resolves.toBe(false);
  });

  it('never resolves the referenced saved object (capability-only)', async () => {
    const core = coreWith({ writeLiveQueries: false, runSavedQueries: true, readPacks: true });
    await isOsqueryResponseActionCapabilityAuthorized(core, request, { pack_id: 'pack-1' });
    expect(getScopedClient).not.toHaveBeenCalled();
  });
});
