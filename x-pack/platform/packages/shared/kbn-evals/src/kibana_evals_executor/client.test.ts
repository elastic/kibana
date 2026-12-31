/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('@kbn/inference-tracing', () => ({
  // Avoid initializing tracing in unit tests (can keep Jest alive).
  withInferenceContext: (fn: () => unknown) => fn(),
}));
jest.mock('../utils/tracing', () => ({
  withTaskSpan: jest.fn((_name: string, _opts: unknown, cb: () => unknown) => cb()),
  withEvaluatorSpan: jest.fn((_name: string, _opts: unknown, cb: () => unknown) => cb()),
  getCurrentTraceId: jest.fn(),
}));

import { ModelFamily, ModelProvider } from '@kbn/inference-common';
import type { Model } from '@kbn/inference-common';
import type { SomeDevLog } from '@kbn/some-dev-log';
import type { EvaluationDataset, Evaluator } from '../types';
import { getCurrentTraceId, withEvaluatorSpan, withTaskSpan } from '../utils/tracing';
import { withScope } from '../evaluators/with_scope';
import { KibanaEvalsClient } from './client';

describe('KibanaEvalsClient', () => {
  const mockLog: jest.Mocked<SomeDevLog> = {
    debug: jest.fn(),
    info: jest.fn(),
    warning: jest.fn(),
    error: jest.fn(),
  } as any;

  const model: Model = {
    id: 'gpt-4',
    family: ModelFamily.GPT,
    provider: ModelProvider.OpenAI,
  };

  const createClient = (overrides?: Partial<ConstructorParameters<typeof KibanaEvalsClient>[0]>) =>
    new KibanaEvalsClient({
      log: mockLog,
      model,
      executionId: 'build-run-1',
      repetitions: 1,
      ...overrides,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    (getCurrentTraceId as jest.Mock).mockReturnValue('default-trace-id');
  });

  it('runs trusted upstream examples and retains dataset and example IDs', async () => {
    const upsertDataset = jest.fn().mockResolvedValue('stored-dataset-id');
    const onEvaluationComplete = jest.fn();
    const dataset = {
      id: 'stored-dataset-id',
      name: 'curated-dataset',
      description: 'Managed in the evaluations UI',
      examples: [{ id: 'stored-example-id', input: { question: 'Investigate' } }],
    };
    const client = createClient({
      upsertDataset,
      onEvaluationComplete,
      getDatasetByName: jest.fn().mockResolvedValue(dataset),
    });
    const [result] = await client.runExperiment(
      {
        datasets: [{ name: dataset.name, description: '', examples: [] }],
        trustUpstreamDataset: true,
        task: async () => ({ answer: 'Done' }),
      },
      [
        {
          name: 'placeholder',
          kind: 'CODE',
          direction: 'neutral',
          evaluate: async () => ({ score: 1 }),
        },
      ]
    );

    expect(upsertDataset).toHaveBeenCalledWith(
      expect.objectContaining({ name: dataset.name, examples: dataset.examples })
    );
    expect(result.datasetId).toBe('stored-dataset-id');
    expect(onEvaluationComplete).toHaveBeenCalledWith(
      expect.objectContaining({ datasetId: 'stored-dataset-id', exampleId: 'stored-example-id' })
    );
  });

  it('passes tasks the example index, repetition and run key', async () => {
    const client = createClient({ repetitions: 2 });
    const task = jest.fn().mockResolvedValue({ ok: true });

    await client.runExperiment(
      {
        datasets: [
          {
            name: 'ds',
            description: '',
            examples: [{ id: 'example-a', input: { q: 1 } }, { input: { q: 2 } }],
          },
        ],
        task,
      },
      []
    );

    expect(task).toHaveBeenCalledTimes(4);
    expect(task).toHaveBeenCalledWith(expect.objectContaining({ id: 'example-a' }), {
      exampleIndex: 0,
      repetition: 1,
      runKey: {
        execution_id: 'build-run-1',
        experiment_id: expect.any(String),
        dataset_id: expect.any(String),
        model: 'gpt-4',
        example_id: 'example-a',
        repetition: 1,
      },
    });
    expect(task).toHaveBeenCalledWith(expect.objectContaining({ input: { q: 2 } }), {
      exampleIndex: 1,
      repetition: 0,
      runKey: {
        execution_id: 'build-run-1',
        experiment_id: expect.any(String),
        dataset_id: expect.any(String),
        model: 'gpt-4',
        example_id: '1',
        repetition: 0,
      },
    });
  });

  it('gives runs of different experiments and datasets different run keys', async () => {
    const client = createClient({ repetitions: 1 });
    const task = jest.fn().mockResolvedValue({ ok: true });
    const toDataset = (name: string) => ({ name, description: '', examples: [{ input: {} }] });

    await client.runExperiment(
      { name: 'first', datasets: [toDataset('ds-a'), toDataset('ds-b')], task },
      []
    );
    await client.runExperiment({ name: 'second', datasets: [toDataset('ds-a')], task }, []);

    const runKeys = task.mock.calls.map(([, { runKey }]) => JSON.stringify(runKey));
    expect(new Set(runKeys).size).toBe(3);
  });

  describe('multi-turn transcripts', () => {
    const transcript = {
      conversations: [
        {
          id: 'default',
          turns: ['t1', 't2'].map((id, index) => ({
            id,
            index,
            conversation_id: 'default',
            message: `message ${id}`,
            reply: `reply ${id}`,
            trace_ids: [`trace-${id}`],
            status: 'completed' as const,
          })),
        },
      ],
    };
    const dataset: EvaluationDataset = {
      name: 'multi-turn',
      description: '',
      examples: [
        {
          id: 'example-1',
          input: { turns: [{ id: 't1', message: 'message t1' }] },
          output: { expected: 'final', turns: [{ id: 't1', expected: 'first' }] },
        },
      ],
    };
    const judge: Evaluator = {
      name: 'correctness',
      kind: 'LLM',
      direction: 'maximize',
      evaluate: async ({ output }) => ({ score: (output as { id: string }).id === 't2' ? 1 : 0.5 }),
    };
    const tokens: Evaluator = {
      name: 'input_tokens',
      kind: 'CODE',
      direction: 'minimize',
      defaultScope: 'summed',
      evaluate: async () => ({ score: 100 }),
    };

    it('grades each evaluator at its scope and reports the transcript once', async () => {
      const onTaskComplete = jest.fn();
      const onEvaluationComplete = jest.fn();
      const client = createClient({ onTaskComplete, onEvaluationComplete });

      const [result] = await client.runExperiment(
        { datasets: [dataset], task: async () => transcript },
        [judge, withScope(judge, 'turn'), tokens]
      );

      expect(onTaskComplete).toHaveBeenCalledTimes(1);
      expect(onTaskComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          exampleId: 'example-1',
          taskRun: expect.objectContaining({ output: transcript }),
        })
      );
      expect(
        result.evaluationRuns.map(({ name, result: { score } = {}, turnResults }) => [
          name,
          score,
          turnResults?.length,
        ])
      ).toEqual([
        ['correctness', 1, undefined],
        ['correctness (per turn)', 0.75, 2],
        ['input_tokens', 200, 2],
      ]);
      expect(onEvaluationComplete).toHaveBeenCalledTimes(3);
    });

    it('stamps the run with the trace of its last turn', async () => {
      const client = createClient();
      const [result] = await client.runExperiment(
        { datasets: [dataset], task: async () => transcript },
        [judge]
      );
      expect(Object.values(result.runs).map(({ traceId }) => traceId)).toEqual(['trace-t2']);
    });

    it('fails when every run recorded a failure, but not when one finished', async () => {
      const failed = { ...transcript, failure: { phase: 'agent_call' as const, message: 'down' } };

      await expect(
        createClient().runExperiment({ datasets: [dataset], task: async () => failed }, [judge])
      ).rejects.toThrow('every multi-turn run failed: example 0 repetition 0 (agent_call)');

      const outputs = [failed, transcript];
      await expect(
        createClient({ repetitions: 2 }).runExperiment(
          { datasets: [dataset], task: async () => outputs.shift() ?? transcript },
          [judge]
        )
      ).resolves.toHaveLength(1);
    });

    it('fails when every run failed even without evaluators, which need no scores', async () => {
      const failed = { ...transcript, failure: { phase: 'agent_call' as const, message: 'down' } };

      await expect(
        createClient().runExperiment({ datasets: [dataset], task: async () => failed }, [])
      ).rejects.toThrow('every multi-turn run failed');
      await expect(
        createClient().runExperiment({ datasets: [dataset], task: async () => transcript }, [])
      ).resolves.toHaveLength(1);
    });

    it('fails the run when a multi-turn example got no score', async () => {
      const client = createClient();
      const unscored: Evaluator = { ...judge, evaluate: async () => ({ score: null }) };

      await expect(
        client.runExperiment({ datasets: [dataset], task: async () => transcript }, [unscored])
      ).rejects.toThrow('Coverage check failed for experiment "multi-turn"');
    });

    it('does not fail single-turn runs without a score', async () => {
      const client = createClient();
      const unscored: Evaluator = { ...judge, evaluate: async () => ({ score: null }) };

      await expect(
        client.runExperiment({ datasets: [dataset], task: async () => ({ answer: 'x' }) }, [
          unscored,
        ])
      ).resolves.toHaveLength(1);
      expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('got no score'));
    });

    it('evaluates single-turn outputs exactly as before', async () => {
      const client = createClient();
      const evaluate = jest.fn().mockResolvedValue({ score: 1 });

      await client.runExperiment(
        { datasets: [dataset], task: async () => ({ answer: 'x', traceId: 'task-trace' }) },
        [{ ...tokens, evaluate }]
      );

      expect(evaluate).toHaveBeenCalledTimes(1);
      expect(evaluate).toHaveBeenCalledWith({
        input: dataset.examples[0].input,
        output: { answer: 'x', traceId: 'task-trace' },
        expected: dataset.examples[0].output,
        metadata: {},
      });
    });
  });

  it('computes a stable datasetId for datasets with the same name', async () => {
    const client = createClient();

    const datasetA: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [
        { input: { q: 1 }, metadata: {} },
        { input: { q: 2 }, output: { a: 2 } },
      ],
    };

    const datasetB: EvaluationDataset = {
      name: 'ds',
      description: 'different description',
      examples: [{ input: { q: 99 }, output: { a: 99 } }],
    };

    const [expA] = await client.runExperiment(
      { datasets: [datasetA], task: async () => ({ ok: true }) },
      []
    );
    const [expB] = await client.runExperiment(
      { datasets: [datasetB], task: async () => ({ ok: true }) },
      []
    );

    expect(expA.datasetId).toBe(expB.datasetId);
  });

  it('produces different datasetIds for datasets with different names', async () => {
    const client = createClient();

    const datasetA: EvaluationDataset = {
      name: 'dataset-alpha',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { a: 1 } }],
    };

    const datasetB: EvaluationDataset = {
      name: 'dataset-beta',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { a: 1 } }],
    };

    const [expA] = await client.runExperiment(
      { datasets: [datasetA], task: async () => ({ ok: true }) },
      []
    );
    const [expB] = await client.runExperiment(
      { datasets: [datasetB], task: async () => ({ ok: true }) },
      []
    );

    expect(expA.datasetId).not.toBe(expB.datasetId);
  });

  it('respects repetitions and produces expected DatasetRunResult shape', async () => {
    const client = createClient({ repetitions: 2 });

    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [
        { input: { q: 1 }, output: { expected: 1 } },
        { input: { q: 2 }, output: { expected: 2 } },
      ],
    };

    let taskCalls = 0;
    const task = async () => {
      taskCalls++;
      return { value: taskCalls };
    };

    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { value: number }>> = [
      {
        name: 'AlwaysOne',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async () => ({ score: 1 }),
      },
      {
        name: 'HasValue',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => ({ score: typeof output?.value === 'number' ? 1 : 0 }),
      },
    ];

    const [exp] = await client.runExperiment(
      { datasets: [dataset], task, metadata: { foo: 'bar' } },
      evaluators
    );

    expect(taskCalls).toBe(4); // 2 examples * 2 repetitions
    expect(exp.datasetName).toBe('ds');
    expect(exp.datasetDescription).toBe('desc');
    expect(typeof exp.id).toBe('string');
    expect(exp.id.length).toBeGreaterThan(0);

    const runEntries = Object.values(exp.runs);
    expect(runEntries).toHaveLength(4);
    expect(runEntries.map((r) => r.exampleIndex).sort()).toEqual([0, 0, 1, 1]);
    expect(runEntries.map((r) => r.repetition).sort()).toEqual([0, 0, 1, 1]);
    runEntries.forEach((run) => {
      expect(run).toEqual(
        expect.objectContaining({
          input: expect.any(Object),
          output: expect.any(Object),
        })
      );
    });

    expect(exp.evaluationRuns).toHaveLength(4 * evaluators.length);
    expect(exp.evaluationRuns.map((r) => r.name).sort()).toEqual([
      'AlwaysOne',
      'AlwaysOne',
      'AlwaysOne',
      'AlwaysOne',
      'HasValue',
      'HasValue',
      'HasValue',
      'HasValue',
    ]);

    expect(exp.experimentMetadata).toMatchObject({
      foo: 'bar',
      model,
      executionId: 'build-run-1',
    });

    const all = await client.getDatasetRunResults();
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe(exp.id);
  });

  it('runs only the selected examples, under their index in the stored dataset', async () => {
    const upsertDataset = jest.fn().mockResolvedValue('stored-dataset-id');
    const onEvaluationComplete = jest.fn();
    const client = createClient({ upsertDataset, onEvaluationComplete });
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [0, 1, 2, 3].map((q) => ({ id: `example-${q}`, input: { q } })),
    };
    const task = jest.fn(async (_example: EvaluationDataset['examples'][number]) => ({ ok: true }));

    const [exp] = await client.runExperiment(
      {
        datasets: [dataset],
        task,
        selectExample: (_example, index) => index % 2 === 1,
      },
      [
        {
          name: 'AlwaysOne',
          kind: 'CODE',
          direction: 'maximize',
          evaluate: async () => ({ score: 1 }),
        },
      ]
    );

    expect(upsertDataset).toHaveBeenCalledWith(
      expect.objectContaining({ examples: dataset.examples })
    );
    expect(task.mock.calls.map(([example]) => example.input)).toEqual([{ q: 1 }, { q: 3 }]);
    expect(Object.values(exp.runs).map(({ exampleIndex }) => exampleIndex)).toEqual([1, 3]);
    expect(onEvaluationComplete.mock.calls.map(([event]) => event.exampleId)).toEqual([
      'example-1',
      'example-3',
    ]);
  });

  it('starts no task when the selector throws', async () => {
    const task = jest.fn(async () => ({ ok: true }));
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [0, 1, 2].map((q) => ({ input: { q } })),
    };

    await expect(
      createClient().runExperiment(
        {
          datasets: [dataset],
          task,
          selectExample: (_example, index) => {
            if (index === 2) throw new Error('bad selector');
            return true;
          },
        },
        []
      )
    ).rejects.toThrow('bad selector');
    expect(task).not.toHaveBeenCalled();
  });

  describe('onExperimentComplete', () => {
    const evaluator: Evaluator = {
      name: 'placeholder',
      kind: 'CODE',
      direction: 'neutral',
      evaluate: async () => ({ score: 1 }),
    };
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [0, 1, 2].map((q) => ({ input: { q } })),
    };

    it('runs after every evaluation is reported and before runExperiment resolves', async () => {
      const events: string[] = [];
      const client = createClient({
        onEvaluationComplete: async ({ exampleId }) => {
          events.push(`evaluation:${exampleId}`);
        },
        onExperimentComplete: async () => {
          events.push('complete');
        },
      });

      await client.runExperiment({ datasets: [dataset], task: async () => ({}) }, [evaluator]);
      events.push('resolved');

      expect(events.slice(0, 3).sort()).toEqual(['evaluation:0', 'evaluation:1', 'evaluation:2']);
      expect(events.slice(3)).toEqual(['complete', 'resolved']);
    });

    it('runs the hook and rejects as soon as a job fails, without waiting for the others', async () => {
      const events: string[] = [];
      let releaseOtherTasks: () => void = () => {};
      const otherTasksReleased = new Promise<void>((resolve) => {
        releaseOtherTasks = resolve;
      });
      const client = createClient({
        concurrency: 3,
        onEvaluationComplete: async ({ exampleId }) => {
          events.push(`evaluation:${exampleId}`);
        },
        onExperimentComplete: async () => {
          events.push('complete');
        },
      });

      try {
        await expect(
          client.runExperiment(
            {
              datasets: [dataset],
              task: async ({ input }) => {
                if (input?.q === 0) {
                  throw new Error('task failed');
                }
                await otherTasksReleased;
                return {};
              },
            },
            [evaluator]
          )
        ).rejects.toThrow('task failed');

        expect(events).toEqual(['complete']);
      } finally {
        // Let the blocked jobs finish here rather than during the next test.
        releaseOtherTasks();
        await new Promise((resolve) => setImmediate(resolve));
      }
    });

    it('still settles the experiment when the hook throws', async () => {
      const client = createClient({
        onExperimentComplete: async () => {
          throw new Error('hook failed');
        },
      });

      await expect(
        client.runExperiment({ datasets: [dataset], task: async () => ({}) }, [evaluator])
      ).resolves.toHaveLength(1);
      expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('hook failed'));
    });
  });

  it('gives slices of one execution their own experiments over the same stored examples', async () => {
    const upsertDataset = jest.fn().mockResolvedValue('stored-dataset-id');
    const onEvaluationComplete = jest.fn();
    const client = createClient({ upsertDataset, onEvaluationComplete });
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [0, 1, 2, 3].map((q) => ({ id: `example-${q}`, input: { q } })),
    };
    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { ok: boolean }>> = [
      {
        name: 'AlwaysOne',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async () => ({ score: 1 }),
      },
    ];
    const runSlice = (slice: number) =>
      client.runExperiment(
        {
          name: `experiment (slice ${slice}/2)`,
          datasets: [dataset],
          task: async () => ({ ok: true }),
          selectExample: (_example, index) => Math.floor(index / 2) === slice - 1,
        },
        evaluators
      );

    const [[first], [second]] = [await runSlice(1), await runSlice(2)];

    expect(first.id).not.toBe(second.id);
    expect(first.datasetId).toBe('stored-dataset-id');
    expect(second.datasetId).toBe('stored-dataset-id');
    expect(onEvaluationComplete.mock.calls.map(([{ exampleId }]) => exampleId).sort()).toEqual([
      'example-0',
      'example-1',
      'example-2',
      'example-3',
    ]);
  });

  it('captures and stores trace IDs for tasks and evaluators', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1 });
    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { value: number }>> = [
      {
        name: 'HasValue',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => ({ score: typeof output?.value === 'number' ? 1 : 0 }),
      },
    ];

    const mockTaskTraceId = 'task-trace-id';
    const mockEvalTraceId = 'evaluator-trace-id';
    (getCurrentTraceId as jest.Mock)
      .mockReturnValueOnce(mockTaskTraceId)
      .mockReturnValueOnce(mockEvalTraceId);

    const [exp] = await client.runExperiment({ datasets: [dataset], task }, evaluators);
    const [firstRun] = Object.values(exp.runs);
    expect(firstRun).toBeDefined();
    expect(firstRun.traceId).toBe(mockTaskTraceId);

    expect(exp.evaluationRuns).toHaveLength(1);
    expect(exp.evaluationRuns[0].traceId).toBe(mockEvalTraceId);

    expect(withTaskSpan).toHaveBeenCalled();
    expect(withEvaluatorSpan).toHaveBeenCalled();
    expect(getCurrentTraceId).toHaveBeenCalled();
  });

  it('handles missing trace IDs gracefully', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1 });
    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { value: number }>> = [
      {
        name: 'HasValue',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => ({ score: typeof output?.value === 'number' ? 1 : 0 }),
      },
    ];

    (getCurrentTraceId as jest.Mock).mockReturnValue(null);

    const [exp] = await client.runExperiment({ datasets: [dataset], task }, evaluators);
    const runKeys = Object.keys(exp.runs);
    const firstRun = exp.runs[runKeys[0]];
    expect(firstRun.traceId).toBeNull();
    expect(exp.evaluationRuns[0].traceId).toBeNull();
    expect(exp.evaluationRuns.length).toBeGreaterThan(0);
  });

  it('copies evaluator.direction onto each EvaluationRun', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1 });
    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { value: number }>> = [
      {
        name: 'Latency',
        kind: 'CODE',
        direction: 'minimize',
        evaluate: async () => ({ score: 100 }),
      },
      {
        name: 'Quality',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async () => ({ score: 1 }),
      },
    ];

    const [exp] = await client.runExperiment({ datasets: [dataset], task }, evaluators);
    const byName = Object.fromEntries(exp.evaluationRuns.map((run) => [run.name, run]));

    expect(byName.Latency.direction).toBe('minimize');
    expect(byName.Quality.direction).toBe('maximize');
  });

  it('prefers a task-provided traceId over the client task-span id for the stored run and evaluator output', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1, traceId: 'task-response-trace' });

    let seenOutputTraceId: string | undefined;
    const evaluators: Array<
      Evaluator<EvaluationDataset['examples'][number], { value: number; traceId?: string }>
    > = [
      {
        name: 'CapturesTraceId',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => {
          seenOutputTraceId = output?.traceId;
          return { score: 1 };
        },
      },
    ];

    (getCurrentTraceId as jest.Mock).mockReturnValue('client-task-span-trace');

    const [exp] = await client.runExperiment({ datasets: [dataset], task }, evaluators);

    expect(seenOutputTraceId).toBe('task-response-trace');

    const [firstRun] = Object.values(exp.runs);
    expect(firstRun.traceId).toBe('task-response-trace');
  });

  it('falls back to the client task-span id when the task does not surface a traceId', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1 });

    let seenOutputTraceId: string | undefined;
    const evaluators: Array<
      Evaluator<EvaluationDataset['examples'][number], { value: number; traceId?: string }>
    > = [
      {
        name: 'CapturesTraceId',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => {
          seenOutputTraceId = output?.traceId;
          return { score: 1 };
        },
      },
    ];

    (getCurrentTraceId as jest.Mock).mockReturnValue('client-task-span-trace');

    await client.runExperiment({ datasets: [dataset], task }, evaluators);

    expect(seenOutputTraceId).toBe('client-task-span-trace');
  });

  it('falls back to the client task-span id when the task surfaces an empty-string traceId', async () => {
    const client = createClient();
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [{ input: { q: 1 }, output: { expected: 1 } }],
    };
    const task = async () => ({ value: 1, traceId: '' });

    let seenOutputTraceId: string | undefined;
    const evaluators: Array<
      Evaluator<EvaluationDataset['examples'][number], { value: number; traceId?: string }>
    > = [
      {
        name: 'CapturesTraceId',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => {
          seenOutputTraceId = output?.traceId;
          return { score: 1 };
        },
      },
    ];

    (getCurrentTraceId as jest.Mock).mockReturnValue('client-task-span-trace');

    await client.runExperiment({ datasets: [dataset], task }, evaluators);

    expect(seenOutputTraceId).toBe('client-task-span-trace');
  });

  it('limits concurrent task execution using the concurrency option', async () => {
    const client = createClient();

    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [
        { input: { i: 1 } },
        { input: { i: 2 } },
        { input: { i: 3 } },
        { input: { i: 4 } },
      ],
    };

    let inFlight = 0;
    let maxInFlight = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const task = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await gate;
      inFlight--;
      return { ok: true };
    };

    const promise = client.runExperiment({ datasets: [dataset], task, concurrency: 2 }, []);

    // Wait until the limiter allows 2 tasks to start (and then blocks).
    for (let i = 0; i < 200; i++) {
      if (inFlight === 2) break;
      await new Promise((r) => setTimeout(r, 5));
    }

    expect(inFlight).toBe(2);
    expect(maxInFlight).toBe(2);

    release();
    await promise;

    expect(maxInFlight).toBe(2);
  });

  describe('concurrency precedence', () => {
    const measureMaxInFlight = async (
      client: KibanaEvalsClient,
      specConcurrency?: number
    ): Promise<number> => {
      let inFlight = 0;
      let maxInFlight = 0;
      const dataset: EvaluationDataset = {
        name: 'ds',
        description: 'desc',
        examples: Array.from({ length: 10 }, (_, i) => ({ input: { i } })),
      };
      const task = async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        return { ok: true };
      };

      await client.runExperiment({ datasets: [dataset], task, concurrency: specConcurrency }, []);
      return maxInFlight;
    };

    it('defaults to 5 when neither the spec nor the run sets it', async () => {
      expect(await measureMaxInFlight(createClient())).toBe(5);
    });

    it('uses the run concurrency when the spec does not set one', async () => {
      const client = createClient({ concurrency: 3, requestedConcurrency: 3 });
      expect(await measureMaxInFlight(client)).toBe(3);
      expect(mockLog.warning).not.toHaveBeenCalled();
    });

    it('lets the spec concurrency win and warns that the run value does not apply', async () => {
      const client = createClient({ concurrency: 8, requestedConcurrency: 8 });
      expect(await measureMaxInFlight(client, 2)).toBe(2);
      expect(mockLog.warning).toHaveBeenCalledTimes(1);
      expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('(8) does not apply'));
    });

    it('does not warn when the run did not request a concurrency', async () => {
      const client = createClient({ concurrency: 5 });
      expect(await measureMaxInFlight(client, 1)).toBe(1);
      expect(mockLog.warning).not.toHaveBeenCalled();
    });

    it('does not warn when the spec concurrency matches the run value', async () => {
      const client = createClient({ concurrency: 4, requestedConcurrency: 4 });
      expect(await measureMaxInFlight(client, 4)).toBe(4);
      expect(mockLog.warning).not.toHaveBeenCalled();
    });

    it('quotes the requested value even when the fixture was overridden', async () => {
      const client = createClient({ concurrency: 2, requestedConcurrency: 8 });
      expect(await measureMaxInFlight(client, 1)).toBe(1);
      expect(mockLog.warning).toHaveBeenCalledWith(expect.stringContaining('(8) does not apply'));
    });

    it('logs the resolved concurrency in the experiment start line', async () => {
      await measureMaxInFlight(createClient({ concurrency: 7, requestedConcurrency: 7 }));
      expect(mockLog.info).toHaveBeenCalledWith(expect.stringContaining('7 concurrent runs'));
    });
  });

  it('upserts dataset and resolves upstream dataset when trustUpstreamDataset=true', async () => {
    const getDatasetByName = jest.fn().mockResolvedValue({
      id: 'upstream-dataset-id',
      name: 'external-dataset',
      description: 'resolved from ES',
      examples: [{ input: { q: 'resolved' }, output: { expected: 'answer' } }],
    });
    const upsertDataset = jest.fn().mockResolvedValue('server-assigned-id');
    const client = createClient({ getDatasetByName, upsertDataset });

    const task = jest.fn(async () => ({ ok: true }));
    const evaluator: Evaluator<EvaluationDataset['examples'][number], { ok: boolean }> = {
      name: 'AlwaysOne',
      kind: 'CODE',
      direction: 'maximize',
      evaluate: async () => ({ score: 1 }),
    };

    const [result] = await client.runExperiment(
      {
        datasets: [
          {
            name: 'external-dataset',
            description: 'local placeholder',
            examples: [],
          },
        ],
        task,
        trustUpstreamDataset: true,
      },
      [evaluator]
    );

    expect(getDatasetByName).toHaveBeenCalledWith('external-dataset');
    expect(upsertDataset).toHaveBeenCalledWith({
      name: 'external-dataset',
      description: 'resolved from ES',
      tags: undefined,
      maturity: undefined,
      examples: [{ input: { q: 'resolved' }, output: { expected: 'answer' } }],
    });
    expect(task).toHaveBeenCalledTimes(1);
    expect(result.datasetName).toBe('external-dataset');
    expect(result.datasetDescription).toBe('resolved from ES');
    expect(Object.values(result.runs)).toHaveLength(1);
  });

  it('stamps scores with the dataset id the server assigned', async () => {
    const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
    const client = createClient({
      repetitions: 1,
      onEvaluationComplete,
      upsertDataset: jest.fn().mockResolvedValue('server-assigned-id'),
    });

    const [exp] = await client.runExperiment(
      {
        datasets: [{ name: 'ds', description: 'desc', examples: [{ input: { q: 1 } }] }],
        task: async () => ({ ok: true }),
      },
      [
        {
          name: 'AlwaysOne',
          kind: 'CODE',
          direction: 'maximize',
          evaluate: async () => ({ score: 1 }),
        },
      ]
    );

    expect(exp.datasetId).toBe('server-assigned-id');
    expect(onEvaluationComplete.mock.calls[0][0].datasetId).toBe('server-assigned-id');
  });

  it('falls back to the upstream dataset id when nothing persists the dataset', async () => {
    const client = createClient({
      repetitions: 1,
      getDatasetByName: jest.fn().mockResolvedValue({
        id: 'upstream-dataset-id',
        name: 'ds',
        description: 'desc',
        examples: [{ input: { q: 1 } }],
      }),
    });

    const [exp] = await client.runExperiment(
      {
        datasets: [{ name: 'ds', description: 'placeholder', examples: [] }],
        task: async () => ({ ok: true }),
        trustUpstreamDataset: true,
      },
      []
    );

    expect(exp.datasetId).toBe('upstream-dataset-id');
  });

  it('throws when trustUpstreamDataset=true without getDatasetByName', async () => {
    const client = createClient();

    await expect(
      client.runExperiment(
        {
          datasets: [
            {
              name: 'external-dataset',
              description: 'placeholder',
              examples: [],
            },
          ],
          task: async () => ({ ok: true }),
          trustUpstreamDataset: true,
        },
        []
      )
    ).rejects.toThrow(
      'KibanaEvalsClient runExperiment called with trustUpstreamDataset=true, but getDatasetByName is not configured'
    );
  });

  describe('onEvaluationComplete callback', () => {
    const dataset: EvaluationDataset = {
      name: 'ds',
      description: 'desc',
      examples: [
        { id: 'ex-1', input: { q: 1 }, output: { expected: 1 } },
        { id: 'ex-2', input: { q: 2 }, output: { expected: 2 } },
      ],
    };

    const evaluators: Array<Evaluator<EvaluationDataset['examples'][number], { value: number }>> = [
      {
        name: 'AlwaysOne',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async () => ({ score: 1 }),
      },
      {
        name: 'HasValue',
        kind: 'CODE',
        direction: 'maximize',
        evaluate: async ({ output }) => ({ score: typeof output?.value === 'number' ? 1 : 0 }),
      },
    ];

    it('invokes the callback once per evaluator per example per repetition', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 2, onEvaluationComplete });

      await client.runExperiment(
        { datasets: [dataset], task: async () => ({ value: 42 }) },
        evaluators
      );

      // 2 examples * 2 repetitions * 2 evaluators = 8 calls
      expect(onEvaluationComplete).toHaveBeenCalledTimes(8);
    });

    it('passes correct event data to the callback', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 1, onEvaluationComplete });

      const [exp] = await client.runExperiment(
        {
          datasets: [{ ...dataset, examples: [dataset.examples[0]] }],
          task: async () => ({ value: 1 }),
        },
        [evaluators[0]]
      );

      expect(onEvaluationComplete).toHaveBeenCalledTimes(1);
      const event = onEvaluationComplete.mock.calls[0][0];

      expect(event.experimentId).toBe(exp.id);
      expect(event.datasetId).toBe(exp.datasetId);
      expect(event.datasetName).toBe('ds');
      expect(event.exampleId).toBe('ex-1');
      expect(event.taskRun).toEqual(
        expect.objectContaining({
          exampleIndex: 0,
          repetition: 0,
          output: { value: 1 },
        })
      );
      expect(event.evaluationRun).toEqual(
        expect.objectContaining({
          name: 'AlwaysOne',
          result: { score: 1 },
        })
      );
    });

    it('reports each evaluator kind and judge model on the event', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 1, onEvaluationComplete });
      const judgeModel = { id: 'gpt-4o', family: 'GPT', provider: 'OpenAI' };

      await client.runExperiment(
        {
          datasets: [{ ...dataset, examples: [dataset.examples[0]] }],
          task: async () => ({ value: 1 }),
        },
        [
          {
            name: 'Judge',
            kind: 'LLM',
            direction: 'maximize',
            evaluate: async () => ({ score: 1 }),
            getModel: () => judgeModel,
          },
          evaluators[0],
        ]
      );

      expect(
        onEvaluationComplete.mock.calls.map(([{ evaluationRun }]) => ({
          name: evaluationRun.name,
          kind: evaluationRun.kind,
          model: evaluationRun.model,
        }))
      ).toEqual([
        { name: 'Judge', kind: 'LLM', model: judgeModel },
        { name: 'AlwaysOne', kind: 'CODE', model: undefined },
      ]);
    });

    it('reads the judge model only after the evaluator resolves', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 1, onEvaluationComplete });
      // Mirrors EvaluatorApiClient, which only learns its model from the response.
      let lateModel: { id: string } | undefined;

      await client.runExperiment(
        {
          datasets: [{ ...dataset, examples: [dataset.examples[0]] }],
          task: async () => ({ value: 1 }),
        },
        [
          {
            name: 'LateJudge',
            kind: 'LLM',
            direction: 'maximize',
            evaluate: async () => {
              lateModel = { id: 'resolved-late' };
              return { score: 1 };
            },
            getModel: () => lateModel,
          },
        ]
      );

      expect(onEvaluationComplete.mock.calls[0][0].evaluationRun.model).toEqual({
        id: 'resolved-late',
      });
    });

    it('reads the evaluator version after the evaluator resolves', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 1, onEvaluationComplete });
      let resolvedVersion: string | undefined;

      await client.runExperiment(
        {
          datasets: [{ ...dataset, examples: [dataset.examples[0]] }],
          task: async () => ({ value: 1 }),
        },
        [
          {
            name: 'VersionedJudge',
            kind: 'LLM',
            direction: 'maximize',
            evaluate: async () => {
              resolvedVersion = '1.2.0';
              return { score: 1 };
            },
            getVersion: () => resolvedVersion,
          },
        ]
      );

      expect(onEvaluationComplete.mock.calls[0][0].evaluationRun.version).toBe('1.2.0');
    });

    it('uses stringified exampleIndex when example has no id', async () => {
      const onEvaluationComplete = jest.fn().mockResolvedValue(undefined);
      const client = createClient({ repetitions: 1, onEvaluationComplete });

      const noIdDataset: EvaluationDataset = {
        name: 'no-ids',
        description: 'desc',
        examples: [{ input: { q: 1 } }],
      };

      await client.runExperiment({ datasets: [noIdDataset], task: async () => ({ value: 1 }) }, [
        evaluators[0],
      ]);

      const event = onEvaluationComplete.mock.calls[0][0];
      expect(event.exampleId).toBe('0');
    });

    it('does not abort the experiment when the callback throws', async () => {
      const onEvaluationComplete = jest.fn().mockRejectedValue(new Error('ES write failed'));
      const client = createClient({ repetitions: 1, onEvaluationComplete });

      const [exp] = await client.runExperiment(
        { datasets: [dataset], task: async () => ({ value: 1 }) },
        evaluators
      );

      // 2 examples * 1 rep * 2 evaluators = 4 calls, all throwing
      expect(onEvaluationComplete).toHaveBeenCalledTimes(4);
      expect(mockLog.warning).toHaveBeenCalledWith(
        expect.stringContaining('Incremental score export failed')
      );

      // Experiment still completes and accumulates all results
      expect(exp.evaluationRuns).toHaveLength(4);
      expect(Object.values(exp.runs)).toHaveLength(2);
    });

    it('is not invoked when no callback is provided', async () => {
      const client = createClient({ repetitions: 1 });

      const [exp] = await client.runExperiment(
        { datasets: [dataset], task: async () => ({ value: 1 }) },
        evaluators
      );

      expect(exp.evaluationRuns).toHaveLength(4);
    });
  });
});
