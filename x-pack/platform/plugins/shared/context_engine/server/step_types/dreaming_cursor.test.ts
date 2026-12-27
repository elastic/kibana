/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ExecutionError } from '@kbn/workflows/server';
import { setDreamingCursorInputSchema } from '../../common/step_types/dreaming_cursor';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import { encodeAfter } from '../dreaming/session_transcripts';
import type { AiIndexService } from '../ai_indices/service';
import {
  clampCursor,
  getGetDreamingCursorStepDefinition,
  getSetDreamingCursorStepDefinition,
} from './dreaming_cursor';
import { createMockStepContext, mockKiStepTelemetry } from './test_utils';

const dependencies = ({
  service,
  dreamingAvailable = true,
  canWrite = true,
}: {
  service: Partial<AiIndexService>;
  dreamingAvailable?: boolean;
  canWrite?: boolean;
}) => ({
  getAiIndexService: () => service as AiIndexService,
  isDreamingAvailable: async () => dreamingAvailable,
  checkWritePrivilege: async () => canWrite,
  logger: mockKiStepTelemetry().logger,
});

describe('clampCursor', () => {
  const now = new Date('2026-06-30T00:00:00.000Z');

  it('keeps a cursor inside the window', () => {
    const cursor = { from: '2026-06-29T00:00:00.000Z', after: 'memory-9' };

    expect(clampCursor({ cursor, now, maxHours: 48 })).toEqual(cursor);
  });

  it('moves a cursor older than the window to its edge and drops its tie-breaker', () => {
    expect(
      clampCursor({
        cursor: { from: '2026-06-01T00:00:00.000Z', after: 'memory-9' },
        now,
        maxHours: 24,
      })
    ).toEqual({ from: '2026-06-29T00:00:00.000Z' });
  });

  it('keeps any cursor without a window', () => {
    const cursor = { from: '2020-01-01T00:00:00.000Z' };

    expect(clampCursor({ cursor, now })).toEqual(cursor);
  });
});

describe('getGetDreamingCursorStepDefinition', () => {
  const run = (service: Partial<AiIndexService>, options = {}, input = {}) =>
    getGetDreamingCursorStepDefinition(dependencies({ service, ...options })).handler(
      createMockStepContext({
        input: { ai_index_id: 'support', source: 'memories', ...input },
        esClient: {},
      })
    );

  it('reports that no cursor was saved yet', async () => {
    const getDreamingCursor = jest.fn().mockResolvedValue(undefined);

    await expect(run({ getDreamingCursor })).resolves.toEqual({ output: { found: false } });
    expect(getDreamingCursor).toHaveBeenCalledWith('support', 'default', 'memories');
  });

  it('returns the saved cursor', async () => {
    const getDreamingCursor = jest.fn().mockResolvedValue({
      from: new Date().toISOString(),
      after: 'memory-9',
      date_saved: new Date().toISOString(),
    });

    const { output } = await run({ getDreamingCursor }, {}, { source: 'transcripts' });

    expect(output).toEqual({ found: true, from: expect.any(String), after: 'memory-9' });
    expect(getDreamingCursor).toHaveBeenCalledWith('support', 'default', 'transcripts');
  });

  it('moves a cursor older than max_hours forward', async () => {
    const getDreamingCursor = jest.fn().mockResolvedValue({
      from: '2020-01-01T00:00:00.000Z',
      after: 'memory-9',
      date_saved: '2020-01-01T00:00:00.000Z',
    });

    const { output } = await run({ getDreamingCursor }, {}, { max_hours: 24 });

    expect(output).toEqual({ found: true, from: expect.not.stringMatching(/^2020/) });
    expect(output).not.toHaveProperty('after');
  });

  it('fails when the AI index does not exist', async () => {
    const getDreamingCursor = jest.fn().mockRejectedValue(new AiIndexNotFoundError('support'));

    const thrown = await run({ getDreamingCursor }).catch((error) => error);

    expect(thrown).toBeInstanceOf(ExecutionError);
    expect(thrown.message).toContain("AI index 'support' not found");
  });

  it('fails while dreaming is unavailable, without reading', async () => {
    const getDreamingCursor = jest.fn();

    await expect(run({ getDreamingCursor }, { dreamingAvailable: false })).rejects.toBeInstanceOf(
      ExecutionError
    );
    expect(getDreamingCursor).not.toHaveBeenCalled();
  });
});

