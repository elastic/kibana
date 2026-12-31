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

import { errors as esErrors, type estypes } from '@elastic/elasticsearch';
import { esql } from '@elastic/esql';
import {
  buildAclReadFilter,
  type Acl,
  type AclChange,
  type AclWarning,
  type InitialAccess,
} from '@kbn/ols';
import { FIXTURE_POLICY } from '@kbn/ols/src/__fixtures__';
import { loggerMock } from '@kbn/logging-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import {
  LEGACY_URL_ALIAS_TYPE,
  encodeHitVersion,
  readAclFromRawSource,
} from '@kbn/core-saved-objects-base-server-internal';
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
/** Everybody can view, use, edit, and delete the object. */
const PUBLIC_ACL = { version: 1, owner: OWNER, general: { access: 'edit' }, entries: [] };
/** The ACL that the OLS extension creates for a new object in these tests. */
const INITIAL_ACL: Acl = {
  version: 1,
  owner: { type: 'user', id: 'u_creator' },
  general: { access: 'none' },
  entries: [],
};
/** The initial access that a caller requests for a new object. */
const REQUESTED_ACCESS: InitialAccess = { general: { access: 'none' } };
/** A caller's version of another document than the one the repository read. */
const STALE_VERSION = encodeHitVersion({ _seq_no: 4, _primary_term: 2 });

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

const notFoundDoc = (type: string, id: string) => ({
  found: false,
  _id: `${type}:${id}`,
  _index: INDEX,
});

const writeResponse = (type: string, id: string): estypes.WriteResponseBase => ({
  _id: `${type}:${id}`,
  _index: INDEX,
  _version: 2,
  _shards: { total: 1, successful: 1, failed: 0 },
  result: 'created',
  _seq_no: 6,
  _primary_term: 2,
});

const reference = (type: string, id: string) => ({ type, id, name: `ref-${id}` });

/** Returns the ID and error status code, if any, of each bulk result. */
const getStatusCodes = (results: Array<Parameters<typeof isSavedObjectErrorResult>[0]>) =>
  results.map((result) => [
    result.id,
    isSavedObjectErrorResult(result) ? result.error.statusCode : undefined,
  ]);

