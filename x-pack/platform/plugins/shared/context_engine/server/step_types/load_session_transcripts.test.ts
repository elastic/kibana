/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../dreaming/load_session_transcripts');

import { DEFAULT_TRANSCRIPTS_BATCH_TOKENS } from '../../common/step_types/dreaming_memory';
import type { AiIndexService } from '../ai_indices/service';
import { loadSessionTranscripts } from '../dreaming/load_session_transcripts';
import type { SessionEventsService } from '../session_events/types';
import type { SessionMemoryService } from '../session_memory/types';
import { getLoadSessionTranscriptsStepDefinition } from './load_session_transcripts';
import { createMockStepContext } from './test_utils';

const turns = [{ session_id: 's', turn_id: 't' }];
const input = { ai_index_id: 'support', turns };

describe('loadSessionTranscripts step', () => {
  const sessionEvents = {} as SessionEventsService;
  let canRead: boolean;
  let memoryEnabled: boolean;

  const run = (stepInput: Record<string, unknown> = input) =>
    getLoadSessionTranscriptsStepDefinition({
      getAiIndexService: () =>
        ({ get: jest.fn().mockResolvedValue({ id: 'support' }) }) as unknown as AiIndexService,
      isContextEngineEnabled: async () => true,
      isMemoryEnabled: async () => memoryEnabled,
      checkReadPrivilege: async () => canRead,
      getSessionMemoryService: async () => ({}) as SessionMemoryService,
      getSessionEventsService: async () => sessionEvents,
    }).handler(createMockStepContext({ input: stepInput, esClient: {}, spaceId: 'team-a' }));

  beforeEach(() => {
    jest.clearAllMocks();
    canRead = true;
    memoryEnabled = true;
    jest.mocked(loadSessionTranscripts).mockResolvedValue([]);
  });

  it('loads the turns of the batch in the space, with the default batch budget', async () => {
    await run();

    expect(loadSessionTranscripts).toHaveBeenCalledWith({
      sessionEvents,
      spaceId: 'team-a',
      aiIndexId: 'support',
      turns,
      batchTokens: DEFAULT_TRANSCRIPTS_BATCH_TOKENS,
    });
  });

  it('returns the id, update time and permissions of each transcript apart from its text', async () => {
    const permissions = { kibana: { privileges: [{ space: 'team-a' }] } };
    const memory = {
      id: 'session:s/t',
      type: 'session.turn',
      title: 'A round',
      content: 'User: hello',
      updated_at: '2026-11-12T08:00:00.000Z',
      attributes: { 'session.id': 's' },
      permissions,
    };
    jest.mocked(loadSessionTranscripts).mockResolvedValue([memory]);

    await expect(run()).resolves.toEqual({
      output: {
        memories: [memory],
        memory_refs: [
          { id: 'session:s/t', updated_at: '2026-11-12T08:00:00.000Z', permissions },
        ],
      },
    });
  });

  it('uses the batch budget it is given', async () => {
    await run({ ...input, batch_tokens: 200 });

    expect(loadSessionTranscripts).toHaveBeenCalledWith(
      expect.objectContaining({ batchTokens: 200 })
    );
  });

  it('loads nothing while memory is off', async () => {
    memoryEnabled = false;

    await expect(run()).resolves.toEqual({ output: { memories: [], memory_refs: [] } });
    expect(loadSessionTranscripts).not.toHaveBeenCalled();
  });

  it('fails without the read privilege', async () => {
    canRead = false;

    await expect(run()).rejects.toThrow('Insufficient privileges');
  });
});
