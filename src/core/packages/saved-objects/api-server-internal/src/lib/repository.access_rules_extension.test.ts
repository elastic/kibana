/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { esql } from '@elastic/esql';
import { fromKueryExpression, type KueryNode } from '@kbn/es-query';
import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import type { AuthenticatedUser } from '@kbn/core-security-common';
import type { ISavedObjectsRepository } from '@kbn/core-saved-objects-api-server';
import {
  isSavedObjectErrorResult,
  type SavedObject,
  type SavedObjectsAccessRuleContext,
  type SavedObjectsAccessRuleWriteOperation,
  type SavedObjectsRawDocSource,
  type SavedObjectsMappingProperties,
} from '@kbn/core-saved-objects-server';
import {
  SavedObjectTypeRegistry,
  type IndexMapping,
} from '@kbn/core-saved-objects-base-server-internal';
import { SavedObjectsRepository } from './repository';
import { kibanaMigratorMock } from '../mocks';
import { AccessRulesExtension } from './access_rules/access_rules_extension';
import { createDocumentMigrator, mockVersionProps } from '../test_helpers/repository.test.common';

const RULED_TYPE = 'ruled';
const PLAIN_TYPE = 'plain';
const SHARED_RULED_TYPE = 'sharedRuled';
const INDEX = '.kibana-test';
const CURRENT_USER_UID = 'u_allowed';

interface RuledAttributes {
  title: string;
  private: boolean;
  assignees: string[];
}

const ruledProperties: SavedObjectsMappingProperties = {
  title: { type: 'text' },
  private: { type: 'boolean' },
  assignees: { type: 'keyword' },
};
const plainProperties: SavedObjectsMappingProperties = { title: { type: 'text' } };

const mappings: IndexMapping = {
  properties: {
    type: { type: 'keyword' },
    namespace: { type: 'keyword' },
    namespaces: { type: 'keyword' },
    references: { type: 'nested', properties: { id: { type: 'keyword' } } },
    updated_at: { type: 'date' },
    [RULED_TYPE]: { properties: ruledProperties },
    [PLAIN_TYPE]: { properties: plainProperties },
    [SHARED_RULED_TYPE]: { properties: ruledProperties },
  },
};

const visibleTo = (uid: string | undefined, { attributes }: SavedObject<RuledAttributes>) =>
  !attributes.private || (uid !== undefined && attributes.assignees.includes(uid));

// The registry deep-freezes types, so rules delegate to mocks that tests can reconfigure.
const getReadFilterMock = jest.fn<
  Promise<KueryNode | undefined>,
  [SavedObjectsAccessRuleContext]
>();
const canReadMock = jest.fn<
  Promise<boolean[]>,
  [SavedObjectsAccessRuleContext, Array<SavedObject<RuledAttributes>>]
>();
const canWriteMock = jest.fn<
  Promise<boolean[]>,
  [
    SavedObjectsAccessRuleContext,
    SavedObjectsAccessRuleWriteOperation,
    Array<SavedObject<RuledAttributes>>,
  ]
>();

const createRegistry = () => {
  const registry = new SavedObjectTypeRegistry();
  registry.registerType({
    name: RULED_TYPE,
    hidden: false,
    namespaceType: 'single',
    mappings: { properties: ruledProperties },
    accessRules: {
      getReadFilter: (context) => getReadFilterMock(context),
      canRead: (context, objects) => canReadMock(context, objects),
      canWrite: (context, operation, objects) => canWriteMock(context, operation, objects),
    },
  });
  registry.registerType({
    name: SHARED_RULED_TYPE,
    hidden: false,
    namespaceType: 'multiple',
    mappings: { properties: ruledProperties },
    accessRules: {
      canWrite: (context, operation, objects) => canWriteMock(context, operation, objects),
    },
  });
  registry.registerType({
    name: PLAIN_TYPE,
    hidden: false,
    namespaceType: 'single',
    mappings: { properties: plainProperties },
  });
  return registry;
};

const source = (type: string, attributes: object): SavedObjectsRawDocSource => ({
  type,
  [type]: attributes,
  references: [],
});

const getDoc = (type: string, id: string, attributes: object) => ({
  found: true,
  _index: INDEX,
  _id: `${type}:${id}`,
  ...mockVersionProps,
  _source: source(type, attributes),
});

