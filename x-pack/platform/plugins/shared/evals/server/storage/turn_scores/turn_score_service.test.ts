/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { AnyIDataStreamClient } from '@kbn/data-streams';
import type { IngestScoresRequestBody } from '@kbn/evals-common';
import { EvaluationIndices } from '@kbn/evals-common';
import { TurnScoreService } from './turn_score_service';
import { turnScoresDataStreamDefinition } from './turn_scores_data_stream';
import { evaluationsDataStreamDefinition } from '../scores/scores_index_template';

const buildRequest = (): IngestScoresRequestBody => ({
  experiment_id: 'exp-1',
  task_model: { id: 'task-model' },
  evaluator_model: { id: 'judge-model' },
  metadata: { execution_id: 'exec-1', suite_id: 'suite-1', total_repetitions: 1, hostname: 'h' },
  scores: [],
  turn_scores: ['t1', 't2'].map((turnId, index) => ({
    example: { id: 'example-1', index: 0, dataset: { id: 'dataset-1', name: 'Dataset 1' } },
    task: { repetition_index: 0 },
    conversation: { key: 'default' },
    turn: { id: turnId, index, trace_ids: [] },
    evaluator: { name: 'groundedness (per turn)', score: index, kind: 'llm' as const },
  })),
});

const setup = () => {
  const create = jest.fn();
  const initializeClient = jest
    .fn()
    .mockResolvedValue({ create, search: jest.fn() } as unknown as AnyIDataStreamClient);
  const service = new TurnScoreService(loggingSystemMock.createLogger(), {
    initializeClient,
  } as unknown as DataStreamsStart);
  return { service, create, initializeClient };
};

describe('TurnScoreService', () => {
  it('writes each turn score with its turn and a turn-scoped id', async () => {
    const { service, create, initializeClient } = setup();
    create.mockResolvedValue({ items: [{ create: { status: 201 } }, { create: { status: 201 } }] });

    const result = await service.write(buildRequest(), ['default'], { waitForRefresh: false });

    expect(initializeClient).toHaveBeenCalledWith(EvaluationIndices.TURN_SCORES);
    expect(result).toEqual({ ingested: 2, conflicted: 0, failed: [] });
    const [{ documents, refresh }] = create.mock.calls[0];
    expect(refresh).toBe(false);
    expect(documents.map(({ _id }: { _id: string }) => _id)).toEqual([
      'exp-1-suite-1-task-model-dataset-1-example-1-groundedness (per turn)-0-default-t1',
      'exp-1-suite-1-task-model-dataset-1-example-1-groundedness (per turn)-0-default-t2',
    ]);
    expect(documents[1]).toMatchObject({
      conversation: { key: 'default' },
      turn: { id: 't2', index: 1 },
      task: { repetition_index: 0, model: { id: 'task-model' } },
      evaluator: { name: 'groundedness (per turn)', score: 1, model: { id: 'judge-model' } },
    });
  });

  it('escapes the separator the data stream reserves in id parts', async () => {
    const { service, create } = setup();
    create.mockResolvedValue({ items: [{ create: { status: 201 } }, { create: { status: 201 } }] });

    await service.write({ ...buildRequest(), task_model: { id: 'conn::1' } }, ['default']);

    const [{ documents }] = create.mock.calls[0];
    expect(documents[0]._id).toBe(
      'exp-1-suite-1-conn%3A%3A1-dataset-1-example-1-groundedness (per turn)-0-default-t1'
    );
  });

  it('skips the write when the request has no turn scores', async () => {
    const { service, create } = setup();
    expect(await service.write({ ...buildRequest(), turn_scores: undefined }, ['default'])).toEqual(
      { ingested: 0, conflicted: 0, failed: [] }
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('keeps turn scores hidden and as long as example scores', () => {
    expect(turnScoresDataStreamDefinition).toMatchObject({
      name: EvaluationIndices.TURN_SCORES,
      hidden: true,
      template: {
        lifecycle: {
          data_retention: evaluationsDataStreamDefinition.template.lifecycle?.data_retention,
        },
      },
    });
  });
});
