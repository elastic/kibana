/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../dreaming/session_transcripts');

import { DEFAULT_SESSION_TRANSCRIPTS_READ_SIZE } from '../../common/step_types/read_session_transcripts';
import { DEFAULT_TRANSCRIPTS_READ_TOKENS } from '../../common/step_types/dreaming_memory';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { AiIndexService } from '../ai_indices/service';
import { readSessionTranscripts } from '../dreaming/session_transcripts';
import type { SessionEventsService } from '../session_events/types';
import type { SessionMemoryService } from '../session_memory/types';
import { getReadSessionTranscriptsStepDefinition } from './read_session_transcripts';
import { createMockStepContext } from './test_utils';

const NOW = new Date('2026-11-11T13:20:00.000Z');
const input = { ai_index_id: 'support', since: '2026-11-11T12:00:00.000Z' };
const read = { memories: [], resume_from: '2026-11-11T13:15:00.000Z', skipped: 0 };
const { memories: _memories, ...readOutput } = read;

describe('readSessionTranscripts step', () => {
  const sessionEvents = {} as SessionEventsService;
  let get: jest.Mock;
  let canRead: boolean;
  let memoryEnabled: boolean;

  const run = (stepInput: Record<string, unknown> = input) =>
    getReadSessionTranscriptsStepDefinition(
      {
        getAiIndexService: () => ({ get }) as unknown as AiIndexService,
        isContextEngineEnabled: async () => true,
        isMemoryEnabled: async () => memoryEnabled,
        checkReadPrivilege: async () => canRead,
        getSessionMemoryService: async () => ({}) as SessionMemoryService,
        getSessionEventsService: async () => sessionEvents,
      },
      { getCurrentDate: () => NOW }
    ).handler(createMockStepContext({ input: stepInput, esClient: {}, spaceId: 'team-a' }));

  beforeEach(() => {
    jest.clearAllMocks();
    canRead = true;
    memoryEnabled = true;
    get = jest.fn().mockResolvedValue({ id: 'support' });
    jest.mocked(readSessionTranscripts).mockResolvedValue(read);
  });

  it('reads the session events of the AI index in the space, up to the settle time', async () => {
    await expect(run({ ...input, after: '["s","e"]', size: 20 })).resolves.toEqual({
      output: { ...readOutput, turns: 0, batches: [] },
    });
    expect(readSessionTranscripts).toHaveBeenCalledWith({
      sessionEvents,
      spaceId: 'team-a',
      aiIndexId: 'support',
      since: input.since,
      after: '["s","e"]',
      until: '2026-11-11T13:15:00.000Z',
      size: 20,
      maxTokens: DEFAULT_TRANSCRIPTS_READ_TOKENS,
    });
  });

  it('reads from since without an after, a default size, and takes the settle time it is given', async () => {
    await run({ ...input, settle_minutes: 1 });

    expect(readSessionTranscripts).toHaveBeenCalledWith(
      expect.objectContaining({
        until: new Date(NOW.getTime() - 60 * 1000).toISOString(),
        size: DEFAULT_SESSION_TRANSCRIPTS_READ_SIZE,
      })
    );
    expect(jest.mocked(readSessionTranscripts).mock.calls[0][0]).not.toHaveProperty('after');
  });

  it('batches the turns it read by session, up to the batch budget', async () => {
    const turn = (id: string, session: string) => ({
      id,
      type: 'session.turn',
      title: '',
      content: 'x'.repeat(400),
      updated_at: '2026-11-11T13:00:00.000Z',
      attributes: { 'session.id': session, 'session.turn_id': id },
      permissions: { kibana: { privileges: [{ space: 'team-a' }] } },
    });
    jest.mocked(readSessionTranscripts).mockResolvedValue({
      ...read,
      memories: [turn('a1', 'a'), turn('b1', 'b'), turn('a2', 'a')],
    });

    const result = await run({ ...input, max_tokens: 10_000, batch_tokens: 200 });

    expect(result.output?.turns).toBe(3);
    expect(
      result.output?.batches.map((batch) =>
        batch.map(({ session_id: session, turn_id: id }) => `${session}/${id}`)
      )
    ).toEqual([['a/a1', 'a/a2'], ['b/b1']]);
  });

  it('reads again with half the tokens while the read makes more batches than a parallel step runs', async () => {
    const turn = (id: string) => ({
      id,
      type: 'session.turn',
      title: '',
      content: 'x'.repeat(40),
      updated_at: '2026-11-11T13:00:00.000Z',
      attributes: { 'session.id': id, 'session.turn_id': id },
      permissions: { kibana: { privileges: [{ space: 'team-a' }] } },
    });
    const turns = (count: number) => Array.from({ length: count }, (_, index) => turn(`t${index}`));
    jest
      .mocked(readSessionTranscripts)
      .mockResolvedValueOnce({ ...read, resume_from: 'end-of-window', memories: turns(101) })
      .mockResolvedValueOnce({ ...read, resume_from: 'after-turn-50', memories: turns(50) });

    const result = await run({ ...input, max_tokens: 1100, batch_tokens: 12 });

    expect(result.output?.batches).toHaveLength(50);
    expect(result.output?.resume_from).toBe('after-turn-50');
    expect(
      jest.mocked(readSessionTranscripts).mock.calls.map(([{ maxTokens }]) => maxTokens)
    ).toEqual([1100, 550]);
  });

  it('rejects a budget that cannot fit the batches of one read before it reads anything', async () => {
    await expect(run({ ...input, max_tokens: 5_000_000, batch_tokens: 1000 })).rejects.toThrow(
      /more than 100 batches/
    );
    expect(readSessionTranscripts).not.toHaveBeenCalled();
  });

  it('marks a rejected budget as not retryable', async () => {
    await expect(
      run({ ...input, max_tokens: 5_000_000, batch_tokens: 1000 })
    ).rejects.toMatchObject({ type: 'ValidationError', retryable: false });
  });

  it('reads nothing, keeping the cursor, while memory is off', async () => {
    memoryEnabled = false;

    await expect(run()).resolves.toEqual({
      output: { turns: 0, batches: [], resume_from: input.since, skipped: 0 },
    });
    expect(readSessionTranscripts).not.toHaveBeenCalled();
  });

  it('fails without the Context Engine read privilege, or for an AI index that is gone', async () => {
    canRead = false;
    await expect(run()).rejects.toThrow('Insufficient privileges to read AI indices');

    canRead = true;
    get.mockRejectedValue(new AiIndexNotFoundError('support'));
    await expect(run()).rejects.toThrow("AI index 'support' not found");
    expect(readSessionTranscripts).not.toHaveBeenCalled();
  });
});
