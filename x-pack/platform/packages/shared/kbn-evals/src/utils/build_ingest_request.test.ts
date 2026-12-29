/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SomeDevLog } from '@kbn/some-dev-log';
import { ModelFamily, ModelProvider } from '@kbn/inference-common';
import type { EvaluationCompleteEvent, DatasetRunResult } from '../types';
import { buildIngestRequest } from './build_ingest_request';

const createLog = (): jest.Mocked<Pick<SomeDevLog, 'warning'>> => ({
  warning: jest.fn(),
});

const taskModel = {
  id: 'gpt-4',
  family: ModelFamily.GPT,
  provider: ModelProvider.OpenAI,
};

const evaluatorModel = {
  id: 'claude-3',
  family: ModelFamily.Claude,
  provider: ModelProvider.Anthropic,
};

const createEvent = (
  overrides: Partial<EvaluationCompleteEvent> = {}
): EvaluationCompleteEvent => ({
  experimentId: 'exp-1',
  experimentName: 'test-experiment',
  datasetId: 'dataset-1',
  datasetName: 'Dataset 1',
  taskRun: {
    exampleIndex: 0,
    repetition: 0,
    input: { question: 'What is this?' },
    expected: null,
    metadata: null,
    output: { answer: 'A test' },
    traceId: 'trace-task-1',
  },
  evaluationRun: {
    name: 'Correctness',
    result: {
      score: 0.9,
      label: 'pass',
      explanation: 'Looks good',
      metadata: { model: 'judge' },
    },
    experimentRunId: 'run-1',
    traceId: 'trace-eval-1',
    exampleId: 'example-1',
    direction: 'maximize',
  },
  exampleId: 'example-1',
  ...overrides,
});