const notFoundDoc = (type: string, id: string) => ({
  found: false,
  _index: INDEX,
  _id: `${type}:${id}`,
});

const searchResponse = (
  hits: Array<{ type: string; id: string; attributes: object }>,
  total = hits.length
): estypes.SearchResponse<SavedObjectsRawDocSource> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0, skipped: 0 },
  hits: {
    total,
    hits: hits.map(({ type, id, attributes }) => ({
      _index: INDEX,
      _id: `${type}:${id}`,
      _score: 1,
      ...mockVersionProps,
      _source: source(type, attributes),
    })),
  },
});

const privateCase = { title: 'private', private: true, assignees: ['someone_else'] };
const assignedCase = { title: 'assigned', private: true, assignees: [CURRENT_USER_UID] };
const publicCase = { title: 'public', private: false, assignees: [] };

/** Finds the per-type clause (in the namespaces `should`) for the given type in a search body. */
const findTypeClause = (query: unknown, type: string): estypes.QueryDslBoolQuery | undefined => {
  let found: estypes.QueryDslBoolQuery | undefined;
  const visit = (node: unknown) => {
    if (found || node === null || typeof node !== 'object') return;
    const bool = (node as { bool?: estypes.QueryDslBoolQuery }).bool;
    const must = bool?.must;
    if (
      Array.isArray(must) &&
      must.some((clause) => JSON.stringify(clause) === JSON.stringify({ term: { type } }))
    ) {
      found = bool;
      return;
    }
    Object.values(node).forEach(visit);
  };
  visit(query);
  return found;
};

