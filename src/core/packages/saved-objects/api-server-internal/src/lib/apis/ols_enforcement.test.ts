/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// The reference walk searches for aliases and shared origins through point-in-time finders.
jest.mock('./internals/find_legacy_url_aliases', () => ({
  findLegacyUrlAliases: jest.fn().mockImplementation(async () => new Map()),
}));
jest.mock('./utils/find_shared_origin_objects', () => ({
  findSharedOriginObjects: jest.fn().mockImplementation(async () => new Map()),
}));

import type { estypes } from '@elastic/elasticsearch';
import { esql } from '@elastic/esql';
import { buildAclReadFilter } from '@kbn/ols';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { LEGACY_URL_ALIAS_TYPE } from '@kbn/core-saved-objects-base-server-internal';
import {
  SavedObjectsErrorHelpers,
  isSavedObjectErrorResult,
  type ISavedObjectsOlsExtension,
  type SavedObjectsAuditScope,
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
const SEQ_NO_PROPS = { _seq_no: 5, _primary_term: 2 };

const OWNER = { type: 'user', id: 'u_owner' };
/** Nobody without a principal can view the object. */
const PRIVATE_ACL = { version: 1, owner: OWNER, general: { access: 'none' }, entries: [] };
/** Everybody can view and use the object. */
const RUN_ONLY_ACL = { version: 1, owner: OWNER, general: { access: 'use' }, entries: [] };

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
    updated_at: '2020-01-01T00:00:00.000Z',
    ...sourceFields,
  },
});

const reference = (type: string, id: string) => ({ type, id, name: `ref-${id}` });

/** Returns the ID and error status code, if any, of each bulk result. */
const getStatusCodes = (results: Array<Parameters<typeof isSavedObjectErrorResult>[0]>) =>
  results.map((result) => [
    result.id,
    isSavedObjectErrorResult(result) ? result.error.statusCode : undefined,
  ]);