describe('buildIngestRequest', () => {
  it('builds a single request for a single event source', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 2,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      suiteId: 'suite-a',
      buildkiteMetadata: { build_id: 'build-1', job_id: 'job-1' },
      source: { kind: 'event', event: createEvent() },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      experiment_id: 'exp-1',
      experiment_name: 'test-experiment',
      task_model: taskModel,
      evaluator_model: evaluatorModel,
      metadata: {
        execution_id: 'exp-1',
        suite_id: 'suite-a',
        total_repetitions: 2,
        hostname: 'host-a',
        git: {
          branch: 'main',
          commit_sha: 'abc123',
        },
        ci: {
          build_id: 'build-1',
          job_id: 'job-1',
        },
      },
    });
    expect(requests[0].scores).toHaveLength(1);
  });

  it('includes space_ids when provided and omits them otherwise', () => {
    const withSpaces = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      spaceIds: ['marketing', 'sales'],
      source: { kind: 'event', event: createEvent() },
    });
    expect(withSpaces[0].space_ids).toEqual(['marketing', 'sales']);

    const withoutSpaces = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: { kind: 'event', event: createEvent() },
    });
    expect(withoutSpaces[0].space_ids).toBeUndefined();
  });

  describe('per-evaluator model attribution', () => {
    const buildScores = (evaluationRun: Partial<EvaluationCompleteEvent['evaluationRun']>) =>
      buildIngestRequest({
        taskModel,
        evaluatorModel,
        repetitions: 1,
        hostName: 'host-a',
        gitMetadata: { branch: 'main', commitSha: 'abc123' },
        source: {
          kind: 'event',
          event: createEvent({
            evaluationRun: { ...createEvent().evaluationRun, ...evaluationRun },
          }),
        },
      })[0].scores;

    it('sends the judge model and a lowercased kind for llm evaluators', () => {
      const judgeModel = { id: 'claude-3', family: 'Claude', provider: 'Anthropic' };
      const scores = buildScores({ kind: 'LLM', model: judgeModel });

      expect(scores[0].evaluator).toMatchObject({ kind: 'llm', model: judgeModel });
    });

    it('sends kind code with no model for code evaluators, so ingest skips the fallback', () => {
      const scores = buildScores({ kind: 'CODE' });

      expect(scores[0].evaluator).toMatchObject({ kind: 'code' });
      expect(scores[0].evaluator.model).toBeUndefined();
    });

    it('omits both fields when the run reports no kind, leaving the top-level fallback', () => {
      const scores = buildScores({});

      expect(scores[0].evaluator.kind).toBeUndefined();
      expect(scores[0].evaluator.model).toBeUndefined();
      expect(
        buildIngestRequest({
          taskModel,
          evaluatorModel,
          repetitions: 1,
          hostName: 'host-a',
          gitMetadata: { branch: 'main', commitSha: 'abc123' },
          source: { kind: 'event', event: createEvent() },
        })[0].evaluator_model
      ).toEqual(evaluatorModel);
    });
  });

  it('includes the evaluator version', () => {
    const [request] = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: {
        kind: 'event',
        event: createEvent({
          evaluationRun: { ...createEvent().evaluationRun, version: '1.2.0' },
        }),
      },
    });

    expect(request.scores[0].evaluator.version).toBe('1.2.0');
  });

  it('includes example metadata when taskRun.metadata is a plain object', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: {
        kind: 'event',
        event: createEvent({
          taskRun: {
            ...createEvent().taskRun,
            metadata: { category: 'es-and-cases-creation' },
          },
        }),
      },
    });

    expect(requests[0].scores[0].example).toMatchObject({
      metadata: { category: 'es-and-cases-creation' },
    });
  });

  it('omits example metadata when taskRun.metadata is null', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: { kind: 'event', event: createEvent() },
    });

    expect(requests[0].scores[0].example).not.toHaveProperty('metadata');
  });

  it('maps evaluationRun.direction to evaluator.direction', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: {
        kind: 'event',
        event: createEvent({
          evaluationRun: {
            ...createEvent().evaluationRun,
            direction: 'minimize',
          },
        }),
      },
    });

    expect(requests[0].scores[0].evaluator).toMatchObject({
      name: 'Correctness',
      direction: 'minimize',
    });
  });

  it('persists direction: maximize for quality evaluators', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      source: { kind: 'event', event: createEvent() },
    });

    expect(requests[0].scores[0].evaluator.direction).toBe('maximize');
  });

  it('uses explicit executionId for metadata.execution_id when provided', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: 'main', commitSha: 'abc123' },
      executionId: 'suite-run-42',
      source: { kind: 'event', event: createEvent() },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].experiment_id).toBe('exp-1');
    expect(requests[0].metadata.execution_id).toBe('suite-run-42');
  });

  it('falls back metadata.execution_id to experiment_id when executionId is omitted', () => {
    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: null, commitSha: null },
      source: { kind: 'event', event: createEvent({ experimentId: 'standalone-exp' }) },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0].experiment_id).toBe('standalone-exp');
    expect(requests[0].metadata.execution_id).toBe('standalone-exp');
  });

  it('builds one request per experiment', () => {
    const experiments: DatasetRunResult[] = [
      {
        id: 'exp-1',
        experimentName: 'experiment-a',
        datasetId: 'dataset-1',
        datasetName: 'Dataset 1',
        runs: {
          'run-1': createEvent().taskRun,
        },
        evaluationRuns: [createEvent().evaluationRun],
      },
      {
        id: 'exp-2',
        experimentName: 'experiment-b',
        datasetId: 'dataset-2',
        datasetName: 'Dataset 2',
        runs: {
          'run-b': {
            ...createEvent().taskRun,
            exampleIndex: 1,
          },
        },
        evaluationRuns: [
          {
            ...createEvent().evaluationRun,
            experimentRunId: 'run-b',
            exampleId: 'example-2',
          },
        ],
      },
    ];

    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-b',
      gitMetadata: { branch: null, commitSha: null },
      source: { kind: 'experiments', experiments },
    });

    expect(requests).toHaveLength(2);
    expect(requests[0].experiment_id).toBe('exp-1');
    expect(requests[1].experiment_id).toBe('exp-2');
  });

  it('chunks scores into requests of at most 1000 items', () => {
    const evaluationRuns = Array.from({ length: 1001 }, (_, index) => ({
      ...createEvent().evaluationRun,
      experimentRunId: `run-${index}`,
      exampleId: `example-${index}`,
    }));

    const runs = Object.fromEntries(
      Array.from({ length: 1001 }, (_, index) => [
        `run-${index}`,
        {
          ...createEvent().taskRun,
          exampleIndex: index,
        },
      ])
    );

    const requests = buildIngestRequest({
      taskModel,
      evaluatorModel,
      repetitions: 3,
      hostName: 'host-c',
      gitMetadata: { branch: 'main', commitSha: 'sha' },
      source: {
        kind: 'experiments',
        experiments: [
          {
            id: 'exp-chunk',
            experimentName: 'chunk-experiment',
            datasetId: 'dataset-chunk',
            datasetName: 'Dataset Chunk',
            runs,
            evaluationRuns,
          },
        ],
      },
    });

    expect(requests).toHaveLength(2);
    expect(requests[0].scores).toHaveLength(1000);
    expect(requests[1].scores).toHaveLength(1);
  });

  it('skips scores and logs warning when model id is missing', () => {
    const log = createLog();
    const requests = buildIngestRequest({
      taskModel: { ...taskModel, id: '' },
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-d',
      gitMetadata: { branch: 'main', commitSha: 'sha' },
      log,
      source: {
        kind: 'experiments',
        experiments: [
          {
            id: 'exp-skip',
            experimentName: 'skip-experiment',
            datasetId: 'dataset-skip',
            datasetName: 'Dataset Skip',
            runs: {
              'run-1': createEvent().taskRun,
              'run-2': {
                ...createEvent().taskRun,
                exampleIndex: 1,
              },
            },
            evaluationRuns: [
              createEvent().evaluationRun,
              {
                ...createEvent().evaluationRun,
                experimentRunId: 'run-2',
                exampleId: 'example-2',
              },
            ],
          },
        ],
      },
    });

    expect(requests).toEqual([]);
    expect(log.warning).toHaveBeenCalledWith('Skipped 2 score(s) due to missing model id');
  });

  describe('multi-turn results', () => {
    const transcript = {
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
              trace_ids: ['trace-t1'],
              status: 'completed' as const,
            },
          ],
        },
      ],
    };
    const baseArgs = {
      taskModel,
      evaluatorModel,
      repetitions: 1,
      hostName: 'host-a',
      gitMetadata: { branch: null, commitSha: null },
    };
    const multiTurnEvent = createEvent({
      taskRun: { ...createEvent().taskRun, output: transcript },
      evaluationRun: {
        ...createEvent().evaluationRun,
        name: 'groundedness (per turn)',
        kind: 'LLM',
        result: { score: 0.5 },
        turnResults: [
          {
            conversationId: 'default',
            turnId: 't1',
            turnIndex: 0,
            traceIds: ['trace-t1'],
            result: { score: 0.5, explanation: 'partly grounded' },
            evaluatorTraceId: 'judge-t1',
          },
        ],
      },
    });

    it('omits the transcript from score documents and sends the turn scores', () => {
      const [request] = buildIngestRequest({
        ...baseArgs,
        source: { kind: 'event', event: multiTurnEvent },
      });

      expect(request.scores[0].task).toEqual({ repetition_index: 0, trace_id: 'trace-task-1' });
      expect(request.scores[0].evaluator.name).toBe('groundedness (per turn)');
      expect(request.turn_scores).toEqual([
        {
          example: { id: 'example-1', index: 0, dataset: { id: 'dataset-1', name: 'Dataset 1' } },
          task: { repetition_index: 0 },
          conversation: { key: 'default' },
          turn: { id: 't1', index: 0, trace_ids: ['trace-t1'] },
          evaluator: {
            name: 'groundedness (per turn)',
            score: 0.5,
            explanation: 'partly grounded',
            direction: 'maximize',
            kind: 'llm',
            trace_id: 'judge-t1',
          },
        },
      ]);
      expect(request.transcripts).toBeUndefined();
    });

    it('sends a transcript once per task run, without scores', () => {
      const requests = buildIngestRequest({
        ...baseArgs,
        source: {
          kind: 'task',
          event: {
            experimentId: 'exp-1',
            experimentName: 'test-experiment',
            datasetId: 'dataset-1',
            datasetName: 'Dataset 1',
            taskRun: multiTurnEvent.taskRun,
            exampleId: 'example-1',
          },
        },
      });

      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({
        scores: [],
        transcripts: [
          {
            example: { id: 'example-1', index: 0 },
            task: { repetition_index: 0, trace_id: 'trace-task-1' },
            transcript,
          },
        ],
      });
    });

    it('sends nothing for task runs that are not multi-turn', () => {
      expect(
        buildIngestRequest({
          ...baseArgs,
          source: {
            kind: 'task',
            event: {
              experimentId: 'exp-1',
              experimentName: 'test-experiment',
              datasetId: 'dataset-1',
              datasetName: 'Dataset 1',
              taskRun: createEvent().taskRun,
              exampleId: 'example-1',
            },
          },
        })
      ).toEqual([]);
    });

    it('shortens a transcript that is too large to send', () => {
      const [conversation] = transcript.conversations;
      const [firstTurn] = conversation.turns;
      const largeTranscript = {
        conversations: [
          {
            ...conversation,
            turns: [
              { ...firstTurn, steps: [{ type: 'tool_call', result: 'x'.repeat(6 * 1024 * 1024) }] },
            ],
          },
        ],
      };
      const event = createEvent();

      const [request] = buildIngestRequest({
        ...baseArgs,
        source: {
          kind: 'task',
          event: { ...event, taskRun: { ...event.taskRun, output: largeTranscript } },
        },
      });

      expect(request.transcripts?.[0].transcript.truncated).toBe(true);
      expect(JSON.stringify(request).length).toBeLessThan(1024 * 1024);
    });

    it('splits large exports so each request stays under the body limit', () => {
      const event = createEvent();
      const turnResults = Array.from({ length: 2000 }, (_, index) => ({
        conversationId: 'default',
        turnId: `t${index}`,
        turnIndex: index,
        traceIds: [],
        result: { score: 1, explanation: 'é'.repeat(4096) },
      }));

      const requests = buildIngestRequest({
        ...baseArgs,
        source: {
          kind: 'event',
          event: { ...event, evaluationRun: { ...event.evaluationRun, turnResults } },
        },
      });

      expect(requests.length).toBeGreaterThan(1);
      for (const request of requests) {
        expect(Buffer.byteLength(JSON.stringify(request), 'utf8')).toBeLessThan(5 * 1024 * 1024);
      }
      expect(requests.flatMap(({ scores }) => scores)).toHaveLength(1);
      expect(
        requests
          .flatMap(({ turn_scores: turnScores }) => turnScores ?? [])
          .map(({ turn }) => turn.id)
      ).toEqual(turnResults.map(({ turnId }) => turnId));
    });

    it('exports transcripts and turn scores of finished experiments', () => {
      const experiment: DatasetRunResult = {
        id: 'exp-1',
        experimentName: 'test-experiment',
        datasetId: 'dataset-1',
        datasetName: 'Dataset 1',
        runs: { 'run-1': { ...multiTurnEvent.taskRun, exampleId: 'example-1' } },
        evaluationRuns: [multiTurnEvent.evaluationRun],
      };

      const [request] = buildIngestRequest({
        ...baseArgs,
        source: { kind: 'experiments', experiments: [experiment] },
      });

      expect(request.scores).toHaveLength(1);
      expect(request.turn_scores).toHaveLength(1);
      expect(request.transcripts).toEqual([
        expect.objectContaining({ example: expect.objectContaining({ id: 'example-1' }) }),
      ]);

      const [withoutScores] = buildIngestRequest({
        ...baseArgs,
        source: { kind: 'experiments', experiments: [{ ...experiment, evaluationRuns: [] }] },
      });
      expect(withoutScores.transcripts?.[0].example.id).toBe('example-1');
    });

    it('sends no more trace ids per turn score than the route accepts', () => {
      const { evaluationRun } = multiTurnEvent;
      const traceIds = Array.from({ length: 51 }, (_, index) => `trace-${index}`);
      const turnResults = (evaluationRun.turnResults ?? []).map((turn) => ({ ...turn, traceIds }));

      const [request] = buildIngestRequest({
        ...baseArgs,
        source: {
          kind: 'event',
          event: { ...multiTurnEvent, evaluationRun: { ...evaluationRun, turnResults } },
        },
      });

      expect(request.turn_scores?.[0].turn.trace_ids).toEqual(traceIds.slice(0, 50));
    });
  });
});
