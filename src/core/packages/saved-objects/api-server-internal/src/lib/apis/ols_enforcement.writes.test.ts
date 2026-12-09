/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The initial access and access-change cases of the PoC. The read and write cases are in
// ols_enforcement.test.ts.

import type { estypes } from '@elastic/elasticsearch';
import { normalizeAclSource, type Acl } from '@kbn/ols';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { encodeHitVersion } from '@kbn/core-saved-objects-base-server-internal';
import {
  isSavedObjectErrorResult,
  type SavedObjectsRawDocSource,
} from '@kbn/core-saved-objects-server';
import { SavedObjectsRepository } from '../repository';
import { kibanaMigratorMock } from '../../mocks';
import { savedObjectsExtensionsMock } from '../../mocks/saved_objects_extensions.mock';
import { createFailClosedOlsExtension } from '../fail_closed_ols_extension';
import {
  MULTI_NAMESPACE_ISOLATED_TYPE,
  mappings,
  createRegistry,
  createType,
  createDocumentMigrator,
  createSpySerializer,
} from '../../test_helpers/repository.test.common';

const ACL_TYPE = 'aclType';
const OTHER_TYPE = MULTI_NAMESPACE_ISOLATED_TYPE;
const INDEX = '.kibana-test_8.0.0-testing';
const UPDATED_AT = '2020-01-01T00:00:00.000Z';
const SEQ_NO_PROPS = { _seq_no: 5, _primary_term: 2 };
const OBJECT_VERSION = encodeHitVersion(SEQ_NO_PROPS);

const OWNER = { type: 'user', id: 'u_owner' };
/** Restricted: nobody without a principal can see the object. */
const PRIVATE_ACL = { version: 1, owner: OWNER, general: { access: 'none' }, entries: [] };
/** Restricted: everybody can see and use the object, nobody else can edit it. */
const RUN_ONLY_ACL = { version: 1, owner: OWNER, general: { access: 'use' }, entries: [] };
/** Not restricted: everybody can edit the object. */
const PUBLIC_ACL = { version: 1, owner: OWNER, general: { access: 'edit' }, entries: [] };

/** The stored form of an ACL, which has no `entries` when there are none. */
const toStored = ({ entries, ...acl }: Acl) => (entries?.length ? { ...acl, entries } : acl);

const createRawDoc = (
  type: string,
  id: string,
  sourceFields: Record<string, unknown> = {}
): estypes.GetGetResult<SavedObjectsRawDocSource> => ({
  found: true,
  _id: `${type}:${id}`,
  _index: INDEX,
  ...SEQ_NO_PROPS,
  _source: {
    type,
    namespaces: ['default'],
    [type]: { title: `Title of ${id}` },
    references: [],
    updated_at: UPDATED_AT,
    ...sourceFields,
  },
});

const notFoundDoc = (type: string, id: string) => ({
  found: false,
  _id: `${type}:${id}`,
  _index: INDEX,
});

/** Returns the ID and error status code, if any, of each bulk result. */
const getStatusCodes = (results: Array<Parameters<typeof isSavedObjectErrorResult>[0]>) =>
  results.map((result) => [
    result.id,
    isSavedObjectErrorResult(result) ? result.error.statusCode : undefined,
  ]);

