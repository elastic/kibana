/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { AiIndexService } from '../ai_indices/service';
import type { SessionEventsService } from '../session_events/types';
import type { SessionMemoryService } from '../session_memory/types';
import { getLoadSessionMemoriesStepDefinition } from './load_session_memories';
import { createMockStepContext } from './test_utils';

const input = { ai_index_id: 'support', ids: ['session-memory:memory-1', 'memory-2'] };
const memory = {
  id: 'memory-1',
  sessionId: 'session-1',
  userId: 'jdoe',
  aiIndexIds: ['support'],
  content: 'Priya prefers aisle seats.\nShe said so twice.',
  attributes: { source: 'chat' },
  revisedAt: '2026-11-11T12:30:00.000Z',
};

describe('loadSessionMemories step', () => {
  let get: jest.Mock;
  let readByIds: jest.Mock;
  let canRead: boolean;
  let memoryEnabled: boolean;

  const run = (stepInput: Record<string, unknown> = input) =>
    getLoadSessionMemoriesStepDefinition({
      getAiIndexService: () => ({ get }) as unknown as AiIndexService,
      isContextEngineEnabled: async () => true,
      isMemoryEnabled: async () => memoryEnabled,
      checkReadPrivilege: async () => canRead,
      getSessionMemoryService: async () => ({ readByIds }) as unknown as SessionMemoryService,
      getSessionEventsService: async () => ({}) as SessionEventsService,
    }).handler(createMockStepContext({ input: stepInput, esClient: {}, spaceId: 'team-a' }));

  beforeEach(() => {
    canRead = true;
    memoryEnabled = true;
    get = jest.fn().mockResolvedValue({ id: 'support' });
    readByIds = jest.fn().mockResolvedValue([memory]);
  });

  it('loads the memories of the batch in the space, shaped as dreaming memories visible in it', async () => {
    await expect(run()).resolves.toEqual({
      output: {
        memories: [
          {
            id: 'session-memory:memory-1',
            type: 'memory.session',
            title: 'Priya prefers aisle seats.',
            content: memory.content,
            updated_at: memory.revisedAt,
            attributes: { source: 'chat', 'session.id': 'session-1' },
            permissions: { kibana: { privileges: [{ space: 'team-a' }] } },
          },
        ],
      },
    });
    expect(readByIds).toHaveBeenCalledWith({
      space: 'team-a',
      aiIndexId: 'support',
      ids: ['memory-1', 'memory-2'],
    });
  });

  it('cuts a long first line short in the title', async () => {
    readByIds.mockResolvedValue([{ ...memory, content: 'x'.repeat(300) }]);

    const result = await run();

    expect(result.output?.memories[0].title).toBe(`${'x'.repeat(120)} […]`);
  });

  it('loads nothing while memory is off', async () => {
    memoryEnabled = false;

    await expect(run()).resolves.toEqual({ output: { memories: [] } });
    expect(readByIds).not.toHaveBeenCalled();
  });

  it('fails without the Context Engine read privilege, or for an AI index that is gone', async () => {
    canRead = false;
    await expect(run()).rejects.toThrow('Insufficient privileges to read AI indices');
    expect(readByIds).not.toHaveBeenCalled();

    canRead = true;
    get.mockRejectedValue(new AiIndexNotFoundError('support'));
    await expect(run()).rejects.toThrow("AI index 'support' not found");
    expect(readByIds).not.toHaveBeenCalled();
  });
});