describe('getSetDreamingCursorStepDefinition', () => {
  const run = (service: Partial<AiIndexService>, options = {}, input = {}) =>
    getSetDreamingCursorStepDefinition(dependencies({ service, ...options })).handler(
      createMockStepContext({
        input: {
          ai_index_id: 'support',
          source: 'memories',
          from: '2026-06-29T10:00:00.000Z',
          after: 'memory-9',
          ...input,
        },
        esClient: {},
      })
    );

  it('saves the cursor of the source', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);

    const { output } = await run({ setDreamingCursor });

    expect(setDreamingCursor).toHaveBeenCalledWith('support', 'default', 'memories', {
      from: '2026-06-29T10:00:00.000Z',
      after: 'memory-9',
    });
    expect(output).toEqual({ from: '2026-06-29T10:00:00.000Z', after: 'memory-9' });
  });

  it('saves a time in another format as an ISO 8601 time', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);

    const { output } = await run(
      { setDreamingCursor },
      {},
      { from: 'Mon Nov 09 2026 12:00:00 GMT+0000 (Coordinated Universal Time)' }
    );

    expect(setDreamingCursor).toHaveBeenCalledWith('support', 'default', 'memories', {
      from: '2026-11-09T12:00:00.000Z',
      after: 'memory-9',
    });
    expect(output).toEqual({ from: '2026-11-09T12:00:00.000Z', after: 'memory-9' });
  });

  it('takes a tie-breaker only as long as the reader of its source takes back', () => {
    const parse = (source: string, length: number) =>
      setDreamingCursorInputSchema.safeParse({
        ai_index_id: 'support',
        source,
        from: '2026-06-29T10:00:00.000Z',
        after: 'a'.repeat(length),
      }).success;

    expect(parse('memories', 512)).toBe(true);
    expect(parse('memories', 513)).toBe(false);
    expect(parse('transcripts', 2048)).toBe(true);
    expect(parse('transcripts', 2049)).toBe(false);
  });

  it('takes any tie-breaker the transcript reader can return', () => {
    const after = JSON.stringify(['s'.repeat(256), 'e'.repeat(256)]);

    expect(
      setDreamingCursorInputSchema.safeParse({
        ai_index_id: 'support',
        source: 'transcripts',
        from: '2026-06-29T10:00:00.000Z',
        after,
      }).success
    ).toBe(true);
  });

  it('saves a transcript tie-breaker the reader can decode', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);
    const after = encodeAfter({ sessionId: 's-1', seq: 1, eventId: 'e-1' });

    await run({ setDreamingCursor }, {}, { source: 'transcripts', after });

    expect(setDreamingCursor).toHaveBeenCalledWith('support', 'default', 'transcripts', {
      from: '2026-06-29T10:00:00.000Z',
      after,
    });
  });

  it('rejects a transcript tie-breaker the reader cannot decode, without saving', async () => {
    const setDreamingCursor = jest.fn();

    await expect(
      run({ setDreamingCursor }, {}, { source: 'transcripts', after: 'evt-9' })
    ).rejects.toMatchObject({ type: 'ValidationError', retryable: false });
    expect(setDreamingCursor).not.toHaveBeenCalled();
  });

  it('leaves the tie-breaker of a memory cursor as it is', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);

    await run({ setDreamingCursor }, {}, { source: 'memories', after: 'memory-9' });

    expect(setDreamingCursor).toHaveBeenCalledWith('support', 'default', 'memories', {
      from: '2026-06-29T10:00:00.000Z',
      after: 'memory-9',
    });
  });

  it('rejects a time in the future, without saving', async () => {
    const setDreamingCursor = jest.fn();

    await expect(
      run({ setDreamingCursor }, {}, { from: new Date(Date.now() + 3_600_000).toISOString() })
    ).rejects.toMatchObject({ type: 'ValidationError', retryable: false });
    expect(setDreamingCursor).not.toHaveBeenCalled();
  });

  it('takes a time a little ahead of its clock', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);

    await run({ setDreamingCursor }, {}, { from: new Date(Date.now() + 60_000).toISOString() });

    expect(setDreamingCursor).toHaveBeenCalled();
  });

  it('returns the cursor that was kept when the one given was behind it', async () => {
    const kept = { from: '2026-07-01T00:00:00.000Z', after: 'memory-99' };
    const setDreamingCursor = jest.fn().mockResolvedValue(kept);

    const { output } = await run({ setDreamingCursor });

    expect(output).toEqual(kept);
  });

  it('does not save from a test run', async () => {
    const setDreamingCursor = jest.fn();
    const context = createMockStepContext({
      input: {
        ai_index_id: 'support',
        source: 'memories',
        from: '2026-06-29T10:00:00.000Z',
        after: 'memory-9',
      },
      esClient: {},
    });
    jest.mocked(context.contextManager.getContext).mockReturnValue({
      ...context.contextManager.getContext(),
      execution: { id: 'exec-1', isTestRun: true, startedAt: new Date(), url: '' },
    });

    const { output } = await getSetDreamingCursorStepDefinition(
      dependencies({ service: { setDreamingCursor } })
    ).handler(context);

    expect(setDreamingCursor).not.toHaveBeenCalled();
    expect(output).toEqual({ from: '2026-06-29T10:00:00.000Z', after: 'memory-9' });
  });

  it('omits an empty tie-breaker from the output', async () => {
    const setDreamingCursor = jest.fn().mockResolvedValue(undefined);

    const { output } = await run({ setDreamingCursor }, {}, { after: '' });

    expect(output).toEqual({ from: '2026-06-29T10:00:00.000Z' });
  });

  it('rejects a time it cannot parse, without saving', async () => {
    const setDreamingCursor = jest.fn();

    await expect(run({ setDreamingCursor }, {}, { from: 'yesterday' })).rejects.toBeInstanceOf(
      ExecutionError
    );
    expect(setDreamingCursor).not.toHaveBeenCalled();
  });

  it.each([
    ['dreaming is unavailable', { dreamingAvailable: false }],
    ['the user cannot write KIs', { canWrite: false }],
  ])('fails without saving while %s', async (_, options) => {
    const setDreamingCursor = jest.fn();

    await expect(run({ setDreamingCursor }, options)).rejects.toBeInstanceOf(ExecutionError);
    expect(setDreamingCursor).not.toHaveBeenCalled();
  });

  it('fails when the AI index does not exist', async () => {
    const setDreamingCursor = jest.fn().mockRejectedValue(new AiIndexNotFoundError('support'));

    await expect(run({ setDreamingCursor })).rejects.toBeInstanceOf(ExecutionError);
  });
});