describe('object-level security in repository writes (PoC)', () => {
  let client: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let repository: SavedObjectsRepository;
  let olsExtension: ReturnType<typeof savedObjectsExtensionsMock.createOlsExtension>;

  const registry = createRegistry();
  registry.registerType(
    createType(ACL_TYPE, { namespaceType: 'multiple-isolated', accessPolicy: FIXTURE_POLICY })
  );
  const documentMigrator = createDocumentMigrator(registry);
  // The mock extension decides like the fail-closed default: general access only.
  const failClosedExtension = createFailClosedOlsExtension(registry);

  const mockCreatePreflight = (doc: object) => {
    // The object, then the legacy URL alias in the default space.
    client.mget.mockResponseOnce({
      docs: [doc, { found: false, _id: 'legacy-url-alias', _index: INDEX }],
    } as estypes.MgetResponse<SavedObjectsRawDocSource>);
  };

  const mockIndexResponse = (type: string, id: string): estypes.WriteResponseBase => ({
    _id: `${type}:${id}`,
    _index: INDEX,
    _version: 2,
    _shards: { total: 1, successful: 1, failed: 0 },
    result: 'created',
    _seq_no: 6,
    _primary_term: 2,
  });

  beforeEach(() => {
    client = elasticsearchClientMock.createElasticsearchClient();
    const migrator = kibanaMigratorMock.create();
    documentMigrator.prepareMigrations();
    migrator.migrateDocument = jest.fn().mockImplementation(documentMigrator.migrate);
    migrator.runMigrations = jest.fn().mockResolvedValue([{ status: 'skipped' }]);

    olsExtension = savedObjectsExtensionsMock.createOlsExtension();
    olsExtension.authorizeObjects.mockImplementation(failClosedExtension.authorizeObjects);
    olsExtension.getReadFilters.mockImplementation(failClosedExtension.getReadFilters);

    const allowedTypes = [
      ...new Set(
        registry
          .getAllTypes()
          .map(({ name }) => name)
          .filter((type) => !registry.isHidden(type))
      ),
    ];

    // @ts-expect-error must use the private constructor to use the mocked serializer
    repository = new SavedObjectsRepository({
      index: '.kibana-test',
      mappings,
      client,
      migrator,
      typeRegistry: registry,
      serializer: createSpySerializer(registry),
      allowedTypes,
      logger: loggerMock.create(),
      extensions: { olsExtension },
    });
  });

  describe('#create', () => {
    it('rejects initial access on overwrite', async () => {
      mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));

      await expect(
        repository.create(
          ACL_TYPE,
          { title: 'new' },
          { id: 'public', overwrite: true, initialAcl: { general: { access: 'none' } } }
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.index).not.toHaveBeenCalled();
    });

    it('stores the initial ACL for a new object and never replaces a concurrent one', async () => {
      const initialAcl: Acl = {
        version: 1,
        owner: { type: 'user', id: 'u_creator' },
        general: { access: 'none' },
        entries: [],
      };
      olsExtension.getInitialAcl.mockResolvedValue(initialAcl);
      mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));
      client.create.mockResponseOnce(mockIndexResponse(ACL_TYPE, 'new'));

      const requested = { general: { access: 'none' as const } };
      await repository.create(
        ACL_TYPE,
        { title: 'new' },
        { id: 'new', overwrite: true, initialAcl: requested }
      );

      expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: expect.any(String),
        namespace: undefined,
        requested,
      });
      expect(client.index).not.toHaveBeenCalled();
      expect(client.create).toHaveBeenCalledTimes(1);
      expect(client.create.mock.calls[0][0].document).toMatchObject({ acl: toStored(initialAcl) });
    });

    it('rejects initial access for an unregistered type', async () => {
      await expect(
        repository.create(
          OTHER_TYPE,
          { title: 'new' },
          { initialAcl: { general: { access: 'none' } } }
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.create).not.toHaveBeenCalled();
    });
  });

  describe('#changeAcl', () => {
    const change = { kind: 'replace' as const, general: { access: 'none' as const }, entries: [] };
    const next: Acl = {
      version: 1,
      owner: { type: 'user', id: 'u_owner' },
      general: { access: 'none' },
      entries: [],
    };

    it('rejects an unregistered type', async () => {
      await expect(
        repository.changeAcl(OTHER_TYPE, 'other', change, { version: OBJECT_VERSION })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.get).not.toHaveBeenCalled();
    });

    it('reports a hidden object as missing, even with a stale version', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

      await expect(
        repository.changeAcl(ACL_TYPE, 'hidden', change, { version: 'stale' })
      ).rejects.toMatchObject({ output: { statusCode: 404 } });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('reports a version mismatch on a visible object as a conflict', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));

      await expect(
        repository.changeAcl(ACL_TYPE, 'visible', change, {
          version: encodeHitVersion({ _seq_no: 4, _primary_term: 2 }),
        })
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
    });

    it('writes only the new ACL and binds the write to the read document', async () => {
      const doc = createRawDoc(ACL_TYPE, 'visible', {
        acl: RUN_ONLY_ACL,
        'acl.entries': [{ type: 'user', id: 'u_revoked', access: 'use', added_at: UPDATED_AT }],
        originId: 'origin',
      });
      client.get.mockResponseOnce(doc);
      // The change is audited only once it is stored.
      const commitAudit = jest.fn(() => expect(client.index).toHaveBeenCalled());
      olsExtension.authorizeAclChange.mockResolvedValue({ next, warnings: [], commitAudit });
      client.index.mockResponseOnce(mockIndexResponse(ACL_TYPE, 'visible'));

      const result = await repository.changeAcl(ACL_TYPE, 'visible', change, {
        version: OBJECT_VERSION,
      });

      expect(olsExtension.authorizeAclChange).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: 'visible',
        namespace: undefined,
        current: normalizeAclSource(doc._source),
        change,
      });
      expect(commitAudit).toHaveBeenCalledTimes(1);
      expect(client.index).toHaveBeenCalledWith(
        {
          id: `${ACL_TYPE}:visible`,
          index: INDEX,
          document: {
            type: ACL_TYPE,
            namespaces: ['default'],
            [ACL_TYPE]: { title: 'Title of visible' },
            references: [],
            updated_at: UPDATED_AT,
            originId: 'origin',
            acl: next,
          },
          if_seq_no: 5,
          if_primary_term: 2,
          refresh: 'wait_for',
          require_alias: true,
        },
        expect.anything()
      );
      expect(result).toEqual({
        type: ACL_TYPE,
        id: 'visible',
        version: encodeHitVersion({ _seq_no: 6, _primary_term: 2 }),
        acl: normalizeAclSource({ acl: next }),
        warnings: [],
      });
    });
  });

  describe('#bulkCreate', () => {
    const initialAcl: Acl = {
      version: 1,
      owner: { type: 'user', id: 'u_creator' },
      general: { access: 'none' },
      entries: [],
    };
    const mockPreflight = (...docs: object[]) =>
      client.mget.mockResponseOnce({
        // Each object is followed by its legacy URL alias in the default space.
        docs: docs.flatMap((doc) => [doc, { found: false, _id: 'alias', _index: INDEX }]),
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
    // Objects are prepared concurrently, so the write order can differ from the input order. The
    // response echoes every write action in request order.
    const mockBulkWrites = () =>
      client.bulk.mockResponseImplementationOnce(({ operations = [] }) => ({
        body: {
          took: 1,
          errors: false,
          items: (operations as Array<Record<string, { _id: string }>>)
            .filter((_, index) => index % 2 === 0)
            .map((action) => {
              const [method, { _id }] = Object.entries(action)[0];
              return {
                [method]: {
                  _id,
                  _index: INDEX,
                  status: 200,
                  result: 'created',
                  _seq_no: 6,
                  _primary_term: 2,
                },
              };
            }),
        } as estypes.BulkResponse,
      }));
    /** Returns the write action and source for each written ID. */
    const getWrites = () => {
      const operations = client.bulk.mock.calls[0][0].operations as Array<
        Record<string, Record<string, unknown>>
      >;
      const writes = new Map<string, { method: string; action: object; source: object }>();
      for (let index = 0; index < operations.length; index += 2) {
        const [method, action] = Object.entries(operations[index])[0];
        writes.set(action._id as string, { method, action, source: operations[index + 1] });
      }
      return writes;
    };

    it('passes requested initial access to the extension for new objects', async () => {
      olsExtension.getInitialAcl.mockResolvedValue(initialAcl);
      mockPreflight(notFoundDoc(ACL_TYPE, 'new'), notFoundDoc(OTHER_TYPE, 'other'));
      mockBulkWrites();

      const requested = { general: { access: 'none' as const } };
      const { saved_objects: savedObjects } = await repository.bulkCreate([
        { type: ACL_TYPE, id: 'new', attributes: { title: 'new' }, initialAcl: requested },
        { type: OTHER_TYPE, id: 'other', attributes: { title: 'new' } },
      ]);

      expect(getStatusCodes(savedObjects)).toEqual([
        ['new', undefined],
        ['other', undefined],
      ]);
      expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
      expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
        type: ACL_TYPE,
        id: expect.any(String),
        namespace: undefined,
        requested,
      });
      const writes = getWrites();
      expect([...writes.keys()].sort()).toEqual([`${ACL_TYPE}:new`, `${OTHER_TYPE}:other`]);
      expect(writes.get(`${ACL_TYPE}:new`)).toMatchObject({
        method: 'create',
        source: { acl: toStored(initialAcl) },
      });
      expect(writes.get(`${OTHER_TYPE}:other`)?.method).toBe('create');
      expect(writes.get(`${OTHER_TYPE}:other`)?.source).not.toHaveProperty('acl');
    });

    it('keeps the stored ACL on overwrite and rejects initial access for existing objects', async () => {
      olsExtension.getInitialAcl.mockResolvedValue(initialAcl);
      mockPreflight(
        createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }),
        createRawDoc(ACL_TYPE, 'existing', { acl: PUBLIC_ACL }),
        notFoundDoc(ACL_TYPE, 'new')
      );
      mockBulkWrites();

      const { saved_objects: savedObjects } = await repository.bulkCreate(
        [
          { type: ACL_TYPE, id: 'public', attributes: { title: 'new' } },
          {
            type: ACL_TYPE,
            id: 'existing',
            attributes: { title: 'new' },
            initialAcl: { general: { access: 'none' } },
          },
          { type: ACL_TYPE, id: 'new', attributes: { title: 'new' } },
        ],
        { overwrite: true }
      );

      expect(getStatusCodes(savedObjects)).toEqual([
        ['public', undefined],
        ['existing', 400],
        ['new', undefined],
      ]);
      expect(olsExtension.authorizeObjects).toHaveBeenCalledWith(
        expect.objectContaining({ operation: 'edit' })
      );
      const writes = getWrites();
      expect([...writes.keys()].sort()).toEqual([`${ACL_TYPE}:new`, `${ACL_TYPE}:public`]);
      expect(writes.get(`${ACL_TYPE}:public`)).toEqual({
        method: 'index',
        action: expect.objectContaining({ if_seq_no: 5, if_primary_term: 2 }),
        source: expect.objectContaining({
          acl: { version: 1, owner: OWNER, general: { access: 'edit' } },
        }),
      });
      // A new object is never written over one created concurrently, even with overwrite.
      expect(writes.get(`${ACL_TYPE}:new`)).toMatchObject({
        method: 'create',
        source: { acl: toStored(initialAcl) },
      });
      expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
    });
  });
});
