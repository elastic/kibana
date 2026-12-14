/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type {
  StepHandlerContext,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { getEntitiesAlias, ENTITY_LATEST } from '../../../common';
import { hashEuid } from '../../../common/domain/euid';
import { updateRelationshipsInputSchema } from '../../../common/workflow/steps/update_relationships';
import type { EntityStoreStartContract } from '../../types';
import { buildCheckPrivilegesResponse } from './check_privileges.mock';
import { getUpdateRelationshipsStepDefinition } from './update_relationships';

const fakeRequest = { fake: true };
const scopedEsClient = { search: jest.fn() };
const internalEsClient = { internal: true };
const STARTED_AT = '2026-01-02T03:04:05.000Z';

interface TestRecord {
  entity_id: string;
  relationships: Record<string, string[]>;
}

/** The ES|QL result a query returns for these records: the entity id, then a column per type. */
const toEsqlResult = (records: TestRecord[]) => {
  const kinds = Array.from(
    new Set(records.flatMap(({ relationships }) => Object.keys(relationships)))
  );
  return {
    columns: [{ name: 'actorUserId' }, ...kinds.map((name) => ({ name }))],
    values: records.map(({ entity_id: entityId, relationships }) => [
      entityId,
      ...kinds.map((kind) => relationships[kind] ?? null),
    ]),
  };
};

const createMockContext = (
  records: TestRecord[],
  abortSignal: AbortSignal = new AbortController().signal,
  options: { validate_target_ids?: boolean } = {}
) => createMockContextFromResult(toEsqlResult(records), abortSignal, options);

const createMockContextFromResult = (
  { columns, values }: { columns: Array<{ name: string }>; values: unknown[][] },
  abortSignal: AbortSignal = new AbortController().signal,
  options: { validate_target_ids?: boolean } = {}
) =>
  ({
    input: { entity_source: 'jamf_pro', lookback_window: 'now-30d', columns, values, ...options },
    config: {},
    rawInput: {},
    contextManager: {
      getContext: jest.fn().mockReturnValue({
        workflow: { spaceId: 'default' },
        execution: { id: 'execution-1', startedAt: new Date(STARTED_AT) },
      }),
      getScopedEsClient: jest.fn().mockReturnValue(scopedEsClient),
      renderInputTemplate: jest.fn(),
      getFakeRequest: jest.fn().mockReturnValue(fakeRequest),
    },
    logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    abortSignal,
    stepId: 'update',
    stepType: 'entityStore.updateRelationships',
  }) as unknown as StepHandlerContext<unknown, unknown>;

describe('updateRelationshipsStepDefinition', () => {
  const bulkUpdateEntity = jest.fn();
  const createCRUDClient = jest.fn();
  const bulkAppendMetadata = jest.fn();
  const createEntityMetadataClient = jest.fn();
  const getClient = jest.fn();
  const checkPrivileges = jest.fn();
  const checkPrivilegesDynamicallyWithRequest = jest.fn();

  const stepDefinition = getUpdateRelationshipsStepDefinition({
    getCreateCRUDClient: async () =>
      createCRUDClient as unknown as EntityStoreStartContract['createCRUDClient'],
    getCreateEntityMetadataClient: async () =>
      createEntityMetadataClient as unknown as EntityStoreStartContract['createEntityMetadataClient'],
    getInternalEsClient: async () => internalEsClient as unknown as ElasticsearchClient,
    getWorkflowsExtensionsStart: async () =>
      ({ getClient }) as unknown as WorkflowsExtensionsServerPluginStart,
    getSecurityStart: async () =>
      ({
        authz: {
          checkPrivilegesDynamicallyWithRequest,
          actions: { api: { get: (privilege: string) => `api:${privilege}` } },
        },
      }) as unknown as SecurityPluginStart,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    createCRUDClient.mockReturnValue({ bulkUpdateEntity });
    createEntityMetadataClient.mockReturnValue({ bulkAppendMetadata });
    bulkUpdateEntity.mockResolvedValue([]);
    bulkAppendMetadata.mockImplementation(async (docs: unknown[]) => ({
      successful: docs.length,
      failed: 0,
      dropsByType: [],
    }));
    checkPrivilegesDynamicallyWithRequest.mockReturnValue(checkPrivileges);
    checkPrivileges.mockResolvedValue(buildCheckPrivilegesResponse(true));
  });

  it('writes the relationships of every entity and one metadata document per target', async () => {
    const result = await stepDefinition.handler(
      createMockContext([
        {
          entity_id: 'user:alice@okta',
          relationships: { communicates_with: ['host:a', 'host:b'] },
        },
        { entity_id: 'user:bob@okta', relationships: { communicates_with: ['host:c'] } },
      ])
    );

    expect(createCRUDClient).toHaveBeenCalledWith(scopedEsClient, 'default', expect.any(Function));
    expect(bulkUpdateEntity).toHaveBeenCalledWith({
      force: true,
      objects: [
        {
          type: 'user',
          doc: {
            entity: {
              id: 'user:alice@okta',
              relationships: { communicates_with: { ids: ['host:a', 'host:b'] } },
            },
          },
        },
        {
          type: 'user',
          doc: {
            entity: {
              id: 'user:bob@okta',
              relationships: { communicates_with: { ids: ['host:c'] } },
            },
          },
        },
      ],
    });

    expect(createEntityMetadataClient).toHaveBeenCalledWith(internalEsClient, 'default');
    expect(bulkAppendMetadata).toHaveBeenCalledTimes(1);
    const [metadataDocs] = bulkAppendMetadata.mock.calls[0];
    expect(metadataDocs).toHaveLength(3);
    expect(metadataDocs[0]).toEqual({
      '@timestamp': STARTED_AT,
      'event.kind': 'event',
      'event.action': 'relationship_observed',
      'entity.id': 'user:alice@okta',
      'entity.source': 'jamf_pro',
      Maintainer: { kind: 'communicates_with', scan_id: 'execution-1', lookback_window: 'now-30d' },
      'entity.relationships.communicates_with.target': 'host:a',
      'related.user': ['alice'],
      'related.hosts': ['a'],
    });

    expect(result.output).toEqual({
      updated: 2,
      not_found: 0,
      errors: 0,
      target_ids_not_in_store: 0,
      relationship_type_applied: { communicates_with: 2 },
      metadata_docs_attempted: 3,
      metadata_docs_applied: 3,
      metadata_docs_failed: 0,
    });
  });

  it('merges the rows of one entity and drops empty relationships', async () => {
    await stepDefinition.handler(
      createMockContext([
        { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
        {
          entity_id: 'user:alice@okta',
          relationships: { communicates_with: ['host:a', 'host:b'], accesses_frequently: [] },
        },
      ])
    );

    expect(bulkUpdateEntity.mock.calls[0][0].objects).toEqual([
      {
        type: 'user',
        doc: {
          entity: {
            id: 'user:alice@okta',
            relationships: { communicates_with: { ids: ['host:a', 'host:b'] } },
          },
        },
      },
    ]);
  });

  it('counts entities that are not in the store and writes no metadata for them', async () => {
    bulkUpdateEntity.mockResolvedValue([
      { _id: hashEuid('user:bob@okta'), status: 404, type: 'document_missing_exception' },
      { _id: hashEuid('user:carol@okta'), status: 400, type: 'mapper_parsing_exception' },
    ]);
    const context = createMockContext([
      { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
      { entity_id: 'user:bob@okta', relationships: { communicates_with: ['host:b'] } },
      { entity_id: 'user:carol@okta', relationships: { communicates_with: ['host:c'] } },
    ]);

    const result = await stepDefinition.handler(context);

    const [metadataDocs] = bulkAppendMetadata.mock.calls[0];
    expect(metadataDocs.map((doc: Record<string, unknown>) => doc['entity.id'])).toEqual([
      'user:alice@okta',
    ]);
    expect(context.logger.error).toHaveBeenCalledTimes(1);
    expect(result.output).toEqual({
      updated: 1,
      not_found: 1,
      errors: 1,
      target_ids_not_in_store: 0,
      relationship_type_applied: { communicates_with: 1 },
      metadata_docs_attempted: 1,
      metadata_docs_applied: 1,
      metadata_docs_failed: 0,
    });
  });

  it('reports metadata documents that could not be appended', async () => {
    bulkAppendMetadata.mockResolvedValue({
      successful: 1,
      failed: 1,
      dropsByType: [{ type: 'mapper_parsing_exception', count: 1, sampleReason: 'bad field' }],
    });
    const context = createMockContext([
      { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a', 'host:b'] } },
    ]);

    const result = await stepDefinition.handler(context);

    expect(context.logger.error).toHaveBeenCalledTimes(1);
    expect(result.output).toMatchObject({
      metadata_docs_attempted: 2,
      metadata_docs_applied: 1,
      metadata_docs_failed: 1,
    });
  });

  it('writes nothing when no row has a relationship', async () => {
    const result = await stepDefinition.handler(
      createMockContext([
        { entity_id: 'user:alice@okta', relationships: { communicates_with: [] } },
      ])
    );

    expect(bulkUpdateEntity).not.toHaveBeenCalled();
    expect(bulkAppendMetadata).not.toHaveBeenCalled();
    expect(result.output).toEqual({
      updated: 0,
      not_found: 0,
      errors: 0,
      target_ids_not_in_store: 0,
      relationship_type_applied: {},
      metadata_docs_attempted: 0,
      metadata_docs_applied: 0,
      metadata_docs_failed: 0,
    });
  });

  describe('with validate_target_ids', () => {
    const mockEntitiesInStore = (...entityIds: string[]) =>
      scopedEsClient.search.mockImplementation(
        async ({ query }: { query: { terms: { 'entity.id': string[] } } }) => ({
          hits: {
            hits: query.terms['entity.id']
              .filter((entityId) => entityIds.includes(entityId))
              .map((entityId) => ({ fields: { 'entity.id': [entityId] } })),
          },
        })
      );

    const validate = (records: TestRecord[]) =>
      stepDefinition.handler(
        createMockContext(records, new AbortController().signal, { validate_target_ids: true })
      );

    it('leaves out the related entities that are not in the store', async () => {
      mockEntitiesInStore('user:bob@workday', 'user:dan@workday');

      const result = await validate([
        {
          entity_id: 'user:alice@workday',
          relationships: { supervises: ['user:bob@workday', 'user:carol@workday'] },
        },
        {
          entity_id: 'user:erin@workday',
          relationships: { supervises: ['user:carol@workday', 'user:dan@workday'] },
        },
      ]);

      expect(scopedEsClient.search).toHaveBeenCalledTimes(1);
      expect(scopedEsClient.search).toHaveBeenCalledWith(
        {
          index: getEntitiesAlias(ENTITY_LATEST, 'default'),
          size: 3,
          _source: false,
          query: {
            terms: { 'entity.id': ['user:bob@workday', 'user:carol@workday', 'user:dan@workday'] },
          },
          fields: ['entity.id'],
        },
        { signal: expect.any(AbortSignal) }
      );
      expect(bulkUpdateEntity.mock.calls[0][0].objects).toEqual([
        {
          type: 'user',
          doc: {
            entity: {
              id: 'user:alice@workday',
              relationships: { supervises: { ids: ['user:bob@workday'] } },
            },
          },
        },
        {
          type: 'user',
          doc: {
            entity: {
              id: 'user:erin@workday',
              relationships: { supervises: { ids: ['user:dan@workday'] } },
            },
          },
        },
      ]);
      const [metadataDocs] = bulkAppendMetadata.mock.calls[0];
      expect(
        metadataDocs.map(
          (doc: Record<string, unknown>) => doc['entity.relationships.supervises.target']
        )
      ).toEqual(['user:bob@workday', 'user:dan@workday']);
      // One per entity the related entity was left out of.
      expect(result.output).toMatchObject({ updated: 2, target_ids_not_in_store: 2 });
    });

    it('does not write an entity whose related entities are all missing', async () => {
      mockEntitiesInStore('user:bob@workday');

      const result = await validate([
        { entity_id: 'user:alice@workday', relationships: { supervises: ['user:bob@workday'] } },
        { entity_id: 'user:erin@workday', relationships: { supervises: ['user:carol@workday'] } },
      ]);

      expect(
        bulkUpdateEntity.mock.calls[0][0].objects.map(
          ({ doc }: { doc: { entity: { id: string } } }) => doc.entity.id
        )
      ).toEqual(['user:alice@workday']);
      expect(result.output).toMatchObject({ updated: 1, target_ids_not_in_store: 1 });
    });

    it('reports what it left out when nothing is left to write', async () => {
      mockEntitiesInStore();

      const result = await validate([
        { entity_id: 'user:alice@workday', relationships: { supervises: ['user:bob@workday'] } },
      ]);

      expect(bulkUpdateEntity).not.toHaveBeenCalled();
      expect(bulkAppendMetadata).not.toHaveBeenCalled();
      expect(result.output).toMatchObject({ updated: 0, target_ids_not_in_store: 1 });
    });

    it('looks the related entities up in searches of at most 5,000', async () => {
      const targets = Array.from({ length: 5_001 }, (_, position) => `user:w${position}@workday`);
      mockEntitiesInStore(...targets);

      const result = await validate([
        { entity_id: 'user:alice@workday', relationships: { supervises: targets } },
      ]);

      expect(
        scopedEsClient.search.mock.calls.map(([{ size }]: [{ size: number }]) => size)
      ).toEqual([5_000, 1]);
      expect(result.output).toMatchObject({ updated: 1, target_ids_not_in_store: 0 });
    });

    it('fails with the entity-write stage, without writing, when the lookup throws', async () => {
      scopedEsClient.search.mockRejectedValue(new Error('search exploded'));

      await expect(
        validate([
          { entity_id: 'user:alice@workday', relationships: { supervises: ['user:bob@workday'] } },
        ])
      ).rejects.toMatchObject({
        type: 'ApiError',
        message: 'search exploded',
        details: { stage: 'entity-write' },
      });
      expect(bulkUpdateEntity).not.toHaveBeenCalled();
    });
  });

  it('does not look the related entities up unless asked to', async () => {
    await stepDefinition.handler(
      createMockContext([
        { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
      ])
    );

    expect(scopedEsClient.search).not.toHaveBeenCalled();
  });

  it('fails without writing when the user cannot update the Entity Store', async () => {
    checkPrivileges.mockResolvedValue(buildCheckPrivilegesResponse(false));

    await expect(
      stepDefinition.handler(
        createMockContext([
          { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
        ])
      )
    ).rejects.toMatchObject({ type: 'PermissionError', retryable: false });
    expect(bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('fails without writing when an entity id has no known entity type', async () => {
    await expect(
      stepDefinition.handler(
        createMockContext([
          { entity_id: 'device:laptop', relationships: { communicates_with: ['host:a'] } },
        ])
      )
    ).rejects.toMatchObject({ type: 'ValidationError', retryable: false });
    expect(bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('fails with the entity-write stage when the entity update throws', async () => {
    bulkUpdateEntity.mockRejectedValue(new Error('bulk exploded'));

    await expect(
      stepDefinition.handler(
        createMockContext([
          { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
        ])
      )
    ).rejects.toMatchObject({
      type: 'ApiError',
      message: 'bulk exploded',
      details: { stage: 'entity-write' },
    });
    expect(bulkAppendMetadata).not.toHaveBeenCalled();
  });

  it('fails with the metadata-write stage when the metadata append throws', async () => {
    bulkAppendMetadata.mockRejectedValue(new Error('data stream exploded'));

    await expect(
      stepDefinition.handler(
        createMockContext([
          { entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } },
        ])
      )
    ).rejects.toMatchObject({
      type: 'ApiError',
      message: 'data stream exploded',
      details: { stage: 'metadata-write' },
    });
  });

  it('stops when the run is aborted', async () => {
    const abortController = new AbortController();
    abortController.abort();

    await expect(
      stepDefinition.handler(
        createMockContext(
          [{ entity_id: 'user:alice@okta', relationships: { communicates_with: ['host:a'] } }],
          abortController.signal
        )
      )
    ).rejects.toMatchObject({ type: 'AbortError' });
    expect(bulkUpdateEntity).not.toHaveBeenCalled();
  });

  it('reads a null cell as no targets and a single string as one target', async () => {
    await expect(
      stepDefinition.handler(
        createMockContextFromResult({
          columns: [
            { name: 'actorUserId' },
            { name: 'accesses_frequently' },
            { name: 'accesses_infrequently' },
          ],
          values: [
            ['user:alice@okta', 'host:a', null],
            ['user:bob@okta', null, null],
          ],
        })
      )
    ).resolves.toMatchObject({ output: { updated: 1 } });
    expect(bulkUpdateEntity).toHaveBeenCalledWith({
      objects: [
        {
          type: 'user',
          doc: {
            entity: {
              id: 'user:alice@okta',
              relationships: { accesses_frequently: { ids: ['host:a'] } },
            },
          },
        },
      ],
      force: true,
    });
  });

  describe('input schema', () => {
    const validInput = {
      entity_source: 'jamf_pro',
      lookback_window: 'now-30d',
      columns: [
        { name: 'actorUserId', type: 'keyword' },
        { name: 'communicates_with', type: 'keyword' },
      ],
      values: [
        ['user:alice@okta', ['host:a', 'host:b']],
        ['user:bob@okta', 'host:c'],
        ['user:carol@okta', null],
      ],
    };

    it('accepts an ES|QL result with a column per relationship type', () => {
      expect(updateRelationshipsInputSchema.safeParse(validInput).success).toBe(true);
    });

    it('rejects a column that is not a relationship type', () => {
      const result = updateRelationshipsInputSchema.safeParse({
        ...validInput,
        columns: [{ name: 'actorUserId' }, { name: 'befriends' }],
      });
      expect(result.success).toBe(false);
    });

    it('rejects a relationship type with two columns', () => {
      const result = updateRelationshipsInputSchema.safeParse({
        ...validInput,
        columns: [
          { name: 'actorUserId' },
          { name: 'communicates_with' },
          { name: 'communicates_with' },
        ],
        values: [['user:alice@okta', 'host:a', 'host:b']],
      });
      expect(result.success).toBe(false);
    });

    it('rejects a row whose length differs from the columns', () => {
      const result = updateRelationshipsInputSchema.safeParse({
        ...validInput,
        values: [['user:alice@okta', 'host:a', 'host:b']],
      });
      expect(result.success).toBe(false);
    });

    it('rejects a row without an entity id', () => {
      const result = updateRelationshipsInputSchema.safeParse({
        ...validInput,
        values: [[null, 'host:a']],
      });
      expect(result.success).toBe(false);
    });
  });
});
