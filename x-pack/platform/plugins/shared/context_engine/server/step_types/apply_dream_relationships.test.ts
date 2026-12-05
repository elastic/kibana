/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { AiIndexService } from '../ai_indices/service';
import { relationshipId, relationshipKey } from '../dreaming/ids';
import {
  getApplyDreamRelationshipsStepDefinition,
  labelsOfCitedMemories,
} from './apply_dream_relationships';
import { createMockStepContext, mockKiStepTelemetry } from './test_utils';

const dreaming = {
  enabled: true,
  entities: { nodes: [{ type: 'customer' }, { type: 'city' }] },
  relationships: [{ type: 'lives_in', description: 'A customer lives in a city.' }],
};

const dest = { type: 'index' as const, value: 'ai-index-idx-support' };

const customer = {
  id: 'entity-customer--customer-825464',
  type: 'entity.customer',
  title: 'Customer 825464',
  references: [{ uri: 'ki://mem-1', relation: 'derived_from' }],
};

const montreal = {
  id: 'entity-city--montreal',
  type: 'entity.city',
  title: 'Montreal',
  references: [{ uri: 'ki://mem-1', relation: 'derived_from' }],
};

const memory = {
  id: 'mem-1',
  type: 'memory.session',
  updated_at: '2026-11-02T18:40:12.000Z',
  title: 'Moved to Montreal',
};

const livesIn = { from: customer.id, relation: 'lives_in', to: montreal.id };
const livesInId = relationshipId(relationshipKey(customer.id, 'lives_in', montreal.id));

const createEsClient = (stored: Record<string, Record<string, unknown>>) => ({
  search: jest.fn(async ({ query }: { query: { term?: { id?: string } } }) => {
    const kiId = JSON.stringify(query).match(/"id":"([^"]+)"/)?.[1];
    const source = kiId ? stored[kiId] : undefined;
    return {
      hits: {
        hits: source
          ? [{ _index: dest.value, _id: kiId, _seq_no: 1, _primary_term: 1, _source: source }]
          : [],
      },
    };
  }),
  bulk: jest.fn(
    async ({
      operations,
    }: {
      operations: Array<Record<string, unknown> & Record<string, any>>;
    }) => {
      const items = [];
      for (let index = 0; index < operations.length; index += 2) {
        const [{ _id: id }] = Object.values(operations[index]);
        stored[id] = operations[index + 1];
        items.push({ index: { _id: id, status: 200 } });
      }
      return { errors: false, items };
    }
  ),
  indices: { refresh: jest.fn(async () => ({})) },
  esql: { query: jest.fn() },
});

describe('labelsOfCitedMemories', () => {
  it('maps each memory an end cites to the first label stored for it', () => {
    expect(
      labelsOfCitedMemories([
        {
          id: 'entity-a',
          type: 'entity.person',
          title: 'A',
          references: [
            { uri: 'ki://mem-1', relation: 'derived_from', description: 'First' },
            { uri: 'session://s-1/turn-1', relation: 'derived_from', description: 'A date' },
            { uri: 'ki://mem-2', relation: 'derived_from' },
            { uri: 'ki://entity-b', relation: 'relates_to', description: 'Not a memory' },
          ],
        },
        {
          id: 'entity-b',
          type: 'entity.person',
          title: 'B',
          references: [{ uri: 'ki://mem-1', relation: 'derived_from', description: 'Second' }],
        },
      ])
    ).toEqual(
      new Map([
        ['mem-1', 'First'],
        ['session:s-1/turn-1', 'A date'],
      ])
    );
  });
});

