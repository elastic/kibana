/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { AnyIDataStreamClient } from '@kbn/data-streams';
import type { IngestScoresRequestBody, Transcript } from '@kbn/evals-common';
import { EvaluationIndices } from '@kbn/evals-common';
import { TranscriptService, computeTranscriptDocumentId } from './transcript_service';
import { transcriptsDataStreamDefinition } from './transcripts_data_stream';

const transcript: Transcript = {
  conversations: [
    {
      id: 'default',
      turns: [
        {
          id: 't1',
          index: 0,
          conversation_id: 'default',
          message: 'hi',
          reply: 'hello',
          trace_ids: ['0af7651916cd43dd8448eb211c80319c'],
          status: 'completed',
        },
        {
          id: 't2',
          index: 1,
          conversation_id: 'default',
          message: 'again',
          trace_ids: [],
          status: 'failed',
        },
      ],
    },
  ],
  failure: { phase: 'agent_call', message: 'boom', turn_id: 't2' },
};

const buildRequest = (transcripts: Transcript[]): IngestScoresRequestBody => ({
  experiment_id: 'exp-1',
  task_model: { id: 'task-model' },
  evaluator_model: { id: 'eval-model' },
  metadata: { execution_id: 'exec-1', suite_id: 'suite-1', total_repetitions: 1, hostname: 'h' },
  scores: [],
  transcripts: transcripts.map((item, index) => ({
    example: { id: `example-${index}`, index, dataset: { id: 'dataset-1', name: 'Dataset 1' } },
    task: { repetition_index: 0, trace_id: 'task-trace' },
    transcript: item,
  })),
});

const setup = (maxBytes?: number) => {
  const create = jest.fn();
  const initializeClient = jest
    .fn()
    .mockResolvedValue({ create, search: jest.fn() } as unknown as AnyIDataStreamClient);
  const service = new TranscriptService(
    loggingSystemMock.createLogger(),
    { initializeClient } as unknown as DataStreamsStart,
    maxBytes
  );
  return { service, create, initializeClient };
};

describe('TranscriptService', () => {
  it('writes one document per example repetition with stats', async () => {
    const { service, create, initializeClient } = setup();
    create.mockResolvedValue({ items: [{ create: { status: 201 } }] });

    const result = await service.write(buildRequest([transcript]), ['default']);

    expect(initializeClient).toHaveBeenCalledWith(EvaluationIndices.TRANSCRIPTS);
    expect(result).toEqual({ ingested: 1, conflicted: 0, failed: [] });
    const [{ documents, refresh }] = create.mock.calls[0];
    expect(refresh).toBe('wait_for');
    expect(documents[0]).toMatchObject({
      _id: expect.stringMatching(/^[0-9a-f]{64}$/),
      experiment_id: 'exp-1',
      space_ids: ['default'],
      example: { id: 'example-0', dataset: { id: 'dataset-1' } },
      task: { repetition_index: 0, trace_id: 'task-trace', model: { id: 'task-model' } },
      transcript,
      stats: {
        conversation_count: 1,
        turn_count: 2,
        failed_turn_count: 1,
        failure_phase: 'agent_call',
        truncated: false,
      },
    });
  });

  describe('computeTranscriptDocumentId', () => {
    const idFor = ({ datasetId = 'd', exampleId = 'e' } = {}) =>
      computeTranscriptDocumentId({
        experiment_id: 'exp-1',
        metadata: { total_repetitions: 1 },
        example: { id: exampleId, index: 0, dataset: { id: datasetId, name: 'D' } },
        task: { repetition_index: 2, model: { id: 'm' } },
      });

    it('is a stable, fixed-length id', () => {
      expect(idFor()).toMatch(/^[0-9a-f]{64}$/);
      expect(idFor()).toBe(idFor());
    });

    it('gives different examples different ids even when their parts join the same', () => {
      expect(idFor({ datasetId: 'd-a', exampleId: 'b' })).not.toBe(
        idFor({ datasetId: 'd', exampleId: 'a-b' })
      );
    });

    it('stays within the 512-byte id limit for long example ids', () => {
      expect(idFor({ exampleId: 'x'.repeat(1024) })).toHaveLength(64);
    });
  });

  it('counts already written transcripts as conflicted', async () => {
    const { service, create } = setup();
    create.mockResolvedValue({ items: [{ create: { status: 409 } }] });

    expect(await service.write(buildRequest([transcript]), ['default'])).toEqual({
      ingested: 0,
      conflicted: 1,
      failed: [],
    });
  });

  it('rejects transcripts over the size limit without writing them', async () => {
    const { service, create } = setup(200);
    create.mockResolvedValue({ items: [] });

    const result = await service.write(buildRequest([transcript]), ['default']);

    expect(create).not.toHaveBeenCalled();
    expect(result.failed).toEqual([
      expect.objectContaining({ index: 0, status: 400, reason: expect.stringContaining('limit') }),
    ]);
  });

  it('reports write failures against the original transcript index', async () => {
    const huge: Transcript = {
      conversations: Array.from({ length: 50 }, (_, index) => ({ id: `c${index}`, turns: [] })),
    };
    const { service, create } = setup(1_000);
    create.mockResolvedValue({
      items: [{ create: { status: 400, error: { type: 'mapper_parsing_exception' } } }],
    });

    const result = await service.write(buildRequest([huge, transcript]), ['default']);

    expect(result.failed.map(({ index }) => index)).toEqual([0, 1]);
  });

  it('skips the write when the request has no transcripts', async () => {
    const { service, create } = setup();
    expect(await service.write(buildRequest([]), ['default'])).toEqual({
      ingested: 0,
      conflicted: 0,
      failed: [],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps transcripts hidden and as long as scores', () => {
    expect(transcriptsDataStreamDefinition).toMatchObject({
      name: EvaluationIndices.TRANSCRIPTS,
      hidden: true,
      template: { lifecycle: { data_retention: '90d' } },
    });
  });
});