describe('SavedObjectsRepository access rules', () => {
  let client: ReturnType<typeof elasticsearchClientMock.createElasticsearchClient>;
  let repository: ISavedObjectsRepository;
  let logger: MockedLogger;
  let ruleLogger: MockedLogger;
  let registry: SavedObjectTypeRegistry;

  const createRepository = (extensions = true) => {
    const migrator = kibanaMigratorMock.create();
    const documentMigrator = createDocumentMigrator(registry);
    documentMigrator.prepareMigrations();
    migrator.migrateDocument = jest.fn().mockImplementation(documentMigrator.migrate);
    migrator.getActiveMappings.mockReturnValue(mappings);
    const user = { profile_uid: CURRENT_USER_UID } as AuthenticatedUser;
    return SavedObjectsRepository.createRepository(
      migrator,
      registry,
      INDEX,
      client,
      logger,
      [],
      extensions
        ? {
            accessRulesExtension: new AccessRulesExtension({
              typeRegistry: registry,
              request: httpServerMock.createKibanaRequest(),
              getCurrentUser: () => user,
              logger: ruleLogger,
            }),
          }
        : {}
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    registry = createRegistry();
    client = elasticsearchClientMock.createElasticsearchClient();
    logger = loggerMock.create();
    ruleLogger = loggerMock.create();
    getReadFilterMock.mockImplementation(async ({ user }) =>
      fromKueryExpression(
        `not ${RULED_TYPE}.attributes.private:true or ${RULED_TYPE}.attributes.assignees:"${user?.profile_uid}"`
      )
    );
    canReadMock.mockImplementation(async ({ user }, objects) =>
      objects.map((object) => visibleTo(user?.profile_uid, object))
    );
    canWriteMock.mockImplementation(async ({ user }, _operation, objects) =>
      objects.map((object) => visibleTo(user?.profile_uid, object))
    );
    repository = createRepository();
  });

  describe('#find', () => {
    it('adds the rule filter to the clause of the ruled type only', async () => {
      client.search.mockResponseOnce(searchResponse([]));

      await repository.find({ type: [RULED_TYPE, PLAIN_TYPE] });

      expect(getReadFilterMock).toHaveBeenCalledTimes(1);
      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      const ruledClause = findTypeClause(query, RULED_TYPE);
      const plainClause = findTypeClause(query, PLAIN_TYPE);
      expect(ruledClause?.filter).toHaveLength(1);
      expect(JSON.stringify(ruledClause?.filter)).toContain(`${RULED_TYPE}.assignees`);
      expect(JSON.stringify(ruledClause?.filter)).toContain(CURRENT_USER_UID);
      expect(plainClause?.filter).toBeUndefined();
    });

    it('keeps a caller filter as a separate clause so it can only narrow further', async () => {
      client.search.mockResponseOnce(searchResponse([]));

      await repository.find({
        type: RULED_TYPE,
        filter: `${RULED_TYPE}.attributes.title:foo`,
      });

      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      const outerFilter = (query as { bool: { filter: unknown[] } }).bool.filter;
      expect(JSON.stringify(outerFilter[0])).toContain(`${RULED_TYPE}.title`);
      expect(JSON.stringify(outerFilter[0])).not.toContain(`${RULED_TYPE}.assignees`);
      expect(findTypeClause(query, RULED_TYPE)?.filter).toHaveLength(1);
    });

    it('returns the total reported by Elasticsearch for the filtered query', async () => {
      client.search.mockResponseOnce(
        searchResponse([{ type: RULED_TYPE, id: 'a', attributes: assignedCase }], 1)
      );

      const result = await repository.find({ type: RULED_TYPE });

      expect(result.total).toBe(1);
      expect(result.saved_objects.map(({ id }) => id)).toEqual(['a']);
    });

    it('does not add a clause when the rule returns no filter', async () => {
      getReadFilterMock.mockResolvedValue(undefined);
      client.search.mockResponseOnce(searchResponse([]));

      await repository.find({ type: RULED_TYPE });

      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      expect(findTypeClause(query, RULED_TYPE)?.filter).toBeUndefined();
    });

    it('fails closed: drops the ruled type and logs when the rule throws', async () => {
      getReadFilterMock.mockRejectedValue(new Error('boom'));
      client.search.mockResponseOnce(searchResponse([]));

      await repository.find({ type: [RULED_TYPE, PLAIN_TYPE] });

      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      expect(findTypeClause(query, RULED_TYPE)).toBeUndefined();
      expect(findTypeClause(query, PLAIN_TYPE)).toBeDefined();
      expect(ruleLogger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it('fails closed: returns an empty response without querying when only ruled types were requested', async () => {
      getReadFilterMock.mockRejectedValue(new Error('boom'));

      const result = await repository.find({ type: RULED_TYPE });

      expect(result.total).toBe(0);
      expect(result.saved_objects).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
    });

    it('fails closed when the rule filter references fields outside its type', async () => {
      getReadFilterMock.mockResolvedValue(fromKueryExpression(`${PLAIN_TYPE}.attributes.title:x`));

      const result = await repository.find({ type: RULED_TYPE });

      expect(result.saved_objects).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('invalid filter'));
    });

    it('skips rules when extensions are disabled', async () => {
      client.search.mockResponseOnce(searchResponse([]));
      const repositoryWithoutRules = createRepository(false);

      await repositoryWithoutRules.find({ type: RULED_TYPE });

      expect(getReadFilterMock).not.toHaveBeenCalled();
      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      expect(findTypeClause(query, RULED_TYPE)?.filter).toBeUndefined();
    });
  });

  describe('#search', () => {
    it('adds the rule filter to the clause of the ruled type', async () => {
      client.search.mockResponseOnce(searchResponse([]));

      await repository.search({ type: [RULED_TYPE, PLAIN_TYPE], namespaces: ['default'] });

      const [[{ query }]] = client.search.mock.calls as unknown as Array<[estypes.SearchRequest]>;
      expect(findTypeClause(query, RULED_TYPE)?.filter).toHaveLength(1);
      expect(findTypeClause(query, PLAIN_TYPE)?.filter).toBeUndefined();
    });

    it('fails closed: returns no hits without querying when the rule throws', async () => {
      getReadFilterMock.mockRejectedValue(new Error('boom'));

      const result = await repository.search({ type: RULED_TYPE, namespaces: ['default'] });

      expect(result.hits.hits).toEqual([]);
      expect(client.search).not.toHaveBeenCalled();
    });
  });

  describe('#esql', () => {
    it('adds the rule filter to the ES|QL filter of the ruled type', async () => {
      client.esql.query.mockResolvedValue({ columns: [], values: [] } as never);

      await repository.esql({
        type: [RULED_TYPE, PLAIN_TYPE],
        namespaces: ['default'],
        pipeline: esql`LIMIT 10`,
      });

      const [[{ filter }]] = client.esql.query.mock.calls as unknown as Array<
        [{ filter: estypes.QueryDslQueryContainer }]
      >;
      expect(findTypeClause(filter, RULED_TYPE)?.filter).toHaveLength(1);
      expect(findTypeClause(filter, PLAIN_TYPE)?.filter).toBeUndefined();
    });
  });

  describe('#get', () => {
    it('returns the object when the rule allows it', async () => {
      client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', assignedCase));

      const result = await repository.get(RULED_TYPE, 'a');

      expect(result.attributes).toEqual(assignedCase);
      expect(canReadMock).toHaveBeenCalledTimes(1);
    });

    it('reports a denied object as not found', async () => {
      client.get.mockResponseOnce(getDoc(RULED_TYPE, 'p', privateCase));

      await expect(repository.get(RULED_TYPE, 'p')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('fails closed: reports not found when the rule throws', async () => {
      canReadMock.mockRejectedValue(new Error('boom'));
      client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', publicCase));

      await expect(repository.get(RULED_TYPE, 'a')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
      expect(ruleLogger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it('fails closed when the rule returns the wrong number of results', async () => {
      canReadMock.mockResolvedValue([]);
      client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', publicCase));

      await expect(repository.get(RULED_TYPE, 'a')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('does not check types without rules', async () => {
      client.get.mockResponseOnce(getDoc(PLAIN_TYPE, 'x', { title: 'x' }));

      await repository.get(PLAIN_TYPE, 'x');

      expect(canReadMock).not.toHaveBeenCalled();
    });
  });

  describe('#bulkGet', () => {
    it('checks all ruled objects in one batch and reports denied ones as not found', async () => {
      client.mget.mockResponseOnce({
        docs: [
          getDoc(RULED_TYPE, 'p', privateCase),
          getDoc(PLAIN_TYPE, 'x', { title: 'x' }),
          getDoc(RULED_TYPE, 'a', assignedCase),
          notFoundDoc(RULED_TYPE, 'missing'),
        ],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { saved_objects: results } = await repository.bulkGet([
        { type: RULED_TYPE, id: 'p' },
        { type: PLAIN_TYPE, id: 'x' },
        { type: RULED_TYPE, id: 'a' },
        { type: RULED_TYPE, id: 'missing' },
      ]);

      expect(canReadMock).toHaveBeenCalledTimes(1);
      expect(canReadMock.mock.calls[0][1].map(({ id }) => id)).toEqual(['p', 'a']);
      expect(results.map((result) => isSavedObjectErrorResult(result))).toEqual([
        true,
        false,
        false,
        true,
      ]);
      expect(results[0]).toMatchObject({ error: { statusCode: 404 } });
    });

    it('loads full objects for the rule and trims to the requested fields afterwards', async () => {
      client.mget.mockResponseOnce({
        docs: [getDoc(RULED_TYPE, 'a', assignedCase)],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);

      const { saved_objects: results } = await repository.bulkGet([
        { type: RULED_TYPE, id: 'a', fields: ['title'] },
      ]);

      const [[{ docs }]] = client.mget.mock.calls as unknown as Array<
        [{ docs: Array<{ _source: unknown }> }]
      >;
      expect(docs[0]._source).toEqual({ includes: undefined });
      expect(canReadMock.mock.calls[0][1][0].attributes).toEqual(assignedCase);
      expect(results[0]).toEqual(expect.objectContaining({ attributes: { title: 'assigned' } }));
    });
  });

  describe('#resolve and #bulkResolve', () => {
    const mockResolveCalls = (attributes: RuledAttributes) => {
      // no legacy URL alias, then the object itself
      client.bulk.mockResponseOnce({
        took: 1,
        errors: false,
        items: [{ update: { _index: INDEX, status: 404, get: { found: false } } }],
      } as unknown as estypes.BulkResponse);
      client.mget.mockResponseOnce({
        docs: [getDoc(RULED_TYPE, 'a', attributes)],
      } as estypes.MgetResponse<SavedObjectsRawDocSource>);
    };

    it('resolve reports a denied object as not found', async () => {
      mockResolveCalls(privateCase);

      await expect(repository.resolve(RULED_TYPE, 'a')).rejects.toMatchObject({
        output: { statusCode: 404 },
      });
    });

    it('resolve returns an allowed object', async () => {
      mockResolveCalls(assignedCase);

      const result = await repository.resolve(RULED_TYPE, 'a');

      expect(result.saved_object).toEqual(expect.objectContaining({ attributes: assignedCase }));
    });

    it('bulkResolve reports a denied object as a not found error', async () => {
      mockResolveCalls(privateCase);

      const { resolved_objects: results } = await repository.bulkResolve([
        { type: RULED_TYPE, id: 'a' },
      ]);

      // same shape as an object that does not exist
      expect(results[0]).toMatchObject({
        saved_object: { type: RULED_TYPE, id: 'a', error: { statusCode: 404 } },
      });
    });
  });
  describe('writes', () => {
    const indexResponse = (type: string, id: string, result = 'updated') =>
      ({
        _index: INDEX,
        _id: `${type}:${id}`,
        _seq_no: 2,
        _primary_term: 1,
        result,
      }) as estypes.IndexResponse;
    const mgetResponse = (docs: object[]) =>
      ({ docs }) as estypes.MgetResponse<SavedObjectsRawDocSource>;
    const bulkResponse = (items: object[]) =>
      ({ took: 1, errors: false, items }) as unknown as estypes.BulkResponse;
    const pinned = {
      if_seq_no: mockVersionProps._seq_no,
      if_primary_term: mockVersionProps._primary_term,
    };

    describe('#update', () => {
      it('checks the stored object, not the incoming attributes, and pins the write', async () => {
        client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', assignedCase));
        client.index.mockResponseOnce(indexResponse(RULED_TYPE, 'a'));

        await repository.update(RULED_TYPE, 'a', { private: false });

        expect(canWriteMock).toHaveBeenCalledTimes(1);
        const [[, operation, [stored]]] = canWriteMock.mock.calls;
        expect(operation).toBe('update');
        expect(stored.attributes).toEqual(assignedCase);
        expect(client.index).toHaveBeenCalledWith(
          expect.objectContaining(pinned),
          expect.anything()
        );
      });

      it('reports a denied object as not found and does not write', async () => {
        client.get.mockResponseOnce(getDoc(RULED_TYPE, 'p', privateCase));

        await expect(
          repository.update(RULED_TYPE, 'p', { assignees: [CURRENT_USER_UID] })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });
        expect(client.index).not.toHaveBeenCalled();
      });

      it('fails closed when the rule throws', async () => {
        canWriteMock.mockRejectedValue(new Error('boom'));
        client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', publicCase));

        await expect(repository.update(RULED_TYPE, 'a', { title: 'x' })).rejects.toMatchObject({
          output: { statusCode: 404 },
        });
        expect(client.index).not.toHaveBeenCalled();
        expect(ruleLogger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
      });

      it('does not check an upsert of an object that does not exist', async () => {
        client.get.mockResponseOnce(notFoundDoc(RULED_TYPE, 'new') as never, { statusCode: 404 });
        client.create.mockResponseOnce(indexResponse(RULED_TYPE, 'new', 'created'));

        await repository.update(RULED_TYPE, 'new', { title: 'x' }, { upsert: publicCase });

        expect(canWriteMock).not.toHaveBeenCalled();
        expect(client.create).toHaveBeenCalledTimes(1);
      });
    });

    describe('#bulkUpdate', () => {
      it('checks stored objects in one batch, rejects denied ones and pins allowed ones', async () => {
        client.mget.mockResponseOnce(
          mgetResponse([
            getDoc(RULED_TYPE, 'p', privateCase),
            getDoc(RULED_TYPE, 'a', assignedCase),
          ])
        );
        client.bulk.mockResponseOnce(
          bulkResponse([{ update: { _id: `${RULED_TYPE}:a`, status: 200, ...mockVersionProps } }])
        );

        const { saved_objects: results } = await repository.bulkUpdate([
          { type: RULED_TYPE, id: 'p', attributes: { title: 'x' } },
          { type: RULED_TYPE, id: 'a', attributes: { title: 'y' } },
        ]);

        expect(canWriteMock).toHaveBeenCalledTimes(1);
        expect(canWriteMock.mock.calls[0][2].map(({ id }) => id)).toEqual(['p', 'a']);
        expect(results[0]).toMatchObject({ id: 'p', error: { statusCode: 404 } });
        expect(isSavedObjectErrorResult(results[1])).toBe(false);
        const [[{ operations }]] = client.bulk.mock.calls as unknown as Array<
          [{ operations: Array<Record<string, object>> }]
        >;
        expect(operations).toHaveLength(2);
        expect(operations[0].index).toMatchObject({ _id: `${RULED_TYPE}:a`, ...pinned });
      });
    });

    describe('#delete', () => {
      it('loads the full stored object, checks it and pins the delete', async () => {
        client.get.mockResponseOnce(getDoc(RULED_TYPE, 'a', assignedCase));
        client.delete.mockResponseOnce({ result: 'deleted' } as estypes.DeleteResponse);

        await repository.delete(RULED_TYPE, 'a');

        expect(canWriteMock.mock.calls[0][1]).toBe('delete');
        expect(client.delete).toHaveBeenCalledWith(
          expect.objectContaining({ id: `${RULED_TYPE}:a`, ...pinned }),
          expect.anything()
        );
      });

      it('reports a denied object as not found and does not delete', async () => {
        client.get.mockResponseOnce(getDoc(RULED_TYPE, 'p', privateCase));

        await expect(repository.delete(RULED_TYPE, 'p')).rejects.toMatchObject({
          output: { statusCode: 404 },
        });
        expect(client.delete).not.toHaveBeenCalled();
      });

      it('does not read the stored object for types without write rules', async () => {
        client.delete.mockResponseOnce({ result: 'deleted' } as estypes.DeleteResponse);

        await repository.delete(PLAIN_TYPE, 'x');

        expect(client.get).not.toHaveBeenCalled();
      });
    });

    describe('#bulkDelete', () => {
      it('deletes only allowed objects and maps results back correctly', async () => {
        client.mget.mockResponseOnce(
          mgetResponse([
            getDoc(RULED_TYPE, 'p', privateCase),
            getDoc(RULED_TYPE, 'a', assignedCase),
          ])
        );
        client.bulk.mockResponseOnce(
          bulkResponse([
            { delete: { _id: `${PLAIN_TYPE}:x`, status: 200, result: 'deleted' } },
            { delete: { _id: `${RULED_TYPE}:a`, status: 200, result: 'deleted' } },
          ])
        );

        const { statuses } = await repository.bulkDelete([
          { type: RULED_TYPE, id: 'p' },
          { type: PLAIN_TYPE, id: 'x' },
          { type: RULED_TYPE, id: 'a' },
        ]);

        expect(canWriteMock).toHaveBeenCalledTimes(1);
        expect(statuses).toEqual([
          expect.objectContaining({
            id: 'p',
            success: false,
            error: expect.objectContaining({ statusCode: 404 }),
          }),
          { id: 'x', type: PLAIN_TYPE, success: true },
          { id: 'a', type: RULED_TYPE, success: true },
        ]);
        const [[{ operations }]] = client.bulk.mock.calls as unknown as Array<
          [{ operations: Array<{ delete: Record<string, unknown> }> }]
        >;
        expect(operations.map(({ delete: op }) => op._id)).toEqual([
          `${PLAIN_TYPE}:x`,
          `${RULED_TYPE}:a`,
        ]);
        expect(operations[0].delete.if_seq_no).toBeUndefined();
        expect(operations[1].delete).toMatchObject(pinned);
      });
    });

    describe('#create', () => {
      it('checks the stored object when overwriting and reports denied as not found', async () => {
        client.mget.mockResponseOnce(mgetResponse([getDoc(RULED_TYPE, 'p', privateCase)]));

        await expect(
          repository.create(RULED_TYPE, publicCase, { id: 'p', overwrite: true })
        ).rejects.toMatchObject({ output: { statusCode: 404 } });
        expect(canWriteMock.mock.calls[0][1]).toBe('overwrite');
        expect(canWriteMock.mock.calls[0][2][0].attributes).toEqual(privateCase);
        expect(client.index).not.toHaveBeenCalled();
      });

      it('pins an allowed overwrite to the checked version', async () => {
        client.mget.mockResponseOnce(mgetResponse([getDoc(RULED_TYPE, 'a', assignedCase)]));
        client.index.mockResponseOnce(indexResponse(RULED_TYPE, 'a'));

        await repository.create(RULED_TYPE, publicCase, { id: 'a', overwrite: true });

        expect(client.index).toHaveBeenCalledWith(
          expect.objectContaining(pinned),
          expect.anything()
        );
      });

      it('uses create-only when overwriting an object that does not exist yet', async () => {
        client.mget.mockResponseOnce(mgetResponse([notFoundDoc(RULED_TYPE, 'new')]));
        client.create.mockResponseOnce(indexResponse(RULED_TYPE, 'new', 'created'));

        await repository.create(RULED_TYPE, publicCase, { id: 'new', overwrite: true });

        expect(canWriteMock).not.toHaveBeenCalled();
        expect(client.index).not.toHaveBeenCalled();
        expect(client.create).toHaveBeenCalledTimes(1);
      });

      it('does not check or read anything for a plain create', async () => {
        client.create.mockResponseOnce(indexResponse(RULED_TYPE, 'new', 'created'));

        await repository.create(RULED_TYPE, publicCase, { id: 'new' });

        expect(client.mget).not.toHaveBeenCalled();
        expect(canWriteMock).not.toHaveBeenCalled();
      });
    });

    describe('#bulkCreate', () => {
      it('rejects denied overwrites, pins allowed ones, and creates missing ones create-only', async () => {
        client.mget.mockResponseOnce(
          mgetResponse([
            getDoc(RULED_TYPE, 'p', privateCase),
            getDoc(RULED_TYPE, 'a', assignedCase),
            notFoundDoc(RULED_TYPE, 'new'),
          ])
        );
        client.bulk.mockResponseOnce(
          bulkResponse([
            { index: { _id: `${RULED_TYPE}:a`, status: 200, ...mockVersionProps } },
            { create: { _id: `${RULED_TYPE}:new`, status: 201, ...mockVersionProps } },
          ])
        );

        const { saved_objects: results } = await repository.bulkCreate(
          [
            { type: RULED_TYPE, id: 'p', attributes: publicCase },
            { type: RULED_TYPE, id: 'a', attributes: publicCase },
            { type: RULED_TYPE, id: 'new', attributes: publicCase },
          ],
          { overwrite: true }
        );

        expect(canWriteMock).toHaveBeenCalledTimes(1);
        expect(canWriteMock.mock.calls[0][2].map(({ id }) => id)).toEqual(['p', 'a']);
        expect(results[0]).toMatchObject({ id: 'p', error: { statusCode: 404 } });
        expect(results.slice(1).map((result) => isSavedObjectErrorResult(result))).toEqual([
          false,
          false,
        ]);
        const [[{ operations }]] = client.bulk.mock.calls as unknown as Array<
          [{ operations: Array<Record<string, Record<string, unknown>>> }]
        >;
        expect(operations[0].index).toMatchObject({ _id: `${RULED_TYPE}:a`, ...pinned });
        expect(operations[2].create).toMatchObject({ _id: `${RULED_TYPE}:new` });
      });
    });

    describe('#updateObjectsSpaces', () => {
      it('checks stored objects and reports denied ones as not found', async () => {
        const sharedDoc = (id: string, attributes: RuledAttributes) => ({
          ...getDoc(SHARED_RULED_TYPE, id, attributes),
          _id: `${SHARED_RULED_TYPE}:${id}`,
          _source: { ...source(SHARED_RULED_TYPE, attributes), namespaces: ['default'] },
        });
        client.mget.mockResponseOnce(
          mgetResponse([sharedDoc('p', privateCase), sharedDoc('a', assignedCase)])
        );
        client.bulk.mockResponseOnce(bulkResponse([{ update: { status: 200 } }]));

        const { objects } = await repository.updateObjectsSpaces(
          [
            { type: SHARED_RULED_TYPE, id: 'p' },
            { type: SHARED_RULED_TYPE, id: 'a' },
          ],
          ['other-space'],
          []
        );

        expect(canWriteMock.mock.calls[0][1]).toBe('update_spaces');
        expect(objects[0]).toMatchObject({ id: 'p', error: { statusCode: 404 } });
        expect(objects[1]).toMatchObject({ id: 'a', spaces: ['default', 'other-space'] });
        const [[{ docs }]] = client.mget.mock.calls as unknown as Array<
          [{ docs: Array<{ _source: unknown }> }]
        >;
        expect(docs[0]._source).toBe(true);
      });
    });
  });
});