describe('object-level security in the repository', () => {
  let client: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let olsExtension: jest.Mocked<ISavedObjectsOlsExtension>;
  let securityExtension: ReturnType<typeof savedObjectsExtensionsMock.createSecurityExtension>;
  let logger: ReturnType<typeof loggerMock.create>;
  /** The audit events, in the order the extensions wrote them. */
  let events: string[];

  const registry = createRegistry();
  registry.registerType(
    createType(ACL_TYPE, { namespaceType: 'multiple-isolated', accessPolicy: FIXTURE_POLICY })
  );
  const documentMigrator = createDocumentMigrator(registry);
  // The mock extension decides like the fail-closed default: general access only.
  const failClosedExtension = createFailClosedOlsExtension(registry);

  const createRepository = ({
    withSecurity = false,
    withOls = true,
  } = {}): SavedObjectsRepository => {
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
      logger,
      extensions: {
        ...(withOls && { olsExtension }),
        ...(withSecurity && { securityExtension }),
      },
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
    logger = loggerMock.create();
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
    const fullyAuthorized = { status: 'fully_authorized' as const, typeMap: new Map() };
    securityExtension.authorizeCreate.mockImplementation(async ({ object, auditScope }) => {
      holdSecurityEvents('saved_object_create', [object], auditScope);
      return fullyAuthorized;
    });
    securityExtension.authorizeBulkCreate.mockImplementation(async ({ objects, auditScope }) => {
      holdSecurityEvents('saved_object_create', objects, auditScope);
      return fullyAuthorized;
    });
    securityExtension.authorizeUpdate.mockImplementation(async ({ object, auditScope }) => {
      holdSecurityEvents('saved_object_update', [object], auditScope);
      return fullyAuthorized;
    });
    securityExtension.authorizeBulkUpdate.mockImplementation(async ({ objects, auditScope }) => {
      holdSecurityEvents('saved_object_update', objects, auditScope);
      return fullyAuthorized;
    });
    securityExtension.authorizeDelete.mockImplementation(async ({ object, auditScope }) => {
      holdSecurityEvents('saved_object_delete', [object], auditScope);
      return fullyAuthorized;
    });
    securityExtension.authorizeBulkDelete.mockImplementation(async ({ objects, auditScope }) => {
      holdSecurityEvents('saved_object_delete', objects, auditScope);
      return fullyAuthorized;
    });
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
      expect(result).not.toHaveProperty('acl');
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
      expect(savedObjects[0]).not.toHaveProperty('acl');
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

  describe('writes', () => {
    /** The ACL as a write stores it: one object, with single values. */
    const STORED_INITIAL_ACL = expect.objectContaining({
      version: 1,
      owner: INITIAL_ACL.owner,
      general: { access: 'none' },
    });

    /** Mocks the create preflight: the object, then its legacy URL alias in the default space. */
    const mockCreatePreflight = (...docs: object[]) =>
      client.mget.mockResponseOnce({
        docs: docs.flatMap((doc) => [doc, { found: false, _id: 'alias', _index: INDEX }]),
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

    /** Records each Elasticsearch write in the audit events, so tests can check the order. */
    const recordWrites = () => {
      client.index.mockResponseImplementation((params) => {
        events.push(`write:${params.id}`);
        return { body: { ...writeResponse(ACL_TYPE, 'any'), _id: params.id ?? '' } };
      });
      client.create.mockResponseImplementation((params) => {
        events.push(`write:${params.id}`);
        return { body: { ...writeResponse(ACL_TYPE, 'any'), _id: params.id } };
      });
    };

    /** Echoes every bulk write as a success, in request order. */
    const mockBulkWrites = (failures: Record<string, number> = {}) =>
      client.bulk.mockResponseImplementationOnce(({ operations = [] }) => ({
        body: {
          took: 1,
          errors: Object.keys(failures).length > 0,
          items: (operations as Array<Record<string, { _id: string }>>)
            .filter((action) => {
              const [method] = Object.keys(action);
              return ['create', 'index', 'delete'].includes(method);
            })
            .map((action) => {
              const [method, { _id }] = Object.entries(action)[0];
              const status = failures[_id] ?? 200;
              return {
                [method]: {
                  _id,
                  _index: INDEX,
                  status,
                  ...(status === 409
                    ? { error: { type: 'version_conflict_engine_exception', reason: 'conflict' } }
                    : { result: method === 'delete' ? 'deleted' : 'created', _seq_no: 6 }),
                  _primary_term: 2,
                },
              };
            }),
        } as estypes.BulkResponse,
      }));

    /** Returns the action and source of each bulk write, by document ID, in request order. */
    const getBulkWrites = () => {
      const operations = client.bulk.mock.calls[0][0].operations as Array<
        Record<string, Record<string, unknown>>
      >;
      const writes = new Map<string, { method: string; action: object; source?: object }>();
      for (let index = 0; index < operations.length;) {
        const [method, action] = Object.entries(operations[index])[0];
        const hasSource = method !== 'delete';
        writes.set(action._id as string, {
          method,
          action,
          ...(hasSource && { source: operations[index + 1] }),
        });
        index += hasSource ? 2 : 1;
      }
      return writes;
    };

    const expectNoWrites = () => {
      expect(client.index).not.toHaveBeenCalled();
      expect(client.create).not.toHaveBeenCalled();
      expect(client.delete).not.toHaveBeenCalled();
      expect(client.bulk).not.toHaveBeenCalled();
    };

    beforeEach(() => {
      olsExtension.getInitialAcl.mockResolvedValue(INITIAL_ACL);
    });

    describe('#create', () => {
      it('reports an occupied ID without overwrite as a conflict, without asking OLS', async () => {
        // A create at a free ID succeeds, so a 404 would still show that the ID is taken, and
        // would add that the caller cannot view the object.
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

        const error = await createRepository()
          .create(ACL_TYPE, { title: 'new' }, { id: 'hidden' })
          .catch((e) => e);

        expect(error.output.statusCode).toBe(409);
        expect(error.output.payload.metadata).toBeUndefined();
        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('reports an overwrite of an object the caller cannot view as missing', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

        await expect(
          createRepository().create(ACL_TYPE, { title: 'new' }, { id: 'hidden', overwrite: true })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });
        expect(olsExtension.authorizeObjects).toHaveBeenCalledWith(
          expect.objectContaining({ operation: 'edit' })
        );
        expectNoWrites();
      });

      it('reports a visible object without overwrite as an existing object', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));

        const error = await createRepository()
          .create(ACL_TYPE, { title: 'new' }, { id: 'visible' })
          .catch((e) => e);

        expect(error.output.statusCode).toBe(409);
        expect(error.output.payload.metadata).toBeUndefined();
        expectNoWrites();
      });

      it('forbids overwriting a visible object the caller cannot edit', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));

        await expect(
          createRepository().create(ACL_TYPE, { title: 'new' }, { id: 'visible', overwrite: true })
        ).rejects.toMatchObject({ output: { statusCode: 403 } });
        expectNoWrites();
      });

      it('keeps the stored ACL on overwrite and binds the write to the document it read', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        recordWrites();

        await createRepository().create(
          ACL_TYPE,
          { title: 'new' },
          { id: 'public', overwrite: true }
        );

        expect(client.create).not.toHaveBeenCalled();
        const request = client.index.mock.calls[0][0];
        expect(request).toMatchObject({ if_seq_no: 5, if_primary_term: 2 });
        expect(request.document).toMatchObject({
          acl: { version: 1, owner: OWNER, general: { access: 'edit' } },
        });
        expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
      });

      it("refuses a caller's version of another document, after OLS has decided", async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        const stale = await createRepository()
          .create(
            ACL_TYPE,
            { title: 'new' },
            { id: 'public', overwrite: true, version: STALE_VERSION }
          )
          .catch((e) => e);
        expect(stale.output).toMatchObject({
          statusCode: 409,
          payload: { metadata: { isStale: true } },
        });

        // A hidden object is missing, whatever version the caller sends.
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));
        await expect(
          createRepository().create(
            ACL_TYPE,
            { title: 'new' },
            { id: 'hidden', overwrite: true, version: STALE_VERSION }
          )
        ).rejects.toMatchObject({ output: { statusCode: 404 } });
        expectNoWrites();
      });

      it('marks the conflict of a bound overwrite as stale', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        client.index.mockImplementationOnce(() => {
          throw SavedObjectsErrorHelpers.createConflictError(ACL_TYPE, 'public');
        });

        const error = await createRepository()
          .create(ACL_TYPE, { title: 'new' }, { id: 'public', overwrite: true })
          .catch((e) => e);

        expect(error.output).toMatchObject({
          statusCode: 409,
          payload: { metadata: { isStale: true } },
        });
      });

      it('stores the initial ACL of a new object, and never replaces one created meanwhile', async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));
        recordWrites();

        await createRepository().create(ACL_TYPE, { title: 'new' }, { id: 'new', overwrite: true });

        expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
          type: ACL_TYPE,
          id: 'new',
          namespace: undefined,
        });
        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        // `create` fails with a conflict if an object was created after the preflight read.
        expect(client.index).not.toHaveBeenCalled();
        expect(client.create.mock.calls[0][0].document).toMatchObject({ acl: STORED_INITIAL_ACL });
      });

      it("refuses a caller's version when no object was found, before it creates an ACL", async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));

        const error = await createRepository()
          .create(
            ACL_TYPE,
            { title: 'new' },
            { id: 'new', overwrite: true, version: STALE_VERSION }
          )
          .catch((e) => e);

        // The version names a document that nobody checked, for example one created meanwhile.
        expect(error.output).toMatchObject({
          statusCode: 409,
          payload: { metadata: { isStale: true } },
        });
        expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('decides after RBAC, and writes the held events before the object', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        recordWrites();

        await createRepository({ withSecurity: true }).create(
          ACL_TYPE,
          { title: 'new' },
          { id: 'public', overwrite: true }
        );

        expect(events).toEqual([
          'ols_decided:0',
          'saved_object_create:public:success',
          `write:${ACL_TYPE}:public`,
        ]);
      });

      it('passes the requested initial access to the extension for a new object', async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));
        recordWrites();

        await createRepository().create(
          ACL_TYPE,
          { title: 'new' },
          { id: 'new', overwrite: true, initialAcl: REQUESTED_ACCESS }
        );

        expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
          type: ACL_TYPE,
          id: 'new',
          namespace: undefined,
          requested: REQUESTED_ACCESS,
        });
        expect(client.create.mock.calls[0][0].document).toMatchObject({ acl: STORED_INITIAL_ACL });
      });

      it('refuses initial access on an overwrite, because the object keeps its access', async () => {
        mockCreatePreflight(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));

        await expect(
          createRepository().create(
            ACL_TYPE,
            { title: 'new' },
            { id: 'public', overwrite: true, initialAcl: REQUESTED_ACCESS }
          )
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('refuses initial access for a type without an access policy', async () => {
        mockCreatePreflight(notFoundDoc(OTHER_TYPE, 'other'));

        await expect(
          createRepository().create(
            OTHER_TYPE,
            { title: 'new' },
            { id: 'other', initialAcl: REQUESTED_ACCESS }
          )
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('refuses initial access on a repository without the OLS extension', async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));

        await expect(
          createRepository({ withOls: false }).create(
            ACL_TYPE,
            { title: 'new' },
            { id: 'new', initialAcl: REQUESTED_ACCESS }
          )
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expectNoWrites();
      });
    });

    describe('#bulkCreate', () => {
      it('reports a hidden occupied ID as a conflict in place, and creates the other objects', async () => {
        mockCreatePreflight(
          createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
          notFoundDoc(ACL_TYPE, 'new'),
          notFoundDoc(OTHER_TYPE, 'other')
        );
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate([
          { type: ACL_TYPE, id: 'hidden', attributes: { title: 'new' } },
          { type: ACL_TYPE, id: 'new', attributes: { title: 'new' } },
          { type: OTHER_TYPE, id: 'other', attributes: { title: 'new' } },
        ]);

        expect(getStatusCodes(savedObjects)).toEqual([
          ['hidden', 409],
          ['new', undefined],
          ['other', undefined],
        ]);
        // Without overwrite, OLS decides nothing: a taken ID is a conflict for every caller.
        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
        const writes = getBulkWrites();
        // The writes keep the order of the objects.
        expect([...writes.keys()]).toEqual([`${ACL_TYPE}:new`, `${OTHER_TYPE}:other`]);
        expect(writes.get(`${ACL_TYPE}:new`)).toMatchObject({
          method: 'create',
          source: { acl: STORED_INITIAL_ACL },
        });
        expect(writes.get(`${OTHER_TYPE}:other`)?.source).not.toHaveProperty('acl');
      });

      it('keeps and binds the stored ACL on overwrite, and creates a new object without replacing one', async () => {
        mockCreatePreflight(
          createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }),
          createRawDoc(ACL_TYPE, 'run-only', { acl: RUN_ONLY_ACL }),
          notFoundDoc(ACL_TYPE, 'new')
        );
        mockBulkWrites({ [`${ACL_TYPE}:public`]: 409 });

        const { saved_objects: savedObjects } = await createRepository().bulkCreate(
          [
            { type: ACL_TYPE, id: 'public', attributes: { title: 'new' } },
            { type: ACL_TYPE, id: 'run-only', attributes: { title: 'new' } },
            { type: ACL_TYPE, id: 'new', attributes: { title: 'new' } },
          ],
          { overwrite: true }
        );

        expect(getStatusCodes(savedObjects)).toEqual([
          ['public', 409],
          ['run-only', 403],
          ['new', undefined],
        ]);
        // The bound overwrite conflicted: the object changed after it was read.
        expect(savedObjects[0]).toMatchObject({ error: { metadata: { isStale: true } } });
        const writes = getBulkWrites();
        expect(writes.get(`${ACL_TYPE}:public`)).toEqual({
          method: 'index',
          action: expect.objectContaining({ if_seq_no: 5, if_primary_term: 2 }),
          source: expect.objectContaining({
            acl: { version: 1, owner: OWNER, general: { access: 'edit' } },
          }),
        });
        expect(writes.get(`${ACL_TYPE}:new`)).toMatchObject({
          method: 'create',
          source: { acl: STORED_INITIAL_ACL },
        });
      });

      it('reports an overwrite of a hidden object as missing in place', async () => {
        mockCreatePreflight(
          createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
          notFoundDoc(ACL_TYPE, 'new')
        );
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate(
          [
            { type: ACL_TYPE, id: 'hidden', attributes: { title: 'new' } },
            { type: ACL_TYPE, id: 'new', attributes: { title: 'new' } },
          ],
          { overwrite: true }
        );

        expect(getStatusCodes(savedObjects)).toEqual([
          ['hidden', 404],
          ['new', undefined],
        ]);
        expect(olsExtension.authorizeObjects).toHaveBeenCalledWith(
          expect.objectContaining({ operation: 'edit' })
        );
        expect([...getBulkWrites().keys()]).toEqual([`${ACL_TYPE}:new`]);
      });

      it("refuses a caller's version when no object was found, in place", async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'versioned'), notFoundDoc(ACL_TYPE, 'new'));
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate(
          [
            {
              type: ACL_TYPE,
              id: 'versioned',
              attributes: { title: 'new' },
              version: STALE_VERSION,
            },
            { type: ACL_TYPE, id: 'new', attributes: { title: 'new' } },
          ],
          { overwrite: true }
        );

        expect(getStatusCodes(savedObjects)).toEqual([
          ['versioned', 409],
          ['new', undefined],
        ]);
        expect(savedObjects[0]).toMatchObject({ error: { metadata: { isStale: true } } });
        // Only the object that is written gets an initial ACL.
        expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
        expect(olsExtension.getInitialAcl).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'new' })
        );
        expect([...getBulkWrites().keys()]).toEqual([`${ACL_TYPE}:new`]);
      });
      it("ignores a caller's version without overwrite, as before", async () => {
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'versioned'));
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate([
          { type: ACL_TYPE, id: 'versioned', attributes: { title: 'new' }, version: STALE_VERSION },
        ]);

        expect(getStatusCodes(savedObjects)).toEqual([['versioned', undefined]]);
        expect(olsExtension.getInitialAcl).toHaveBeenCalledTimes(1);
        expect(getBulkWrites().get(`${ACL_TYPE}:versioned`)).toMatchObject({
          method: 'create',
          action: expect.not.objectContaining({ if_seq_no: expect.anything() }),
          source: { acl: STORED_INITIAL_ACL },
        });
      });

      it('passes the requested initial access per object, and refuses it for an object that exists', async () => {
        mockCreatePreflight(
          createRawDoc(ACL_TYPE, 'existing', { acl: PUBLIC_ACL }),
          notFoundDoc(ACL_TYPE, 'new'),
          notFoundDoc(OTHER_TYPE, 'other'),
          notFoundDoc(ACL_TYPE, 'default')
        );
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate(
          [
            {
              type: ACL_TYPE,
              id: 'existing',
              attributes: { title: 'new' },
              initialAcl: REQUESTED_ACCESS,
            },
            {
              type: ACL_TYPE,
              id: 'new',
              attributes: { title: 'new' },
              initialAcl: REQUESTED_ACCESS,
            },
            {
              type: OTHER_TYPE,
              id: 'other',
              attributes: { title: 'new' },
              initialAcl: REQUESTED_ACCESS,
            },
            { type: ACL_TYPE, id: 'default', attributes: { title: 'new' } },
          ],
          { overwrite: true }
        );

        expect(getStatusCodes(savedObjects)).toEqual([
          // An overwrite keeps the stored access, so it cannot request initial access.
          ['existing', 400],
          ['new', undefined],
          // The type has no ACL to store the requested access in.
          ['other', 400],
          ['default', undefined],
        ]);
        expect(olsExtension.getInitialAcl.mock.calls.map(([params]) => params)).toEqual([
          { type: ACL_TYPE, id: 'new', namespace: undefined, requested: REQUESTED_ACCESS },
          { type: ACL_TYPE, id: 'default', namespace: undefined, requested: undefined },
        ]);
        expect([...getBulkWrites().keys()]).toEqual([`${ACL_TYPE}:new`, `${ACL_TYPE}:default`]);
      });

      it('applies the initial access of the call to every object, unless an object requests its own', async () => {
        const ownRequest: InitialAccess = { general: { access: 'edit' } };
        mockCreatePreflight(
          createRawDoc(ACL_TYPE, 'existing', { acl: PUBLIC_ACL }),
          notFoundDoc(ACL_TYPE, 'default'),
          notFoundDoc(ACL_TYPE, 'own'),
          notFoundDoc(OTHER_TYPE, 'other')
        );
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkCreate(
          [
            { type: ACL_TYPE, id: 'existing', attributes: { title: 'new' } },
            { type: ACL_TYPE, id: 'default', attributes: { title: 'new' } },
            { type: ACL_TYPE, id: 'own', attributes: { title: 'new' }, initialAcl: ownRequest },
            { type: OTHER_TYPE, id: 'other', attributes: { title: 'new' } },
          ],
          { overwrite: true, initialAcl: REQUESTED_ACCESS }
        );

        // The request of the call is never dropped: an object that cannot take it fails.
        expect(getStatusCodes(savedObjects)).toEqual([
          ['existing', 400],
          ['default', undefined],
          ['own', undefined],
          ['other', 400],
        ]);
        expect(olsExtension.getInitialAcl.mock.calls.map(([params]) => params)).toEqual([
          { type: ACL_TYPE, id: 'default', namespace: undefined, requested: REQUESTED_ACCESS },
          { type: ACL_TYPE, id: 'own', namespace: undefined, requested: ownRequest },
        ]);
        expect([...getBulkWrites().keys()]).toEqual([`${ACL_TYPE}:default`, `${ACL_TYPE}:own`]);
      });
    });

    describe('#update', () => {
      it('reports a hidden object as missing, and forbids an edit the caller cannot make', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));
        await expect(
          createRepository().update(ACL_TYPE, 'hidden', { title: 'changed' })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'run-only', { acl: RUN_ONLY_ACL }));
        await expect(
          createRepository().update(ACL_TYPE, 'run-only', { title: 'changed' })
        ).rejects.toMatchObject({ output: { statusCode: 403 } });

        expect(olsExtension.authorizeObjects).toHaveBeenCalledWith(
          expect.objectContaining({ operation: 'edit' })
        );
        expectNoWrites();
      });

      it("keeps the stored ACL, and refuses a caller's version of another document", async () => {
        client.get.mockResponse(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        recordWrites();

        await createRepository().update(ACL_TYPE, 'public', { title: 'changed' });
        const request = client.index.mock.calls[0][0];
        expect(request).toMatchObject({ if_seq_no: 5, if_primary_term: 2 });
        expect(request.document).toMatchObject({
          acl: { version: 1, owner: OWNER, general: { access: 'edit' } },
        });

        await expect(
          createRepository().update(
            ACL_TYPE,
            'public',
            { title: 'changed' },
            { version: STALE_VERSION }
          )
        ).rejects.toMatchObject({
          output: { statusCode: 409, payload: { metadata: { isStale: true } } },
        });
        expect(client.index).toHaveBeenCalledTimes(1);
      });

      it('reads and authorizes the object again when it retries after a conflict', async () => {
        client.get.mockResponse(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        client.index
          .mockImplementationOnce(() => {
            throw SavedObjectsErrorHelpers.createConflictError(ACL_TYPE, 'public');
          })
          .mockResponseOnce(writeResponse(ACL_TYPE, 'public') as estypes.IndexResponse);

        await createRepository({ withSecurity: true }).update(ACL_TYPE, 'public', {
          title: 'changed',
        });

        expect(client.get).toHaveBeenCalledTimes(2);
        expect(olsExtension.authorizeObjects).toHaveBeenCalledTimes(2);
        // Each attempt writes its own events.
        expect(events.filter((event) => event.startsWith('saved_object_update'))).toHaveLength(2);
      });

      it('stores the initial ACL when an upsert creates the object', async () => {
        client.get.mockResponseOnce(
          notFoundDoc(ACL_TYPE, 'new') as estypes.GetGetResult<SavedObjectsRawDocSource>
        );
        mockCreatePreflight(notFoundDoc(ACL_TYPE, 'new'));
        recordWrites();

        await createRepository().update(
          ACL_TYPE,
          'new',
          { title: 'changed' },
          { upsert: { title: 'created' } }
        );

        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        expect(olsExtension.getInitialAcl).toHaveBeenCalledWith({
          type: ACL_TYPE,
          id: 'new',
          namespace: undefined,
        });
        expect(client.create.mock.calls[0][0].document).toMatchObject({ acl: STORED_INITIAL_ACL });
      });
    });

    describe('#bulkUpdate', () => {
      it('turns denied objects into errors and binds the allowed writes', async () => {
        client.mget.mockResponseOnce({
          docs: [
            createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
            createRawDoc(ACL_TYPE, 'run-only', { acl: RUN_ONLY_ACL }),
            createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }),
            createRawDoc(ACL_TYPE, 'stale', { acl: PUBLIC_ACL }),
          ],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>);
        mockBulkWrites();

        const { saved_objects: savedObjects } = await createRepository().bulkUpdate([
          { type: ACL_TYPE, id: 'hidden', attributes: { title: 'changed' } },
          { type: ACL_TYPE, id: 'run-only', attributes: { title: 'changed' } },
          { type: ACL_TYPE, id: 'public', attributes: { title: 'changed' } },
          { type: ACL_TYPE, id: 'stale', attributes: { title: 'changed' }, version: STALE_VERSION },
        ]);

        expect(getStatusCodes(savedObjects)).toEqual([
          ['hidden', 404],
          ['run-only', 403],
          ['public', undefined],
          ['stale', 409],
        ]);
        const writes = getBulkWrites();
        expect([...writes.keys()]).toEqual([`${ACL_TYPE}:public`]);
        expect(writes.get(`${ACL_TYPE}:public`)).toEqual({
          method: 'index',
          action: expect.objectContaining({ if_seq_no: 5, if_primary_term: 2 }),
          source: expect.objectContaining({
            acl: { version: 1, owner: OWNER, general: { access: 'edit' } },
          }),
        });
      });

      it('decides each object in its own space', async () => {
        client.mget.mockResponseOnce({
          docs: [
            createRawDoc(ACL_TYPE, 'here', { acl: PUBLIC_ACL }),
            createRawDoc(ACL_TYPE, 'there', { acl: PUBLIC_ACL, namespaces: ['there'] }),
          ],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>);
        mockBulkWrites();

        await createRepository().bulkUpdate([
          { type: ACL_TYPE, id: 'here', attributes: { title: 'changed' } },
          { type: ACL_TYPE, id: 'there', attributes: { title: 'changed' }, namespace: 'there' },
        ]);

        expect(
          olsExtension.authorizeObjects.mock.calls.map(([params]) => params.namespace)
        ).toEqual([undefined, 'there']);
      });
    });

    describe('#delete', () => {
      it('reports a hidden object as missing, and forbids a delete the caller cannot make', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));
        await expect(createRepository().delete(ACL_TYPE, 'hidden')).rejects.toMatchObject({
          output: { statusCode: 404 },
        });

        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'run-only', { acl: RUN_ONLY_ACL }));
        await expect(createRepository().delete(ACL_TYPE, 'run-only')).rejects.toMatchObject({
          output: { statusCode: 403 },
        });

        expect(olsExtension.authorizeObjects).toHaveBeenCalledWith(
          expect.objectContaining({ operation: 'delete' })
        );
        expectNoWrites();
      });

      it('binds the delete to the document it read, and marks its conflict as stale', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        client.delete.mockImplementationOnce(() => {
          throw SavedObjectsErrorHelpers.createConflictError(ACL_TYPE, 'public');
        });

        await expect(createRepository().delete(ACL_TYPE, 'public')).rejects.toMatchObject({
          output: { statusCode: 409, payload: { metadata: { isStale: true } } },
        });
        expect(client.delete).toHaveBeenCalledWith(
          expect.objectContaining({ if_seq_no: 5, if_primary_term: 2 }),
          expect.anything()
        );
      });

      it("accepts the caller's version of the document it read, and refuses another", async () => {
        client.get.mockResponse(createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }));
        client.delete.mockResponseOnce({
          _id: `${ACL_TYPE}:public`,
          _index: INDEX,
          result: 'deleted',
        } as estypes.DeleteResponse);

        await createRepository().delete(ACL_TYPE, 'public', {
          version: encodeHitVersion({ _seq_no: 5, _primary_term: 2 }),
        });
        expect(client.delete.mock.calls[0][0]).toMatchObject({ if_seq_no: 5, if_primary_term: 2 });

        await expect(
          createRepository().delete(ACL_TYPE, 'public', { version: STALE_VERSION })
        ).rejects.toMatchObject({
          output: { statusCode: 409, payload: { metadata: { isStale: true } } },
        });
        expect(client.delete).toHaveBeenCalledTimes(1);
      });
    });

    describe('#bulkDelete', () => {
      it('turns denied objects into errors and maps the other results by request index', async () => {
        client.mget.mockResponseOnce({
          docs: [
            createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }),
            createRawDoc(ACL_TYPE, 'public', { acl: PUBLIC_ACL }),
            createRawDoc(OTHER_TYPE, 'other'),
          ],
        } as estypes.MgetResponse<SavedObjectsRawDocSource>);
        mockBulkWrites({ [`${OTHER_TYPE}:other`]: 409 });

        const { statuses } = await createRepository().bulkDelete([
          { type: ACL_TYPE, id: 'hidden' },
          { type: ACL_TYPE, id: 'public' },
          { type: OTHER_TYPE, id: 'other' },
        ]);

        expect(statuses.map(({ id, success, error }) => [id, success, error?.statusCode])).toEqual([
          ['hidden', false, 404],
          ['public', true, undefined],
          ['other', false, 409],
        ]);
        // An unbound delete keeps the conflict it always had.
        expect(statuses[2].error).not.toHaveProperty('metadata');
        const writes = getBulkWrites();
        expect([...writes.keys()]).toEqual([`${ACL_TYPE}:public`, `${OTHER_TYPE}:other`]);
        expect(writes.get(`${ACL_TYPE}:public`)?.action).toMatchObject({ if_seq_no: 5 });
        expect(writes.get(`${OTHER_TYPE}:other`)?.action).not.toHaveProperty('if_seq_no');
      });
    });

    describe('#changeAcl', () => {
      const CHANGE: AclChange = { kind: 'replace', general: { access: 'none' }, entries: [] };
      /** The ACL that the OLS extension returns for the change. */
      const NEXT_ACL: Acl = {
        version: 1,
        owner: { type: 'user', id: OWNER.id },
        general: { access: 'none' },
        entries: [],
      };
      /** The version of the document that `createRawDoc` returns. */
      const READ_VERSION = encodeHitVersion(SEQ_NO_PROPS);

      /** Authorizes the change, and records when the extension writes its audit events. */
      /** Records the change's audit events as `ols_update`, or `ols_update:unknown`. */
      const recordChangeEvents = (outcome?: 'success' | 'unknown') =>
        void events.push(outcome === 'unknown' ? 'ols_update:unknown' : 'ols_update');
      const mockAuthorizedChange = (commitAudit = recordChangeEvents) =>
        olsExtension.authorizeAclChange.mockResolvedValue({
          next: NEXT_ACL,
          warnings: [],
          commitAudit,
        });

      it('refuses a type without an access policy, before any read', async () => {
        await expect(
          createRepository().changeAcl(OTHER_TYPE, 'other', CHANGE, { version: READ_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(client.get).not.toHaveBeenCalled();
        expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
      });

      it('refuses every change on a repository without the OLS extension, before any read', async () => {
        await expect(
          createRepository({ withOls: false }).changeAcl(ACL_TYPE, 'public', CHANGE, {
            version: READ_VERSION,
          })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expect(client.get).not.toHaveBeenCalled();
      });

      it('reports an object that does not exist as missing', async () => {
        client.get.mockResponseOnce(
          notFoundDoc(ACL_TYPE, 'missing') as estypes.GetResponse<SavedObjectsRawDocSource>
        );

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'missing', CHANGE, { version: READ_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('reports an object in another space as missing', async () => {
        client.get.mockResponseOnce(
          createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL, namespaces: ['other_space'] })
        );
        mockAuthorizedChange();

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        expect(olsExtension.authorizeObjects).not.toHaveBeenCalled();
        expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('reports a hidden object as missing, even when the version is stale', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

        const error = await createRepository()
          .changeAcl(ACL_TYPE, 'hidden', CHANGE, { version: STALE_VERSION })
          .catch((e) => e);

        // A conflict would show that the object exists, and that it changed.
        expect(error.output).toMatchObject({ statusCode: 404 });
        expect(events).toEqual(['ols_decided:0', 'ols_denied:hidden']);
        expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('refuses a malformed version as a bad request to a caller who can make the change', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange();

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: 'abc' })
        ).rejects.toMatchObject({ output: { statusCode: 400 } });

        expectNoWrites();
      });

      it.each([
        ['an empty version', ''],
        ['no version', undefined],
      ])(
        'refuses %s as a bad request, rather than changing the object it read',
        async (_, version) => {
          client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
          mockAuthorizedChange();

          await expect(
            createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, {
              // @ts-expect-error a caller that breaks the contract
              version,
            })
          ).rejects.toMatchObject({ output: { statusCode: 400 } });

          expectNoWrites();
        }
      );

      it('reports a hidden object as missing, even without a version', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

        await expect(
          // @ts-expect-error a caller that breaks the contract
          createRepository().changeAcl(ACL_TYPE, 'hidden', CHANGE, {})
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        expectNoWrites();
      });

      it('reports a hidden object as missing, even when the version is malformed', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'hidden', { acl: PRIVATE_ACL }));

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'hidden', CHANGE, { version: 'abc' })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();
        expectNoWrites();
      });

      it('reports a stale version as a conflict to a caller who can make the change', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange();

        const error = await createRepository()
          .changeAcl(ACL_TYPE, 'visible', CHANGE, { version: STALE_VERSION })
          .catch((e) => e);

        expect(error.output).toMatchObject({
          statusCode: 409,
          payload: { metadata: { isStale: true } },
        });
        expectNoWrites();
        // Nothing is stored, so the change is not audited.
        expect(events).toEqual(['ols_decided:0']);
      });

      it('reports the refusal of the extension, not a conflict, when the version is stale', async () => {
        // The ACL lets everybody view the object, but the extension also applies the caller's
        // privileges for the type and the space. A conflict would show that the object exists.
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        olsExtension.authorizeAclChange.mockRejectedValue(
          SavedObjectsErrorHelpers.createGenericNotFoundError(ACL_TYPE, 'visible')
        );

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: STALE_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });

        expectNoWrites();
      });

      it('writes nothing when the extension refuses the change', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        olsExtension.authorizeAclChange.mockRejectedValue(
          SavedObjectsErrorHelpers.decorateForbiddenError(new Error('Unable to manage access'))
        );

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 403 } });

        expectNoWrites();
      });

      it('fails when the extension returns no ACL to store, so the stored ACL is never erased', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        olsExtension.authorizeAclChange.mockResolvedValue({
          // @ts-expect-error a provider bug
          next: undefined,
          warnings: [],
          commitAudit: jest.fn(),
        });

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).rejects.toMatchObject({ output: { statusCode: 500 } });

        expectNoWrites();
      });

      it('replaces only the ACL, bound to the document it read, and audits the change once it is stored', async () => {
        const doc = createRawDoc(ACL_TYPE, 'visible', {
          acl: RUN_ONLY_ACL,
          // A dotted root key is part of the stored ACL, so the change must remove it.
          'acl.entries': [{ type: 'user', id: 'u_revoked', access: 'use' }],
          originId: 'origin',
        });
        client.get.mockResponseOnce(doc);
        recordWrites();
        const warnings: AclWarning[] = [
          {
            target: 'entry',
            principal: { type: 'user', id: 'u_grantee' },
            access: 'use',
            reason: 'missing_feature_privileges',
          },
        ];
        olsExtension.authorizeAclChange.mockResolvedValue({
          next: NEXT_ACL,
          warnings,
          commitAudit: () => void events.push('ols_update'),
        });

        const result = await createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, {
          version: READ_VERSION,
        });

        expect(olsExtension.authorizeAclChange).toHaveBeenCalledWith({
          type: ACL_TYPE,
          id: 'visible',
          namespace: undefined,
          name: 'Title of visible',
          // The current ACL includes the grant in the dotted root key.
          current: readAclFromRawSource(doc._source),
          change: CHANGE,
        });
        expect(readAclFromRawSource(doc._source)?.entries).toHaveLength(1);
        expect(client.index).toHaveBeenCalledTimes(1);
        expect(client.index.mock.calls[0][0]).toEqual({
          id: `${ACL_TYPE}:visible`,
          index: INDEX,
          // Everything except the ACL is written back as it was read, `updated_at` included.
          document: {
            type: ACL_TYPE,
            namespaces: ['default'],
            [ACL_TYPE]: { title: 'Title of visible' },
            references: [],
            updated_at: '2020-01-01T00:00:00.000Z',
            originId: 'origin',
            acl: { version: 1, owner: OWNER, general: { access: 'none' } },
          },
          if_seq_no: 5,
          if_primary_term: 2,
          refresh: 'wait_for',
          require_alias: true,
        });
        // A retry would send the same sequence number, and report a stored change as a conflict.
        expect(client.index.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
        expect(events).toEqual(['ols_decided:0', `write:${ACL_TYPE}:visible`, 'ols_update']);
        expect(result).toEqual({
          type: ACL_TYPE,
          id: 'visible',
          version: encodeHitVersion({ _seq_no: 6, _primary_term: 2 }),
          acl: readAclFromRawSource({ acl: NEXT_ACL }),
          warnings,
        });
      });

      it('reports a concurrent change as a conflict, and audits no change', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange();
        client.index.mockRejectedValueOnce(
          SavedObjectsErrorHelpers.createConflictError(ACL_TYPE, 'visible')
        );

        const error = await createRepository()
          .changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
          .catch((e) => e);

        expect(error.output).toMatchObject({
          statusCode: 409,
          payload: { metadata: { isStale: true } },
        });
        expect(events).toEqual(['ols_decided:0']);
      });

      /** Returns the error that the Elasticsearch client throws for a reply with a status code. */
      const responseError = (statusCode: number) =>
        new esErrors.ResponseError({
          statusCode,
          body: { error: { type: 'some_exception', reason: 'refused' } },
          headers: { 'x-elastic-product': 'Elasticsearch' },
          warnings: [],
          meta: {} as estypes.RequestBase as never,
        });

      it.each([400, 401, 403, 404, 413, 429])(
        'audits no change when Elasticsearch refuses the write with %s',
        async (statusCode) => {
          client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
          mockAuthorizedChange();
          client.index.mockRejectedValueOnce(responseError(statusCode));

          await expect(
            createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
          ).rejects.toMatchObject({ output: { statusCode } });

          expect(events).toEqual(['ols_decided:0']);
        }
      );

      it.each([
        ['a timeout', new esErrors.TimeoutError('Request timed out')],
        ['a lost connection', new esErrors.ConnectionError('socket hang up')],
        ['a 502 from a proxy', responseError(502)],
        ['a 504 from a proxy', responseError(504)],
        ['a 500', responseError(500)],
        ['an unexpected error', new Error('write failed')],
      ])('audits the change with an unknown outcome after %s', async (_, writeError) => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange();
        client.index.mockRejectedValueOnce(writeError);

        // The write can be stored, so the change is audited, but not as stored.
        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).rejects.toThrow();

        expect(events).toEqual(['ols_decided:0', 'ols_update:unknown']);
      });

      it('returns the stored change when its audit events cannot be written', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange(() => {
          throw new Error('audit failed');
        });
        recordWrites();

        // The change is stored, so the caller must get its new version.
        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).resolves.toMatchObject({ version: encodeHitVersion({ _seq_no: 6, _primary_term: 2 }) });

        expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('audit failed'));
      });

      it('stores nothing when the held audit events cannot be written', async () => {
        client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'visible', { acl: RUN_ONLY_ACL }));
        mockAuthorizedChange();
        olsExtension.authorizeObjects.mockImplementation(async (params) => {
          params.auditScope.defer(() => {
            throw new Error('audit failed');
          });
          return failClosedExtension.authorizeObjects(params);
        });

        await expect(
          createRepository().changeAcl(ACL_TYPE, 'visible', CHANGE, { version: READ_VERSION })
        ).rejects.toThrow('audit failed');

        expectNoWrites();
        expect(events).toEqual([]);
      });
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

    it('still binds a write that keeps a stored ACL', async () => {
      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'with-acl', { acl: PRIVATE_ACL }));
      client.index.mockResponseOnce(writeResponse(ACL_TYPE, 'with-acl') as estypes.IndexResponse);
      await createRepository().update(ACL_TYPE, 'with-acl', { title: 'changed' });
      expect(client.index.mock.calls[0][0]).toMatchObject({ if_seq_no: 5, if_primary_term: 2 });

      // On a type with an access policy, a document without an ACL is bound too, so that the
      // overwrite cannot erase an ACL set in between.
      client.mget.mockResponseOnce({
        docs: [
          createRawDoc(ACL_TYPE, 'without-acl'),
          { found: false, _id: 'alias', _index: INDEX },
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
      client.index.mockResponseOnce(
        writeResponse(ACL_TYPE, 'without-acl') as estypes.IndexResponse
      );
      await createRepository().create(
        ACL_TYPE,
        { title: 'new' },
        { id: 'without-acl', overwrite: true }
      );
      expect(client.index.mock.calls[1][0]).toMatchObject({ if_seq_no: 5, if_primary_term: 2 });

      // An overwrite that found no object creates it, so that it never replaces one created in
      // between.
      client.mget.mockResponseOnce({
        docs: [
          { found: false, _id: `${ACL_TYPE}:missing`, _index: INDEX },
          { found: false, _id: 'alias', _index: INDEX },
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
      client.create.mockResponseOnce(writeResponse(ACL_TYPE, 'missing') as estypes.CreateResponse);
      await createRepository().create(
        ACL_TYPE,
        { title: 'new' },
        { id: 'missing', overwrite: true }
      );
      expect(client.create).toHaveBeenCalledTimes(1);
      expect(client.index).toHaveBeenCalledTimes(2);

      expectNoOlsCalls();
    });

    it('leaves a delete, and an overwrite of a type without a policy, unbound, as before', async () => {
      client.mget.mockResponseOnce({
        docs: [createRawDoc(OTHER_TYPE, 'other'), { found: false, _id: 'alias', _index: INDEX }],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
      client.index.mockResponseOnce(writeResponse(OTHER_TYPE, 'other') as estypes.IndexResponse);
      await createRepository().create(
        OTHER_TYPE,
        { title: 'new' },
        { id: 'other', overwrite: true }
      );
      expect(client.index.mock.calls[0][0]).not.toHaveProperty('if_seq_no');

      client.get.mockResponseOnce(createRawDoc(ACL_TYPE, 'with-acl', { acl: PRIVATE_ACL }));
      client.delete.mockResponseOnce({
        _id: `${ACL_TYPE}:with-acl`,
        _index: INDEX,
        result: 'deleted',
      } as estypes.DeleteResponse);
      await createRepository().delete(ACL_TYPE, 'with-acl');
      expect(client.delete.mock.calls[0][0]).not.toHaveProperty('if_seq_no');

      expectNoOlsCalls();
    });

    it('refuses requested access and access changes, without asking the extension', async () => {
      client.mget.mockResponseOnce({
        docs: [notFoundDoc(ACL_TYPE, 'new'), { found: false, _id: 'alias', _index: INDEX }],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
      await expect(
        createRepository().create(
          ACL_TYPE,
          { title: 'new' },
          { id: 'new', initialAcl: REQUESTED_ACCESS }
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(olsExtension.getInitialAcl).not.toHaveBeenCalled();

      // An access change is refused before any read, so that the answer is the same for an object
      // that exists and for one that does not.
      await expect(
        createRepository().changeAcl(
          ACL_TYPE,
          'with-acl',
          { kind: 'replace', general: { access: 'edit' }, entries: [] },
          { version: encodeHitVersion(SEQ_NO_PROPS) }
        )
      ).rejects.toMatchObject({ output: { statusCode: 400 } });
      expect(client.get).not.toHaveBeenCalled();
      expect(olsExtension.authorizeAclChange).not.toHaveBeenCalled();

      expect(client.create).not.toHaveBeenCalled();
      expect(client.index).not.toHaveBeenCalled();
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