describe('object-level security in repository reads', () => {
  let client: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let olsExtension: jest.Mocked<ISavedObjectsOlsExtension>;
  let securityExtension: ReturnType<typeof savedObjectsExtensionsMock.createSecurityExtension>;
  /** The audit events, in the order the extensions wrote them. */
  let events: string[];

  const registry = createRegistry();
  registry.registerType(
    createType(ACL_TYPE, { namespaceType: 'multiple-isolated', accessPolicy: FIXTURE_POLICY })
  );
  const documentMigrator = createDocumentMigrator(registry);
  // The mock extension decides like the fail-closed default: general access only.
  const failClosedExtension = createFailClosedOlsExtension(registry);

  const createRepository = ({ withSecurity = false } = {}): SavedObjectsRepository => {
    const migrator = kibanaMigratorMock.create();
    documentMigrator.prepareMigrations();
    migrator.migrateDocument = jest.fn().mockImplementation(documentMigrator.migrate);
    migrator.runMigrations = jest.fn().mockResolvedValue([{ status: 'skipped' }]);
    const allowedTypes = [
      ...new Set(
        registry
          .getAllTypes()
          .map(({ name }) => name)
          .filter((type) => !registry.isHidden(type))
      ),
    ];

    // @ts-expect-error must use the private constructor to use the mocked serializer
    return new SavedObjectsRepository({
      index: '.kibana-test',
      mappings,
      client,
      migrator,
      typeRegistry: registry,
      serializer: createSpySerializer(registry),
      allowedTypes,
      logger: loggerMock.create(),
      extensions: withSecurity ? { olsExtension, securityExtension } : { olsExtension },
    });
  };

  /**
   * Holds one event per object in the scope, as the Security plugin does: an object that OLS
   * denied is logged as a failure, and an omitted object is not logged.
   */
  const holdSecurityEvents = (
    action: string,
    objects: Array<{ type: string; id: string }>,
    auditScope?: SavedObjectsAuditScope
  ) =>
    auditScope?.defer(({ olsDenied, omitted }) => {
      for (const { type, id } of objects) {
        const key = `${type}:${id}`;
        if (!omitted.has(key)) {
          events.push(`${action}:${id}:${olsDenied.has(key) ? 'failure' : 'success'}`);
        }
      }
    });

  const expectNoOlsCalls = () => {
    expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
    expect(olsExtension.getReadFilters).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    client = elasticsearchClientMock.createElasticsearchClient();
    events = [];

    olsExtension = savedObjectsExtensionsMock.createOlsExtension();
    olsExtension.getReadFilters.mockImplementation(failClosedExtension.getReadFilters);
    olsExtension.authorizeObjects.mockImplementation(async (params) => {
      const decisions = await failClosedExtension.authorizeObjects(params);
      // The decisions are made, but nothing is logged before the repository commits.
      events.push(`ols_decided:${events.length}`);
      params.auditScope.defer(() => {
        for (const [key, decision] of decisions) {
          if (decision.status !== 'allowed') {
            events.push(`ols_denied:${key.split(':')[1]}`);
          }
        }
      });
      return decisions;
    });

    securityExtension = savedObjectsExtensionsMock.createSecurityExtension();
    securityExtension.redactNamespaces.mockImplementation(({ savedObject }) => savedObject);
    securityExtension.authorizeGet.mockImplementation(async ({ object, auditScope }) => {
      holdSecurityEvents('saved_object_get', [object], auditScope);
      return { status: 'fully_authorized', typeMap: new Map() };
    });
    securityExtension.authorizeBulkGet.mockImplementation(async ({ objects, auditScope }) => {
      holdSecurityEvents('saved_object_get', objects, auditScope);
      return { status: 'fully_authorized', typeMap: new Map() };
    });
    securityExtension.authorizeAndRedactInternalBulkResolve.mockImplementation(
      async ({ objects, auditScope }) => {
        holdSecurityEvents(
          'saved_object_resolve',
          objects.map((result) =>
            SavedObjectsErrorHelpers.isBulkResolveError(result) ? result : result.saved_object
          ),
          auditScope
        );
        return objects;
      }
    );
    securityExtension.authorizeAndRedactMultiNamespaceReferences.mockImplementation(
      async ({ objects, auditScope }) => {
        holdSecurityEvents('saved_object_collect_multinamespace_references', objects, auditScope);
        return objects;
      }
    );
  });

  describe('#get', () => {
    it('reports an object the caller cannot view as missing', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

      await expect(createRepository().get(ACL_TYPE, 'hidden')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('decides from the stored ACL, and passes the name and spaces for audit', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));

      const result = await createRepository().get(ACL_TYPE, 'visible');

      expect(result.id).toBe('visible');
      // PoC: a type with an access policy returns its ACL by default (roadmap question 12).
      expect(result).toHaveProperty('acl');
      expect(olsExtension.authorizeObjects).toHaveBeenCalledWith({
        operation: 'view',
        namespace: undefined,
        objects: [
          {
            type: ACL_TYPE,
            id: 'visible',
            name: 'Title of visible',
            namespaces: ['default'],
            acl: expect.objectContaining({ general: { access: ['use'] } }),
          },
        ],
        auditScope: expect.anything(),
      });
    });

    it('decides after RBAC and commits both sets of events after both decide', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

      await expect(
        createRepository({ withSecurity: true }).get(ACL_TYPE, 'hidden')
      ).rejects.toThrow();

      // RBAC decided and held its event. OLS decided while no event was written yet. Then the
      // repository committed: the RBAC event records the OLS denial as a failure.
      expect(events).toEqual([
        'ols_decided:0',
        'saved_object_get:hidden:failure',
        'ols_denied:hidden',
      ]);
    });

    it('never asks OLS after an RBAC denial', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'object', { acl: RUN_ONLY_ACL }));
      securityExtension.authorizeGet.mockRejectedValue(
        SavedObjectsErrorHelpers.decorateForbiddenError(new Error('RBAC'))
      );

      await expect(
        createRepository({ withSecurity: true }).get(ACL_TYPE, 'object')
      ).rejects.toMatchObject({ output: { statusCode: 403 } });
      expectNoOlsCalls();
    });
  });

  describe('#bulkGet', () => {
    it('turns a hidden object into a not found error in place', async () => {
      client.mget.mockResponseOnce({
        docs: [
          createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }),
          createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
          createRawDoc(OTHER_TYPE, 'other'),
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { saved_objects: savedObjects } = await createRepository({
        withSecurity: true,
      }).bulkGet([
        { type: ACL_TYPE, id: 'visible' },
        { type: ACL_TYPE, id: 'hidden' },
        { type: OTHER_TYPE, id: 'other' },
      ]);

      expect(getStatusCodes(savedObjects)).toEqual([
        ['visible', undefined],
        ['hidden', 404],
        ['other', undefined],
      ]);
      // Only the type with an access policy is decided, in one call.
      expect(olsExtension.authorizeObjects).toHaveBeenCalledTimes(1);
      expect(olsExtension.authorizeObjects.mock.calls[0][0].objects.map(({ id }) => id)).toEqual([
        'visible',
        'hidden',
      ]);
      expect(events).toEqual([
        'ols_decided:0',
        'saved_object_get:visible:success',
        'saved_object_get:hidden:failure',
        'saved_object_get:other:success',
        'ols_denied:hidden',
      ]);
    });

    it('decides each object in the space it was read from', async () => {
      client.mget.mockResponseOnce({
        docs: [
          createRawDoc(ACL_TYPE, 'here', { acl: RUN_ONLY_ACL }),
          createRawDoc(ACL_TYPE, 'there', { namespaces: ['b'], acl: PRIVATE_ACL }),
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { saved_objects: savedObjects } = await createRepository({
        withSecurity: true,
      }).bulkGet([
        { type: ACL_TYPE, id: 'here' },
        { type: ACL_TYPE, id: 'there', namespaces: ['b'] },
      ]);

      expect(getStatusCodes(savedObjects)).toEqual([
        ['here', undefined],
        ['there', 404],
      ]);
      // Recovery is checked per space, so OLS gets the space of each object, in one call per space.
      expect(
        olsExtension.authorizeObjects.mock.calls.map(([{ namespace, objects }]) => [
          namespace,
          objects.map(({ id }) => id),
        ])
      ).toEqual([
        [undefined, ['here']],
        ['b', ['there']],
      ]);
      // Both calls hold their events in the one audit scope of the call.
      expect(events).toEqual([
        'ols_decided:0',
        'ols_decided:1',
        'saved_object_get:here:success',
        'saved_object_get:there:failure',
        'ols_denied:there',
      ]);
    });

    it('fetches the stored ACL of an enforced type when fields limit the source', async () => {
      client.mget.mockResponseOnce({
        docs: [
          createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }),
          createRawDoc(OTHER_TYPE, 'other'),
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { saved_objects: savedObjects } = await createRepository().bulkGet([
        { type: ACL_TYPE, id: 'visible', fields: ['title'] },
        { type: OTHER_TYPE, id: 'other', fields: ['title'] },
      ]);

      const sources = client.mget.mock.calls[0][0]?.docs?.map((doc) => doc._source);
      expect(sources?.[0]).toEqual({ includes: expect.arrayContaining(['acl']) });
      expect(sources?.[1]).toEqual({ includes: expect.not.arrayContaining(['acl']) });
      // PoC: a type with an access policy returns its ACL by default (roadmap question 12).
      expect(savedObjects[0]).toHaveProperty('acl');
    });
  });

  describe('#checkConflicts', () => {
    // A conflict reveals only that an ID is taken, which object-level security accepts.
    it('reports an object the caller cannot view as a conflict, without asking OLS', async () => {
      client.mget.mockResponseOnce({
        docs: [
          createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }),
          createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { errors } = await createRepository().checkConflicts([
        { type: ACL_TYPE, id: 'visible' },
        { type: ACL_TYPE, id: 'hidden' },
      ]);

      expect(errors.map(({ id, error }) => [id, error.statusCode])).toEqual([
        ['visible', 409],
        ['hidden', 409],
      ]);
      expect(client.mget.mock.calls[0][0]?.docs?.map((doc) => doc._source)).toEqual([
        { includes: ['type', 'namespaces'] },
        { includes: ['type', 'namespaces'] },
      ]);
      expectNoOlsCalls();
    });
  });

  describe('#find', () => {
    const mockSearchResponse = () =>
      client.search.mockResponseOnce({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: { total: { value: 0, relation: 'eq' }, hits: [] },
      });

    const expectedFilter = buildAclReadFilter({
      policy: FIXTURE_POLICY,
      access: 'view',
      recoverySpaces: [],
      ordinarySpaces: ['default'],
    });
    const countFilters = () =>
      JSON.stringify(client.search.mock.calls[0][0]?.query).split(JSON.stringify(expectedFilter))
        .length - 1;

    it('adds the read filter of the enforced type to the query', async () => {
      mockSearchResponse();

      await createRepository().find({ type: [ACL_TYPE, OTHER_TYPE] });

      expect(olsExtension.getReadFilters).toHaveBeenCalledWith({
        namespacesByType: new Map([[ACL_TYPE, ['default']]]),
      });
      expect(countFilters()).toBe(1);
    });

    it('keeps the read filter when extensions are disabled', async () => {
      mockSearchResponse();

      await createRepository().find({ type: ACL_TYPE }, { disableExtensions: true });

      expect(countFilters()).toBe(1);
    });

    it('does not filter types without an access policy', async () => {
      mockSearchResponse();

      await createRepository().find({ type: OTHER_TYPE });

      expect(JSON.stringify(client.search.mock.calls[0][0]?.query)).not.toContain('acl');
      expectNoOlsCalls();
    });

    it('fails, rather than searching unfiltered, when the provider returns no filter', async () => {
      olsExtension.getReadFilters.mockResolvedValue(new Map());

      await expect(createRepository().find({ type: ACL_TYPE })).rejects.toMatchObject({
        output: { statusCode: 500 },
      });
      expect(client.search).not.toHaveBeenCalled();
    });
  });

  describe('#resolve', () => {
    const mockAliases = (targetId?: string) =>
      client.bulk.mockResponseOnce({
        took: 0,
        errors: false,
        items: [
          {
            update: {
              _id: 'alias',
              _index: INDEX,
              status: 200,
              get: {
                found: !!targetId,
                _source: targetId
                  ? {
                      [LEGACY_URL_ALIAS_TYPE]: { targetId, purpose: 'savedObjectConversion' },
                    }
                  : {},
                ...SEQ_NO_PROPS,
              },
            },
          },
        ],
      } as estypes.BulkResponse);
    const mockDocs = (...docs: object[]) =>
      client.mget.mockResponseOnce({ docs } as estypes.MgetResponse<SavedObjectsRawDocSource>);

    it('reports a hidden exact match as missing', async () => {
      mockAliases();
      mockDocs(createRawDoc(ACL_TYPE, 'source', { acl: PRIVATE_ACL }));

      await expect(createRepository().resolve(ACL_TYPE, 'source')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('returns an exact match without a conflict when the alias target is hidden', async () => {
      mockAliases('target');
      mockDocs(
        createRawDoc(ACL_TYPE, 'source', { acl: RUN_ONLY_ACL }),
        createRawDoc(ACL_TYPE, 'target', { acl: PRIVATE_ACL })
      );

      const result = await createRepository({ withSecurity: true }).resolve(ACL_TYPE, 'source');

      expect(result.outcome).toBe('exactMatch');
      expect(result.saved_object.id).toBe('source');
      expect(result).not.toHaveProperty('alias_target_id');
      expect(events).toEqual([
        'ols_decided:0',
        'saved_object_resolve:source:success',
        'saved_object_resolve:target:failure',
        'ols_denied:target',
      ]);
    });

    it('returns the visible alias target when the exact match is hidden', async () => {
      mockAliases('target');
      mockDocs(
        createRawDoc(ACL_TYPE, 'source', { acl: PRIVATE_ACL }),
        createRawDoc(ACL_TYPE, 'target', { acl: RUN_ONLY_ACL })
      );

      const result = await createRepository({ withSecurity: true }).resolve(ACL_TYPE, 'source');

      expect(result.outcome).toBe('aliasMatch');
      expect(result.saved_object.id).toBe('target');
      expect(result.alias_target_id).toBe('target');
      expect(events).toEqual([
        'ols_decided:0',
        'saved_object_resolve:source:failure',
        'saved_object_resolve:target:success',
        'ols_denied:source',
      ]);
    });

    it('keeps a conflict when both matches are visible, and drops the extra alias event', async () => {
      mockAliases('target');
      mockDocs(
        createRawDoc(ACL_TYPE, 'source', { acl: RUN_ONLY_ACL }),
        createRawDoc(ACL_TYPE, 'target', { acl: RUN_ONLY_ACL })
      );

      const result = await createRepository({ withSecurity: true }).resolve(ACL_TYPE, 'source');

      expect(result.outcome).toBe('conflict');
      expect(result.saved_object.id).toBe('source');
      expect(result.alias_target_id).toBe('target');
      expect(events).toEqual(['ols_decided:0', 'saved_object_resolve:source:success']);
    });

    it('lets RBAC decide every candidate before OLS, so one privilege request serves both', async () => {
      mockAliases('target');
      mockDocs(
        createRawDoc(ACL_TYPE, 'source', { acl: PRIVATE_ACL }),
        createRawDoc(ACL_TYPE, 'target', { acl: RUN_ONLY_ACL })
      );

      await createRepository({ withSecurity: true }).resolve(ACL_TYPE, 'source');

      const [rbacOrder] =
        securityExtension.authorizeAndRedactInternalBulkResolve.mock.invocationCallOrder;
      const [olsOrder] = olsExtension.authorizeObjects.mock.invocationCallOrder;
      expect(rbacOrder).toBeLessThan(olsOrder);
      // RBAC sees the alias target as well, in case OLS hides the exact match.
      const [{ objects }] = securityExtension.authorizeAndRedactInternalBulkResolve.mock.calls[0];
      expect(
        objects.map((result) =>
          SavedObjectsErrorHelpers.isBulkResolveError(result)
            ? result.id
            : [result.saved_object.id, result.outcome]
        )
      ).toEqual([
        ['source', 'conflict'],
        ['target', 'aliasMatch'],
      ]);
    });

    it('resolves a type without an access policy as before', async () => {
      mockAliases('target');
      mockDocs(createRawDoc(OTHER_TYPE, 'source'), createRawDoc(OTHER_TYPE, 'target'));

      const result = await createRepository({ withSecurity: true }).resolve(OTHER_TYPE, 'source');

      expect(result.outcome).toBe('conflict');
      const [{ objects }] = securityExtension.authorizeAndRedactInternalBulkResolve.mock.calls[0];
      expect(objects).toHaveLength(1);
      expectNoOlsCalls();
    });
  });

  describe('#collectMultiNamespaceReferences', () => {
    const mockGraph = () =>
      client.mget
        .mockResponseOnce({
          docs: [
            createRawDoc(OTHER_TYPE, 'root', {
              references: [reference(ACL_TYPE, 'hidden'), reference(ACL_TYPE, 'visible')],
            }),
          ],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>)
        .mockResponseOnce({
          docs: [
            createRawDoc(ACL_TYPE, 'hidden', {
              acl: PRIVATE_ACL,
              originId: 'origin',
              references: [reference(OTHER_TYPE, 'secret')],
            }),
            createRawDoc(ACL_TYPE, 'visible', {
              acl: RUN_ONLY_ACL,
              references: [reference(OTHER_TYPE, 'shown')],
            }),
          ],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>)
        .mockResponseOnce({
          docs: [createRawDoc(OTHER_TYPE, 'secret'), createRawDoc(OTHER_TYPE, 'shown')],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>);

    it('reports a hidden object as missing and removes what only it references', async () => {
      mockGraph();

      const { objects } = await createRepository({
        withSecurity: true,
      }).collectMultiNamespaceReferences([{ type: OTHER_TYPE, id: 'root' }]);

      expect(objects.map(({ id, isMissing }) => [id, !!isMissing])).toEqual([
        ['root', false],
        ['hidden', true],
        ['visible', false],
        ['shown', false],
      ]);
      expect(objects[1]).toEqual({
        type: ACL_TYPE,
        id: 'hidden',
        spaces: [],
        inboundReferences: [{ type: OTHER_TYPE, id: 'root', name: 'ref-hidden' }],
        isMissing: true,
      });
      // The ACL is read along with the other root fields.
      expect(client.mget.mock.calls[1][0]?.docs?.map((doc) => doc._source)).toEqual([
        expect.arrayContaining(['acl']),
        expect.arrayContaining(['acl']),
      ]);
      // RBAC decided the whole graph first. The secret object is omitted, so its event is dropped.
      expect(events).toEqual([
        'ols_decided:0',
        'saved_object_collect_multinamespace_references:root:success',
        'saved_object_collect_multinamespace_references:hidden:failure',
        'saved_object_collect_multinamespace_references:visible:success',
        'saved_object_collect_multinamespace_references:shown:success',
        'ols_denied:hidden',
      ]);
    });

    it('keeps a requested hidden object as missing', async () => {
      client.mget.mockResponseOnce({
        docs: [createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL })],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { objects } = await createRepository().collectMultiNamespaceReferences([
        { type: ACL_TYPE, id: 'hidden' },
      ]);

      expect(objects).toEqual([
        { type: ACL_TYPE, id: 'hidden', spaces: [], inboundReferences: [], isMissing: true },
      ]);
    });
  });

  describe('operations that cannot enforce object-level security', () => {
    it('rejects raw search on an enforced type', async () => {
      await expect(
        createRepository().search({ type: ACL_TYPE, namespaces: ['default'] })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.search).not.toHaveBeenCalled();
    });

    it('rejects ES|QL on an enforced type', async () => {
      await expect(
        createRepository().esql({
          type: ACL_TYPE,
          namespaces: ['default'],
          pipeline: esql`LIMIT 10`,
        })
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.esql.query).not.toHaveBeenCalled();
    });

    it('rejects counters on an enforced type', async () => {
      await expect(
        createRepository().incrementCounter(ACL_TYPE, 'counter', ['count'])
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.update).not.toHaveBeenCalled();
    });
  });

  describe('#updateObjectsSpaces', () => {
    // Types with an access policy are always `multiple-isolated`, so they cannot be shared.
    it('refuses an enforced object on its own, before reading or authorizing it', async () => {
      const { objects } = await createRepository({ withSecurity: true }).updateObjectsSpaces(
        [{ type: ACL_TYPE, id: 'object' }],
        ['other-space'],
        []
      );

      expect(objects).toEqual([
        {
          type: ACL_TYPE,
          id: 'object',
          spaces: [],
          error: expect.objectContaining({ statusCode: 400 }),
        },
      ]);
      expect(client.mget).not.toHaveBeenCalled();
      expect(securityExtension.authorizeUpdateSpaces).not.toHaveBeenCalled();
      expect(client.bulk).not.toHaveBeenCalled();
      expectNoOlsCalls();
    });
  });

  describe('provider bugs', () => {
    it('fails a read, rather than allowing it, when the provider returns no decision', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'object', { acl: RUN_ONLY_ACL }));
      olsExtension.authorizeObjects.mockResolvedValue(new Map());

      await expect(createRepository().get(ACL_TYPE, 'object')).rejects.toMatchObject({
        output: { statusCode: 500 },
      });
    });
  });

  describe('a disabled OLS extension', () => {
    beforeEach(() => {
      Object.assign(olsExtension, { enabled: false });
    });

    it('enforces nothing and rejects nothing', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));
      await expect(createRepository().get(ACL_TYPE, 'hidden')).resolves.toMatchObject({
        id: 'hidden',
      });

      client.search.mockResponseOnce({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
        hits: { total: { value: 0, relation: 'eq' }, hits: [] },
      });
      await createRepository().search({ type: ACL_TYPE, namespaces: ['default'] });

      expectNoOlsCalls();
    });
  });

  describe('types without an access policy', () => {
    it('never reach the extension', async () => {
      client.get.mockResponseOnce(createRawDoc(OTHER_TYPE, 'other'));
      await createRepository().get(OTHER_TYPE, 'other');

      client.mget.mockResponseOnce({
        docs: [createRawDoc(OTHER_TYPE, 'other')],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
      await createRepository().bulkGet([{ type: OTHER_TYPE, id: 'other' }]);

      expectNoOlsCalls();
    });
  });
});