describe('getApplyDreamRelationshipsStepDefinition', () => {
  const definition = (
    aiIndexService: Partial<AiIndexService>,
    checkWritePrivilege = true,
    dreamingAvailable = true
  ) =>
    getApplyDreamRelationshipsStepDefinition({
      getAiIndexService: () => aiIndexService as AiIndexService,
      isContextEngineEnabled: async () => true,
      isDreamingAvailable: async () => dreamingAvailable,
      checkWritePrivilege: async () => checkWritePrivilege,
      ...mockKiStepTelemetry(),
    });

  const aiIndexService = (overrides: Record<string, unknown> = {}) => ({
    get: jest
      .fn()
      .mockResolvedValue({ id: 'support', dest, managed: false, dreaming, ...overrides }),
  });

  it('writes the relationships between stored facts and entities, and rejects the rest', async () => {
    const stored: Record<string, Record<string, unknown>> = {
      [customer.id]: customer,
      [montreal.id]: montreal,
      [memory.id]: memory,
    };
    const esClient = createEsClient(stored);
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [memory],
        changes: {
          relationships: [
            { ...livesIn, description: 'The customer moved to Montreal.' },
            { from: customer.id, relation: 'lives_in', to: memory.id, description: 'D' },
          ],
        },
      },
      esClient,
    });

    const { output } = await definition(aiIndexService()).handler(context);

    expect(output).toEqual({
      created: 1,
      updated: 0,
      deleted: 0,
      rejected: [
        {
          item: `relationship ${customer.id} lives_in ${memory.id}`,
          reason: `'${memory.id}' is not an existing fact or entity`,
        },
      ],
    });
    expect(esClient.bulk).toHaveBeenCalledTimes(1);
    expect(esClient.bulk).toHaveBeenCalledWith(
      expect.objectContaining({ refresh: 'wait_for' }),
      expect.anything()
    );
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
    expect(stored[livesInId]).toEqual(
      expect.objectContaining({
        type: 'memory.relationship',
        title: 'Customer 825464 lives in Montreal',
        description: 'The customer moved to Montreal.',
        attributes: {
          'relationship.relation': 'lives_in',
          'memory.key': `${customer.id}|lives_in|${montreal.id}`,
        },
        references: [
          { uri: `ki://${customer.id}`, relation: 'relates_to', description: 'Customer 825464' },
          { uri: `ki://${montreal.id}`, relation: 'relates_to', description: 'Montreal' },
          { uri: 'ki://mem-1', relation: 'derived_from', description: 'Moved to Montreal' },
        ],
      })
    );
  });

  it('links stored items without memories: based on the memories their ends cite, with their permissions', async () => {
    const team = {
      kibana: { privileges: [{ space: 'default', name: ['ai_index:a/read'], count: 1 }] },
    };
    const other = {
      kibana: { privileges: [{ space: 'default', name: ['ai_index:b/read'], count: 1 }] },
    };
    const stored: Record<string, Record<string, unknown>> = {
      [customer.id]: {
        ...customer,
        permissions: team,
        references: [
          {
            uri: 'session://round-1',
            relation: 'derived_from',
            description: '2026-11-02T18:40:12.000Z',
          },
        ],
      },
      [montreal.id]: {
        ...montreal,
        permissions: team,
        references: [
          { uri: 'session://round-1', relation: 'derived_from' },
          { uri: 'session-memory://m-9', relation: 'derived_from' },
        ],
      },
      'entity-city--lyon': {
        id: 'entity-city--lyon',
        type: 'entity.city',
        title: 'Lyon',
        permissions: team,
        references: [{ uri: 'ki://mem-2', relation: 'derived_from' }],
      },
      'entity-city--paris': {
        id: 'entity-city--paris',
        type: 'entity.city',
        title: 'Paris',
        permissions: other,
        references: [{ uri: 'ki://mem-3', relation: 'derived_from' }],
      },
    };
    const esClient = createEsClient(stored);
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        items: [customer.id],
        changes: {
          relationships: [
            { ...livesIn, description: 'The customer moved to Montreal.' },
            { from: 'entity-city--lyon', relation: 'lives_in', to: montreal.id, description: 'D' },
            { from: customer.id, relation: 'lives_in', to: 'entity-city--paris', description: 'D' },
          ],
        },
      },
      esClient,
    });

    const { output } = await definition(aiIndexService()).handler(context);

    expect(output).toEqual({
      created: 1,
      updated: 0,
      deleted: 0,
      rejected: [
        {
          item: `relationship entity-city--lyon lives_in ${montreal.id}`,
          reason: 'neither end is one of the items being linked',
        },
        {
          item: `relationship ${customer.id} lives_in entity-city--paris`,
          reason: `'${customer.id}' has different permissions than the memories behind it`,
        },
      ],
    });
    expect(stored[livesInId]).toEqual(
      expect.objectContaining({
        permissions: team,
        references: [
          { uri: `ki://${customer.id}`, relation: 'relates_to', description: 'Customer 825464' },
          { uri: `ki://${montreal.id}`, relation: 'relates_to', description: 'Montreal' },
          {
            uri: 'session://round-1',
            relation: 'derived_from',
            description: '2026-11-02T18:40:12.000Z',
          },
        ],
      })
    );
  });

  it('links a stored fact about one of the items being linked', async () => {
    const team = {
      kibana: { privileges: [{ space: 'default', name: ['ai_index:a/read'], count: 1 }] },
    };
    const olderFact = {
      id: 'fact-older',
      type: 'fact.preference',
      title: 'Prefers email',
      content: 'Customer 825464 prefers email.',
      permissions: team,
      references: [{ uri: 'ki://mem-2', relation: 'derived_from' }],
    };
    const stored: Record<string, Record<string, unknown>> = {
      [customer.id]: { ...customer, permissions: team },
      [olderFact.id]: olderFact,
    };
    const esClient = createEsClient(stored);
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        items: [customer.id],
        changes: {
          relationships: [
            { from: olderFact.id, relation: 'about', to: customer.id, description: 'D' },
          ],
        },
      },
      esClient,
    });

    const { output } = await definition(aiIndexService()).handler(context);

    expect(output).toEqual({ created: 1, updated: 0, deleted: 0, rejected: [] });
    expect(stored[relationshipId(relationshipKey(olderFact.id, 'about', customer.id))]).toEqual(
      expect.objectContaining({
        type: 'memory.relationship',
        permissions: team,
        references: [
          { uri: `ki://${olderFact.id}`, relation: 'relates_to', description: 'Prefers email' },
          { uri: `ki://${customer.id}`, relation: 'relates_to', description: 'Customer 825464' },
          { uri: 'ki://mem-2', relation: 'derived_from' },
          { uri: 'ki://mem-1', relation: 'derived_from' },
        ],
      })
    );
  });

  it('fails without the memories of a batch or the items to link', async () => {
    const context = createMockStepContext({
      input: { ai_index_id: 'support', changes: { relationships: [] } },
      esClient: createEsClient({}),
    });

    await expect(definition(aiIndexService()).handler(context)).rejects.toThrow(
      'Pass the memories of the batch, or the items to link'
    );
  });

  it('on a dry run, links the documents the batch would write and writes nothing', async () => {
    const stored: Record<string, Record<string, unknown>> = { [customer.id]: customer };
    const esClient = createEsClient(stored);
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [memory],
        changes: { relationships: [{ ...livesIn, description: 'Moved.' }] },
        documents: [montreal],
        dry_run: true,
      },
      esClient,
    });

    const { output } = await definition(aiIndexService()).handler(context);

    expect(esClient.bulk).not.toHaveBeenCalled();
    expect(esClient.indices.refresh).not.toHaveBeenCalled();
    expect(output).toEqual(
      expect.objectContaining({
        created: 1,
        rejected: [],
        would_write: [
          {
            id: livesInId,
            change: 'created',
            type: 'memory.relationship',
            title: 'Customer 825464 lives in Montreal',
          },
        ],
      })
    );
  });

  it('ignores planned documents on a real run', async () => {
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [memory],
        changes: { relationships: [{ ...livesIn, description: 'Moved.' }] },
        documents: [customer, montreal],
      },
      esClient: createEsClient({}),
    });

    const { output } = await definition(aiIndexService()).handler(context);

    expect(output).toEqual(expect.objectContaining({ created: 0 }));
    expect(output?.rejected).toHaveLength(1);
  });

  it('fails on relationships that do not match the schema', async () => {
    const context = createMockStepContext({
      input: { ai_index_id: 'support', memories: [], changes: { relationships: 'nope' } },
      esClient: createEsClient({}),
    });

    await expect(definition(aiIndexService()).handler(context)).rejects.toThrow(
      'The dreaming model returned invalid relationships'
    );
  });

  it('fails when the memories do not all have the same permissions, before writing anything', async () => {
    const esClient = createEsClient({});
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [
          memory,
          {
            ...memory,
            id: 'mem-2',
            permissions: {
              kibana: {
                privileges: [{ space: 'default', name: ['ai_index:support/read'], count: 1 }],
              },
            },
          },
        ],
        changes: { relationships: [{ ...livesIn, description: 'Moved.' }] },
      },
      esClient,
    });

    await expect(definition(aiIndexService()).handler(context)).rejects.toThrow(
      "The memories don't all have the same permissions"
    );
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('fails when the AI index has no dreaming config, or does not exist', async () => {
    const context = createMockStepContext({
      input: { ai_index_id: 'support', memories: [], changes: {} },
      esClient: createEsClient({}),
    });

    await expect(
      definition(aiIndexService({ dreaming: undefined })).handler(context)
    ).rejects.toThrow("AI index 'support' has no dreaming config");
    await expect(
      definition({ get: jest.fn().mockRejectedValue(new AiIndexNotFoundError('support')) }).handler(
        context
      )
    ).rejects.toThrow(
      new ExecutionError({ type: 'NotFoundError', message: "AI index 'support' not found" })
    );
  });

  it('fails without the Context Engine write privilege, before writing anything', async () => {
    const esClient = createEsClient({});
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [memory],
        changes: { relationships: [{ ...livesIn, description: 'Moved.' }] },
      },
      esClient,
    });

    await expect(definition(aiIndexService(), false).handler(context)).rejects.toThrow(
      'Insufficient privileges'
    );
    expect(esClient.bulk).not.toHaveBeenCalled();
  });

  it('fails while dreaming is unavailable, before writing anything', async () => {
    const esClient = createEsClient({});
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        memories: [memory],
        changes: { relationships: [{ ...livesIn, description: 'Moved.' }] },
      },
      esClient,
    });

    await expect(definition(aiIndexService(), true, false).handler(context)).rejects.toMatchObject({
      type: 'FeatureDisabledError',
    });
    expect(esClient.bulk).not.toHaveBeenCalled();
  });
});
