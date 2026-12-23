/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';
import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { CRUDClient } from './crud_client';
import { EntityStoreNotInstalledError } from '../errors';
import { hashEuid, getEuidFromObject } from '../../../common/domain/euid';
import { getBuiltInEntityDefinition } from '../../../common/domain/definitions/registry';
import {
  ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
  ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
} from '../../../common/workflow/triggers';
import type { Entity } from '../../../common';

// Drains all pending microtasks so fire-and-forget Promise chains complete.
const flushPromises = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('CRUDClient', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createElasticsearchClient>;
  let logger: MockedLogger;
  let client: CRUDClient;

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggerMock.create();
    client = new CRUDClient({ esClient, logger, namespace: 'default' });
  });

  describe('assertInstalled', () => {
    const entity = { entity: { id: 'test-id' } };

    it('createEntity throws EntityStoreNotInstalledError when index does not exist', async () => {
      esClient.indices.exists.mockResolvedValue(false);

      await expect(client.createEntity('generic', entity)).rejects.toThrow(
        EntityStoreNotInstalledError
      );
    });

    it('updateEntity throws EntityStoreNotInstalledError when index does not exist', async () => {
      esClient.indices.exists.mockResolvedValue(false);

      await expect(client.updateEntity('generic', entity, false)).rejects.toThrow(
        EntityStoreNotInstalledError
      );
    });

    it('bulkUpdateEntity throws EntityStoreNotInstalledError when index does not exist', async () => {
      esClient.indices.exists.mockResolvedValue(false);

      await expect(
        client.bulkUpdateEntity({ objects: [{ type: 'generic', doc: entity }] })
      ).rejects.toThrow(EntityStoreNotInstalledError);
    });

    it('createEntitiesFromSource throws EntityStoreNotInstalledError when index does not exist', async () => {
      esClient.indices.exists.mockResolvedValue(false);

      await expect(
        client.createEntitiesFromSource([
          {
            type: 'host',
            source: { host: { id: 'host-1' } },
            expectedEntityId: 'host:host-1',
            createdBy: 'risk_score_maintainer',
          },
        ])
      ).rejects.toThrow(EntityStoreNotInstalledError);
    });
  });

  describe('listEntities (cursor mode)', () => {
    beforeEach(() => {
      esClient.search.mockResolvedValue({ hits: { hits: [] } } as unknown as Awaited<
        ReturnType<typeof esClient.search>
      >);
    });

    it('sorts by @timestamp desc with a _shard_doc tiebreaker by default', async () => {
      await client.listEntities({ size: 10 });

      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({ sort: [{ '@timestamp': 'desc' }, { _shard_doc: 'desc' }] })
      );
    });

    it('uses the given sort in place of @timestamp and still appends the _shard_doc tiebreaker', async () => {
      await client.listEntities({
        size: 10,
        sort: [{ 'entity.risk.calculated_score_norm': 'desc' }],
      });

      expect(esClient.search).toHaveBeenCalledWith(
        expect.objectContaining({
          sort: [{ 'entity.risk.calculated_score_norm': 'desc' }, { _shard_doc: 'desc' }],
        })
      );
    });
  });

  describe('listEntityRiskInputs', () => {
    it('reads the four fields from doc values without stored fields or _source', async () => {
      esClient.search.mockResolvedValue({ hits: { hits: [] } } as unknown as Awaited<
        ReturnType<typeof esClient.search>
      >);

      await client.listEntityRiskInputs({
        filter: { term: { 'entity.EngineMetadata.Type': 'host' } },
        searchAfter: ['host:t', 'host:a'],
        sort: [{ 'entity.relationships.resolution.resolved_to': 'asc' }, { 'entity.id': 'asc' }],
      });

      const [request] = esClient.search.mock.calls[0];
      expect(request).toMatchObject({
        query: { bool: { filter: [{ term: { 'entity.EngineMetadata.Type': 'host' } }] } },
        sort: [{ 'entity.relationships.resolution.resolved_to': 'asc' }, { 'entity.id': 'asc' }],
        search_after: ['host:t', 'host:a'],
        stored_fields: '_none_',
        docvalue_fields: [
          'entity.id',
          'entity.relationships.resolution.resolved_to',
          'asset.criticality',
          'entity.attributes.watchlists',
        ],
      });
      expect(request).not.toHaveProperty('_source');
    });

    it('maps the hits to entities and pages on the last hit even when it is dropped', async () => {
      esClient.search.mockResolvedValue({
        hits: {
          hits: [
            { fields: { 'entity.id': ['host:a'] }, sort: ['host:t', 'host:a', 1] },
            { fields: { 'asset.criticality': ['high_impact'] }, sort: ['host:t', 'host:b', 2] },
          ],
        },
      } as unknown as Awaited<ReturnType<typeof esClient.search>>);

      const result = await client.listEntityRiskInputs({ size: 2, sort: [{ 'entity.id': 'asc' }] });

      expect(result).toEqual({
        entities: [{ entity: { id: 'host:a' } }],
        nextSearchAfter: ['host:t', 'host:b', 2],
      });
    });
  });

  describe('latestIndexName', () => {
    it('resolves the index name once per client', async () => {
      const first = await client.latestIndexName();
      const requestsForFirst = esClient.indices.getAlias.mock.calls.length;
      const second = await client.latestIndexName();

      expect(second).toBe(first);
      expect(requestsForFirst).toBeGreaterThan(0);
      expect(esClient.indices.getAlias).toHaveBeenCalledTimes(requestsForFirst);
    });
  });

  describe('bulkUpdateEntity refresh', () => {
    const objects = [{ type: 'generic' as const, doc: { entity: { id: 'test-id' } } }];

    beforeEach(() => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);
    });

    it('waits for a refresh by default', async () => {
      await client.bulkUpdateEntity({ objects, force: true });

      expect(esClient.bulk).toHaveBeenCalledWith(expect.objectContaining({ refresh: 'wait_for' }));
    });

    it('forwards the refresh option', async () => {
      await client.bulkUpdateEntity({ objects, force: true, refresh: false });

      expect(esClient.bulk).toHaveBeenCalledWith(expect.objectContaining({ refresh: false }));
    });
  });

  describe('extraction content hash', () => {
    beforeEach(() => {
      esClient.indices.exists.mockResolvedValue(true);
      esClient.update.mockResolvedValue({ result: 'updated' } as any);
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);
    });

    const bulkDocs = () =>
      (esClient.bulk.mock.calls[0][0].operations as Array<Record<string, any>>)
        .filter((operation) => 'doc' in operation)
        .map(({ doc }) => doc);

    it('updateEntity clears extraction content hash when it writes an extraction-owned field', async () => {
      await client.updateEntity('generic', { entity: { id: 'host-1', name: 'renamed' } }, true);

      const [request] = esClient.update.mock.calls[0];
      expect(request.doc).toMatchObject({
        entity: { name: 'renamed', EngineMetadata: { ExtractionContentHash: null } },
      });
    });

    it('updateEntity keeps extraction content hash when it only writes risk fields', async () => {
      await client.updateEntity(
        'generic',
        {
          entity: {
            id: 'host-1',
            risk: { calculated_level: 'High', calculated_score: 80, calculated_score_norm: 80 },
          },
        } as Entity,
        true
      );

      const [request] = esClient.update.mock.calls[0];
      expect(request.doc).not.toHaveProperty('entity.EngineMetadata');
    });

    it('bulkUpdateEntity decides per document', async () => {
      await client.bulkUpdateEntity({
        force: true,
        objects: [
          {
            type: 'generic',
            doc: { entity: { id: 'host-1' }, asset: { criticality: 'low_impact' } },
          },
          {
            type: 'generic',
            doc: { entity: { id: 'host-2', attributes: { watchlists: ['w1'] } } },
          },
        ],
      });

      const [withAsset, withWatchlist] = bulkDocs();
      expect(withAsset).toMatchObject({
        entity: { EngineMetadata: { ExtractionContentHash: null } },
      });
      expect(withWatchlist).not.toHaveProperty('entity.EngineMetadata');
    });

    it('clears extraction content hash when a document mixes managed and extraction-owned fields', async () => {
      await client.bulkUpdateEntity({
        force: true,
        objects: [
          {
            type: 'generic',
            doc: {
              entity: {
                id: 'host-1',
                name: 'renamed',
                attributes: { watchlists: ['w1'] },
              },
            },
          },
        ],
      });

      expect(bulkDocs()[0]).toMatchObject({
        entity: { EngineMetadata: { ExtractionContentHash: null } },
      });
    });
  });

  describe('createEntitiesFromSource', () => {
    beforeEach(() => {
      esClient.indices.exists.mockResolvedValue(true);
    });

    const getBulkOperations = (callIndex: number) => {
      const operations = esClient.bulk.mock.calls[callIndex][0].operations;
      if (!operations) {
        throw new Error(`expected esClient.bulk call ${callIndex} to include operations`);
      }
      return operations;
    };

    it('rejects policy-ineligible requests without calling bulk', async () => {
      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { name: 'server1' } },
          expectedEntityId: 'host:server1',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: [],
        skipped: [{ euid: 'host:server1', reason: 'host_missing_host_id' }],
        failed: [],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('rejects a request whose re-derived EUID does not match expectedEntityId, without calling bulk', async () => {
      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: 'host-1', name: 'server1' } },
          expectedEntityId: 'host:host-2',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: [],
        skipped: [],
        failed: [{ euid: 'host:host-2', reason: 'euid_mismatch' }],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('does not match expected EUID')
      );
    });

    it('accepts a multivalued identity field when the caller expected its lowest value', async () => {
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

      // Re-derivation selects the lowest array value, whatever the order in the source.
      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: ['host-2', 'host-1'] } },
          expectedEntityId: 'host:host-1',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result).toEqual({
        created: ['host:host-1'],
        alreadyExists: [],
        skipped: [],
        failed: [],
      });
    });

    it('rejects on a multivalued identity field ranked differently than the caller expected', async () => {
      // Re-derivation selects the lowest array value; reject a caller keyed to another value.
      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: ['host-2', 'host-1'] } },
          expectedEntityId: 'host:host-2',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: [],
        skipped: [],
        failed: [{ euid: 'host:host-2', reason: 'euid_mismatch' }],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('rejects a request whose fields supply a reserved dot-path, without calling bulk', async () => {
      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: 'host-1' } },
          expectedEntityId: 'host:host-1',
          createdBy: 'risk_score_maintainer',
          fields: { 'entity.created_by': 'risk_score_maintainer' },
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: [],
        skipped: [],
        failed: [{ euid: 'host:host-1', reason: 'reserved_field' }],
      });
      expect(esClient.bulk).not.toHaveBeenCalled();
    });

    it('creates policy-accepted entities via a create-only bulk request', async () => {
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: 'host-1', name: 'server1' } },
          expectedEntityId: 'host:host-1',
          createdBy: 'risk_score_maintainer',
          fields: { 'entity.risk.calculated_score_norm': 70 },
        },
      ]);

      expect(result).toEqual({
        created: ['host:host-1'],
        alreadyExists: [],
        skipped: [],
        failed: [],
      });
      expect(esClient.bulk).toHaveBeenCalledTimes(1);
      expect(esClient.bulk).toHaveBeenCalledWith(expect.objectContaining({ refresh: false }));

      const operations = getBulkOperations(0);
      expect(operations[0]).toEqual({ create: { _id: hashEuid('host:host-1') } });
      const createdDoc = operations[1] as Entity;
      expect(createdDoc.entity).toMatchObject({
        id: 'host:host-1',
        name: 'server1',
        created_by: 'risk_score_maintainer',
        EngineMetadata: { Type: 'host', UntypedId: 'host-1' },
        risk: { calculated_score_norm: 70 },
      });
      expect((createdDoc as any).host).toEqual({ id: 'host-1' });
    });

    it('falls back entity.name to the untyped id when the source has no host.name (matches extraction)', async () => {
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: 'host-1' } },
          expectedEntityId: 'host:host-1',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result.created).toEqual(['host:host-1']);
      const operations = getBulkOperations(0);
      const createdDoc = operations[1] as Entity;
      expect(createdDoc.entity).toMatchObject({
        id: 'host:host-1',
        name: 'host-1',
      });
    });

    it('creates local-namespace users with entity.confidence and composed entity.name', async () => {
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'user',
          source: { user: { name: 'alice' }, host: { id: 'host-1', name: 'workstation-1' } },
          expectedEntityId: 'user:alice@host-1@local',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result.created).toEqual(['user:alice@host-1@local']);
      const operations = getBulkOperations(0);
      const createdDoc = operations[1] as Entity;
      expect(createdDoc.entity).toMatchObject({
        id: 'user:alice@host-1@local',
        namespace: 'local',
        confidence: 'medium',
        name: 'alice@workstation-1',
        created_by: 'risk_score_maintainer',
      });
    });

    it('routes per-item 409 conflicts to alreadyExists (race with another creator)', async () => {
      esClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            create: {
              _id: hashEuid('service:api-gateway'),
              status: 409,
              error: { type: 'version_conflict_engine_exception' },
            },
          },
        ],
      } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'service',
          source: { service: { name: 'api-gateway' } },
          expectedEntityId: 'service:api-gateway',
          createdBy: 'logs_extraction',
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: ['service:api-gateway'],
        skipped: [],
        failed: [],
      });
    });

    it('counts entities that fail for a reason other than a conflict as failed, and logs a warning', async () => {
      esClient.bulk.mockResolvedValue({
        errors: true,
        items: [
          {
            create: {
              _id: hashEuid('service:api-gateway'),
              status: 500,
              error: { type: 'some_other_exception' },
            },
          },
        ],
      } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'service',
          source: { service: { name: 'api-gateway' } },
          expectedEntityId: 'service:api-gateway',
          createdBy: 'logs_extraction',
        },
      ]);

      expect(result).toEqual({
        created: [],
        alreadyExists: [],
        skipped: [],
        failed: [{ euid: 'service:api-gateway', reason: 'bulk_create_failed' }],
      });
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('some_other_exception'));
    });

    it('mixes created, skipped, and untouched-by-bulk results across a batch', async () => {
      esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

      const result = await client.createEntitiesFromSource([
        {
          type: 'host',
          source: { host: { id: 'host-1' } },
          expectedEntityId: 'host:host-1',
          createdBy: 'risk_score_maintainer',
        },
        {
          type: 'generic',
          source: { entity: { id: 'anything' } },
          expectedEntityId: 'anything',
          createdBy: 'risk_score_maintainer',
        },
      ]);

      expect(result).toEqual({
        created: ['host:host-1'],
        alreadyExists: [],
        skipped: [{ euid: 'anything', reason: 'entity_type_not_creatable' }],
        failed: [],
      });
    });
  });

  describe('asset criticality trigger emit', () => {
    let emitWorkflowTriggerEvent: jest.Mock;
    let clientWithEmit: CRUDClient;

    beforeEach(() => {
      esClient.indices.exists.mockResolvedValue(true);
      emitWorkflowTriggerEvent = jest.fn().mockResolvedValue(undefined);
      clientWithEmit = new CRUDClient({
        esClient,
        logger,
        namespace: 'default',
        emitWorkflowTriggerEvent,
      });
    });

    describe('updateEntity', () => {
      beforeEach(() => {
        esClient.update.mockResolvedValue({ result: 'updated' } as any);
        esClient.mget.mockResolvedValue({ docs: [] } as any);
      });

      it('emits trigger with correct payload when asset.criticality is patched', async () => {
        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledTimes(1);
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ entityType: 'generic', criticalityLevel: 'high_impact' })
        );
      });

      it('emits with criticalityLevel: null when criticality is cleared', async () => {
        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1' }, asset: { criticality: null } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ criticalityLevel: null })
        );
      });

      it('does not emit when the patched criticality matches the value already stored (idempotent re-write)', async () => {
        esClient.mget.mockResolvedValue({
          docs: [{ found: true, _source: { asset: { criticality: 'high_impact' } } }],
        } as any);

        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });

      it('still emits when the patched criticality differs from the value already stored', async () => {
        esClient.mget.mockResolvedValue({
          docs: [{ found: true, _source: { asset: { criticality: 'low_impact' } } }],
        } as any);

        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
          true
        );

        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ criticalityLevel: 'high_impact' })
        );
      });

      it('does not emit when asset field is absent from the patch', async () => {
        await clientWithEmit.updateEntity('generic', { entity: { id: 'host-1' } }, true);

        expect(esClient.mget).not.toHaveBeenCalled();
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });

      it('does not emit when asset is present but criticality field is absent', async () => {
        await clientWithEmit.updateEntity('generic', { entity: { id: 'host-1' }, asset: {} }, true);

        expect(esClient.mget).not.toHaveBeenCalled();
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });

      it('does not emit when emitWorkflowTriggerEvent is not provided', async () => {
        // client without emit; should not throw
        await expect(
          client.updateEntity(
            'generic',
            { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
            true
          )
        ).resolves.not.toThrow();

        expect(esClient.mget).not.toHaveBeenCalled();
      });
    });

    describe('bulkUpdateEntity', () => {
      beforeEach(() => {
        esClient.mget.mockResolvedValue({ docs: [] } as any);
      });

      it('emits trigger for each successful entity with criticality', async () => {
        esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [
            {
              type: 'generic',
              doc: { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
            },
            {
              type: 'generic',
              doc: { entity: { id: 'host-2' }, asset: { criticality: 'low_impact' } },
            },
          ],
        });

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1'), hashEuid('host-2')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledTimes(2);
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ criticalityLevel: 'high_impact' })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ criticalityLevel: 'low_impact' })
        );
      });

      it('does not emit for entities that failed in the bulk operation', async () => {
        const doc = { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } };
        const failedId = hashEuid(getEuidFromObject(getBuiltInEntityDefinition('generic'), doc)!);

        esClient.bulk.mockResolvedValue({
          errors: true,
          items: [
            {
              update: {
                _id: failedId,
                status: 404,
                error: { type: 'document_missing_exception', reason: 'not found' },
              },
            },
          ],
        } as any);

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [{ type: 'generic', doc: doc as unknown as Entity }],
        });

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });

      it('emits only for successful entities when the bulk response has mixed results', async () => {
        const failDoc = { entity: { id: 'host-fail' }, asset: { criticality: 'high_impact' } };
        const successDoc = { entity: { id: 'host-ok' }, asset: { criticality: 'low_impact' } };
        const failedId = hashEuid(
          getEuidFromObject(getBuiltInEntityDefinition('generic'), failDoc)!
        );

        esClient.bulk.mockResolvedValue({
          errors: true,
          items: [
            {
              update: {
                _id: failedId,
                status: 404,
                error: { type: 'document_missing_exception', reason: 'not found' },
              },
            },
            {
              update: {
                _id: hashEuid(
                  getEuidFromObject(getBuiltInEntityDefinition('generic'), successDoc)!
                ),
                status: 200,
              },
            },
          ],
        } as any);

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [
            { type: 'generic', doc: failDoc as unknown as Entity },
            { type: 'generic', doc: successDoc as unknown as Entity },
          ],
        });

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-fail'), hashEuid('host-ok')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledTimes(1);
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_ASSET_CRITICALITY_UPDATED_TRIGGER_ID,
          expect.objectContaining({ criticalityLevel: 'low_impact' })
        );
      });

      it('does not emit for entities without criticality in the patch', async () => {
        esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [
            { type: 'generic', doc: { entity: { id: 'host-1' } } },
            { type: 'generic', doc: { entity: { id: 'host-2' }, asset: {} } },
          ],
        });

        expect(esClient.mget).not.toHaveBeenCalled();
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });

      it('logs a single warning when emit fails for multiple entities', async () => {
        esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);
        emitWorkflowTriggerEvent.mockRejectedValue(new Error('emit failed'));

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [
            {
              type: 'generic',
              doc: { entity: { id: 'host-1' }, asset: { criticality: 'high_impact' } },
            },
            {
              type: 'generic',
              doc: { entity: { id: 'host-2' }, asset: { criticality: 'low_impact' } },
            },
          ],
        });

        await flushPromises();

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1'), hashEuid('host-2')] })
        );
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('2 of 2'));
      });
    });
  });

  describe('risk score trigger emit', () => {
    let emitWorkflowTriggerEvent: jest.Mock;
    let clientWithEmit: CRUDClient;

    beforeEach(() => {
      esClient.indices.exists.mockResolvedValue(true);
      emitWorkflowTriggerEvent = jest.fn().mockResolvedValue(undefined);
      clientWithEmit = new CRUDClient({
        esClient,
        logger,
        namespace: 'default',
        emitWorkflowTriggerEvent,
      });
    });

    describe('updateEntity', () => {
      beforeEach(() => {
        esClient.update.mockResolvedValue({ result: 'updated' } as any);
        esClient.mget.mockResolvedValue({ docs: [] } as any);
      });

      it('emits trigger when entity.risk.calculated_score_norm is present', async () => {
        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1', risk: { calculated_score_norm: 75 } } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
          expect.objectContaining({
            entityType: 'generic',
            score: 75,
            previousScore: null,
            delta: null,
            direction: null,
          })
        );
      });

      it('emits with delta and direction when previous doc is found via mget', async () => {
        esClient.mget.mockResolvedValue({
          docs: [{ found: true, _source: { entity: { risk: { calculated_score_norm: 50 } } } }],
        } as any);

        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1', risk: { calculated_score_norm: 75 } } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
          expect.objectContaining({ previousScore: 50, delta: 25, direction: 'increase' })
        );
      });

      it('emits with decrease direction when new score is lower than previous', async () => {
        esClient.mget.mockResolvedValue({
          docs: [{ found: true, _source: { entity: { risk: { calculated_score_norm: 80 } } } }],
        } as any);

        await clientWithEmit.updateEntity(
          'generic',
          { entity: { id: 'host-1', risk: { calculated_score_norm: 60 } } },
          true
        );

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
          expect.objectContaining({ delta: 20, direction: 'decrease' })
        );
      });

      it('does not emit when risk score field is absent from the patch', async () => {
        await clientWithEmit.updateEntity('generic', { entity: { id: 'host-1' } }, true);

        expect(esClient.mget).not.toHaveBeenCalled();
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });
    });

    describe('bulkUpdateEntity', () => {
      beforeEach(() => {
        esClient.bulk.mockResolvedValue({ errors: false, items: [] } as any);
        esClient.mget.mockResolvedValue({ docs: [] } as any);
      });

      it('emits trigger for each successful entity with a risk score', async () => {
        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [
            {
              type: 'generic',
              doc: { entity: { id: 'host-1', risk: { calculated_score_norm: 70 } } },
            },
            {
              type: 'generic',
              doc: { entity: { id: 'host-2', risk: { calculated_score_norm: 30 } } },
            },
          ],
        });

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1'), hashEuid('host-2')] })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledTimes(2);
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
          expect.objectContaining({ score: 70 })
        );
        expect(emitWorkflowTriggerEvent).toHaveBeenCalledWith(
          ENTITY_RISK_SCORE_CHANGED_TRIGGER_ID,
          expect.objectContaining({ score: 30 })
        );
      });

      it('does not emit for entities that failed in the bulk operation', async () => {
        const doc = { entity: { id: 'host-1', risk: { calculated_score_norm: 70 } } };
        const failedId = hashEuid(getEuidFromObject(getBuiltInEntityDefinition('generic'), doc)!);

        esClient.bulk.mockResolvedValue({
          errors: true,
          items: [
            {
              update: {
                _id: failedId,
                status: 404,
                error: { type: 'document_missing_exception', reason: 'not found' },
              },
            },
          ],
        } as any);

        await clientWithEmit.bulkUpdateEntity({
          force: true,
          objects: [{ type: 'generic', doc: doc as unknown as Entity }],
        });

        expect(esClient.mget).toHaveBeenCalledTimes(1);
        expect(esClient.mget).toHaveBeenCalledWith(
          expect.objectContaining({ ids: [hashEuid('host-1')] })
        );
        expect(emitWorkflowTriggerEvent).not.toHaveBeenCalled();
      });
    });
  });
});
