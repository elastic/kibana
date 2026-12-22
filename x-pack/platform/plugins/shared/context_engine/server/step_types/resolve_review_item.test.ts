/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { findKiRevision, putKiRevision } from '../ai_indices/ki_revision';
import { softDeleteKi } from '../ai_indices/ki_write';
import type { AiIndexService } from '../ai_indices/service';
import type { DreamedKi } from '../dreaming/dreamed_ki';
import { createMaintenanceReader, type MaintenanceReader } from '../maintenance/reader';
import { fingerprintOf } from '../maintenance/review_items';
import type { SessionMemoryService } from '../session_memory/types';
import { getResolveReviewItemStepDefinition } from './resolve_review_item';
import { createMockStepContext, mockKiStepTelemetry, mockKiWriter } from './test_utils';

jest.mock('../maintenance/reader', () => ({ createMaintenanceReader: jest.fn() }));
jest.mock('../ai_indices/ki_revision', () => ({
  ...jest.requireActual('../ai_indices/ki_revision'),
  findKiRevision: jest.fn(),
  putKiRevision: jest.fn(),
}));
jest.mock('../ai_indices/ki_write', () => ({
  ...jest.requireActual('../ai_indices/ki_write'),
  softDeleteKi: jest.fn(),
}));

const dest = { type: 'index' as const, value: 'ai-index-idx-support' };
const dreaming = { enabled: true, facts: [{ type: 'plan' }] };
const stored = new Map<string, DreamedKi>();

const fact = (id: string, overrides: Partial<DreamedKi> = {}): DreamedKi => ({
  id,
  type: 'fact.plan',
  title: `Fact ${id}`,
  content: `Fact ${id}.`,
  references: [{ uri: `ki://m-${id}`, relation: 'derived_from' }],
  attributes: { 'memory.number_of_occurrences': 1 },
  ...overrides,
});

const older = fact('f-old');
const newer = fact('f-new');

const stepContext = (reviewItem: Record<string, unknown> = {}) =>
  createMockStepContext({
    input: {
      ai_index_id: 'support',
      review_item: {
        kind: 'changed',
        reason: 'The value changed: Upgraded',
        winner_id: 'f-new',
        loser_ids: ['f-old'],
        fingerprint: fingerprintOf([newer, older]),
        ...reviewItem,
      },
    },
    esClient: {},
  });

const writtenDocuments = (): DreamedKi[] =>
  jest.mocked(putKiRevision).mock.calls.map(([{ document }]) => document as DreamedKi);
const deletedIds = (): string[] => jest.mocked(softDeleteKi).mock.calls.map(([, { kiId }]) => kiId);

describe('getResolveReviewItemStepDefinition', () => {
  const definition = ({ dreamingAvailable = true, canWrite = true } = {}) =>
    getResolveReviewItemStepDefinition({
      getAiIndexService: () =>
        ({
          get: jest.fn().mockResolvedValue({ id: 'support', dest, managed: false, dreaming }),
        }) as unknown as AiIndexService,
      isContextEngineEnabled: async () => true,
      isDreamingAvailable: async () => dreamingAvailable,
      checkWritePrivilege: async () => canWrite,
      getSessionMemoryService: async () => ({}) as SessionMemoryService,
      ...mockKiStepTelemetry(),
    });

  beforeEach(() => {
    jest.clearAllMocks();
    stored.clear();
    stored.set('f-old', older);
    stored.set('f-new', newer);
    const reader: Partial<MaintenanceReader> = {
      latestByIds: async (ids) =>
        new Map(
          ids.flatMap((id) => {
            const ki = stored.get(id);
            return ki ? [[id, ki] as const] : [];
          })
        ),
      citing: async () => [],
    };
    jest.mocked(createMaintenanceReader).mockReturnValue(reader as MaintenanceReader);
    jest.mocked(findKiRevision).mockImplementation(async ({ kiId }) => {
      const source = stored.get(kiId);
      return source
        ? { index: dest.value, documentId: kiId, seqNo: 1, primaryTerm: 1, source }
        : undefined;
    });
    jest.mocked(putKiRevision).mockResolvedValue(undefined);
    jest.mocked(softDeleteKi).mockImplementation(async (_, { kiId }) => ({
      id: kiId,
      deletedRelationshipIds: [],
    }));
  });

  it('applies the proposed change: the winner takes the proposed text and the other is tombstoned', async () => {
    const context = stepContext({ content: ['Plan is Pro, ', 'up from Basic.'] });

    const { output } = await definition().handler(context);

    expect(output).toEqual({ kept_id: 'f-new', tombstoned_ids: ['f-old'] });
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({
        id: 'f-new',
        content: 'Plan is Pro, up from Basic.',
        attributes: expect.objectContaining({
          'memory.edited_by': mockKiWriter.uri,
          'memory.edited_at': expect.any(String),
        }),
      }),
    ]);
    expect(deletedIds()).toEqual(['f-old']);
  });

  it('keeps keep_id as written and tombstones the others', async () => {
    const context = stepContext({ content: ['Plan is Pro, up from Basic.'], keep_id: 'f-old' });

    const { output } = await definition().handler(context);

    expect(output).toEqual({ kept_id: 'f-old', tombstoned_ids: ['f-new'] });
    expect(writtenDocuments()).toEqual([
      expect.objectContaining({ id: 'f-old', content: 'Fact f-old.' }),
    ]);
    expect(deletedIds()).toEqual(['f-new']);
  });

  it('fails when an item changed after the change was proposed', async () => {
    stored.set('f-old', fact('f-old', { content: 'Plan is Basic.' }));

    await expect(definition().handler(stepContext())).rejects.toMatchObject({
      type: 'NonRetryableError',
      retryable: false,
      message:
        'The review item was not resolved: one of its items changed after the change was proposed',
    });
    expect(putKiRevision).not.toHaveBeenCalled();
    expect(softDeleteKi).not.toHaveBeenCalled();
  });

  it('fails when keep_id names none of the items', async () => {
    await expect(definition().handler(stepContext({ keep_id: 'f-other' }))).rejects.toMatchObject({
      type: 'NonRetryableError',
      retryable: false,
      message: 'The review item was not resolved: keep_id must name one of its items',
    });
  });

  it('fails without the privilege to write KIs', async () => {
    await expect(definition({ canWrite: false }).handler(stepContext())).rejects.toThrow(
      ExecutionError
    );
    expect(putKiRevision).not.toHaveBeenCalled();
  });

  it('fails while dreaming is unavailable', async () => {
    await expect(
      definition({ dreamingAvailable: false }).handler(stepContext())
    ).rejects.toMatchObject({ type: 'FeatureDisabledError' });
  });
});
