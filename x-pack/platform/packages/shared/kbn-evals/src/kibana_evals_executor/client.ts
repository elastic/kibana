/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import { v5 as uuidv5 } from 'uuid';
import { randomUUID } from 'crypto';
import { withInferenceContext } from '@kbn/inference-tracing';
import type { SomeDevLog } from '@kbn/some-dev-log';
import type { Model } from '@kbn/inference-common';
import { DEFAULT_SPACE_ID, getDatasetId } from '@kbn/evals-common';
import { getTranscriptTurns, isTranscript } from '@kbn/evals-runner';
import type {
  EvalsExecutorClient,
  Evaluator,
  EvaluationDataset,
  EvaluationDatasetWithId,
  ExperimentTask,
  OnEvaluationComplete,
  OnExperimentStart,
  OnExperimentComplete,
  OnTaskComplete,
  DatasetRunResult,
  TaskOutput,
} from '../types';
import { getCurrentTraceId, withEvaluatorSpan, withTaskSpan } from '../utils/tracing';
import { DEFAULT_EXPERIMENT_CONCURRENCY } from '../utils/concurrency';
import { evaluateTranscript } from './evaluate_transcript';
import { findUncoveredRuns } from './coverage';

const EXPERIMENT_UUID_NAMESPACE = 'c7e6c018-66dc-4511-b97d-046e2194d017';

function computeExperimentId(
  executionId: string | undefined,
  experimentName: string,
  modelId: string | undefined
): string {
  if (!executionId) {
    return randomUUID();
  }
  return uuidv5(
    `${executionId}::${experimentName}::${modelId ?? 'unknown'}`,
    EXPERIMENT_UUID_NAMESPACE
  );
}

export class KibanaEvalsClient implements EvalsExecutorClient {
  private readonly datasetRunResults: DatasetRunResult[] = [];

  constructor(
    private readonly options: {
      log: SomeDevLog;
      model: Model;
      executionId?: string;
      repetitions?: number;
      /** Examples each experiment runs at once when the spec doesn't pass its own. */
      concurrency?: number;
      /** What `--concurrency` / `EVAL_CONCURRENCY` asked for, so overriding it can be reported. */
      requestedConcurrency?: number;
      /**
       * Persists the dataset and resolves to the id the server stored it under,
       * which scores are stamped with. An id it didn't return would detach them.
       */
      upsertDataset?: (dataset: EvaluationDataset) => Promise<string>;
      getDatasetByName?: (
        datasetName: string
      ) => Promise<EvaluationDataset | EvaluationDatasetWithId | null>;
      onEvaluationComplete?: OnEvaluationComplete;
      /** Called once per task run before its evaluators, for example to store a transcript. */
      onTaskComplete?: OnTaskComplete;
      onExperimentStart?: OnExperimentStart;
      onExperimentComplete?: OnExperimentComplete;
    }
  ) {}

  private async resolveDataset(
    dataset: EvaluationDataset,
    trustUpstreamDataset: boolean
  ): Promise<{ dataset: EvaluationDataset; upstreamId?: string }> {
    if (!trustUpstreamDataset) {
      return { dataset };
    }

    if (!this.options.getDatasetByName) {
      throw new Error(
        'KibanaEvalsClient runExperiment called with trustUpstreamDataset=true, but getDatasetByName is not configured'
      );
    }

    const upstreamDataset = await this.options.getDatasetByName(dataset.name);
    if (!upstreamDataset) {
      throw new Error(
        `KibanaEvalsClient could not resolve upstream dataset by name: "${dataset.name}"`
      );
    }

    const { id, name, description, tags, maturity, examples } = upstreamDataset;
    return {
      dataset: {
        name,
        description,
        tags,
        maturity,
        examples,
      },
      upstreamId: id,
    };
  }

  async runExperiment<
    TEvaluationDataset extends EvaluationDataset,
    TTaskOutput extends TaskOutput = TaskOutput,
  >(
    {
      name,
      datasets,
      task,
      metadata: experimentMetadata,
      concurrency,
      trustUpstreamDataset = false,
      selectExample,
    }: {
      name?: string;
      datasets: TEvaluationDataset[];
      metadata?: Record<string, unknown>;
      task: ExperimentTask<TEvaluationDataset['examples'][number], TTaskOutput>;
      concurrency?: number;
      trustUpstreamDataset?: boolean;
      selectExample?: (example: TEvaluationDataset['examples'][number], index: number) => boolean;
    },
    evaluators: Array<Evaluator<TEvaluationDataset['examples'][number], TTaskOutput>>
  ): Promise<DatasetRunResult[]> {
    const experimentName = name ?? datasets[0].name;
    const runConcurrency = this.resolveConcurrency(experimentName, concurrency);

    const results: DatasetRunResult[] = [];
    for (const ds of datasets) {
      results.push(
        await this.runSingleDatasetExperiment(
          {
            experimentName,
            dataset: ds,
            task,
            metadata: experimentMetadata,
            concurrency: runConcurrency,
            trustUpstreamDataset,
            selectExample,
          },
          evaluators
        )
      );
    }
    return results;
  }

  private resolveConcurrency(experimentName: string, specConcurrency?: number): number {
    const {
      concurrency = DEFAULT_EXPERIMENT_CONCURRENCY,
      requestedConcurrency,
      log,
    } = this.options;
    if (specConcurrency === undefined) {
      return concurrency;
    }

    if (requestedConcurrency !== undefined && specConcurrency !== requestedConcurrency) {
      log.warning(
        `Experiment "${experimentName}" sets its own concurrency (${specConcurrency}), so the requested --concurrency / EVAL_CONCURRENCY (${requestedConcurrency}) does not apply to it.`
      );
    }
    return specConcurrency;
  }

  private async runSingleDatasetExperiment<
    TEvaluationDataset extends EvaluationDataset,
    TTaskOutput extends TaskOutput = TaskOutput,
  >(
    {
      experimentName,
      dataset,
      task,
      metadata: experimentMetadata,
      concurrency,
      trustUpstreamDataset = false,
      selectExample = () => true,
    }: {
      experimentName: string;
      dataset: TEvaluationDataset;
      metadata?: Record<string, unknown>;
      task: ExperimentTask<TEvaluationDataset['examples'][number], TTaskOutput>;
      concurrency: number;
      trustUpstreamDataset?: boolean;
      selectExample?: (example: TEvaluationDataset['examples'][number], index: number) => boolean;
    },
    evaluators: Array<Evaluator<TEvaluationDataset['examples'][number], TTaskOutput>>
  ): Promise<DatasetRunResult> {
    return withInferenceContext(async () => {
      const { dataset: resolvedDataset, upstreamId } = await this.resolveDataset(
        dataset,
        trustUpstreamDataset
      );
      const upsertedId = await this.options.upsertDataset?.(resolvedDataset);

      // Scores are stamped with this id, so it has to be the one the server
      // stored the dataset under. Deriving it locally is a last resort: ids
      // follow the owning space, which only the server knows here.
      const datasetId =
        upsertedId || upstreamId || getDatasetId(DEFAULT_SPACE_ID, resolvedDataset.name);
      const experimentId = computeExperimentId(
        this.options.executionId,
        experimentName,
        this.options.model.id
      );
      await this.options.onExperimentStart?.({ experimentId });
      const repetitions = this.options.repetitions ?? 3;
      const runConcurrency = Math.max(1, concurrency);
      const limiter = pLimit(runConcurrency);

      const evaluationRuns: DatasetRunResult['evaluationRuns'] = [];
      const runs: DatasetRunResult['runs'] = {};

      const runJobs: Array<Promise<void>> = [];

      this.options.log.info(
        `🧪 Starting experiment "${experimentName} - Dataset: ${resolvedDataset.name}" with ${evaluators.length} evaluators and ${runConcurrency} concurrent runs`
      );

      // Selected up front, so a selector that throws fails the experiment before any task starts.
      const selectedExamples = resolvedDataset.examples.flatMap((example, exampleIndex) =>
        selectExample(example, exampleIndex) ? [{ example, exampleIndex }] : []
      );

      for (let rep = 0; rep < repetitions; rep++) {
        selectedExamples.forEach(({ example, exampleIndex }) => {
          runJobs.push(
            limiter(async () => {
              const runKey = `${exampleIndex}-${rep}-${randomUUID()}`;

              this.options.log.info(
                `🔧 Running task "${resolvedDataset.name}" on dataset "${datasetId}" (exampleIndex=${exampleIndex}, repetition=${rep})`
              );

              const { taskOutput, traceId } = await withTaskSpan(
                resolvedDataset.name,
                {
                  attributes: {
                    'dataset.name': resolvedDataset.name,
                    'dataset.id': datasetId,
                  },
                },
                async () => {
                  const _traceId = getCurrentTraceId();
                  const _taskOutput = await task(example, {
                    exampleIndex,
                    repetition: rep,
                    runKey: {
                      execution_id: this.options.executionId ?? experimentId,
                      experiment_id: experimentId,
                      dataset_id: datasetId,
                      model: this.options.model.id ?? 'unknown',
                      example_id: example.id ?? String(exampleIndex),
                      repetition: rep,
                    },
                  });
                  return {
                    taskOutput: _taskOutput,
                    traceId: _traceId,
                  };
                }
              );

              const transcript = isTranscript(taskOutput) ? taskOutput : undefined;
              // Prefer the trace id the task itself surfaced (e.g. converse's response
              // trace_id) over the eval client's own task-span trace id. See #276308. Each turn
              // of a transcript has its own traces, so the last turn's stands for the run.
              const taskOrClientTraceId =
                (taskOutput as { traceId?: string })?.traceId ||
                (transcript && getTranscriptTurns(transcript).at(-1)?.trace_ids.at(-1)) ||
                traceId;

              runs[runKey] = {
                exampleIndex,
                ...(example.id !== undefined && { exampleId: example.id }),
                repetition: rep,
                input: example.input,
                expected: example.output ?? null,
                metadata: example.metadata ?? {},
                output: taskOutput,
                traceId: taskOrClientTraceId,
              };

              if (this.options.onTaskComplete) {
                try {
                  await this.options.onTaskComplete({
                    experimentId,
                    experimentName,
                    datasetId,
                    datasetName: resolvedDataset.name,
                    taskRun: runs[runKey],
                    exampleId: example.id ?? String(exampleIndex),
                  });
                } catch (err) {
                  this.options.log.warning(
                    `Task result export failed for experiment "${experimentName}" (example=${exampleIndex}, repetition=${rep}): ${err}`
                  );
                }
              }

              this.options.log.info(
                `🧠 Evaluating run (exampleIndex=${exampleIndex}, repetition=${rep}) with ${evaluators.length} evaluators`
              );

              const results = await Promise.all(
                evaluators.map(async (evaluator) => {
                  this.options.log.info(
                    `🧠 Evaluating run (exampleIndex=${exampleIndex}, repetition=${rep}) with evaluator "${evaluator.name}"`
                  );
                  if (transcript) {
                    const scoped = await evaluateTranscript({
                      evaluator,
                      example,
                      transcript,
                      runEvaluate: (params) =>
                        withEvaluatorSpan(evaluator.name, {}, async () => {
                          const evaluatorTraceId = getCurrentTraceId();
                          return { result: await evaluator.evaluate(params), evaluatorTraceId };
                        }),
                    });
                    this.options.log.info(
                      `✅ Evaluator "${scoped.name}" on run (exampleIndex=${exampleIndex}, repetition=${rep}) completed`
                    );
                    return {
                      evaluatorName: scoped.name,
                      direction: evaluator.direction,
                      result: scoped.result,
                      evaluatorTraceId: scoped.evaluatorTraceId,
                      kind: evaluator.kind,
                      model: evaluator.getModel?.(),
                      version: evaluator.getVersion?.(),
                      turnResults: scoped.turnResults,
                    };
                  }
                  const { result, evaluatorTraceId } = await withEvaluatorSpan(
                    evaluator.name,
                    {},
                    async () => {
                      const _traceId = getCurrentTraceId();
                      const _result = await evaluator.evaluate({
                        input: example.input,
                        output: {
                          ...taskOutput,
                          traceId: taskOrClientTraceId,
                        },
                        expected: example.output ?? null,
                        metadata: example.metadata ?? {},
                      });
                      return {
                        result: _result,
                        evaluatorTraceId: _traceId,
                      };
                    }
                  );
                  this.options.log.info(
                    `✅ Evaluator "${evaluator.name}" on run (exampleIndex=${exampleIndex}, repetition=${rep}) completed`
                  );
                  return {
                    evaluatorName: evaluator.name,
                    direction: evaluator.direction,
                    result,
                    evaluatorTraceId,
                    kind: evaluator.kind,
                    // Read after `evaluate` so evaluators that learn their model from
                    // the `_evaluate` response have it by now.
                    model: evaluator.getModel?.(),
                    version: evaluator.getVersion?.(),
                    turnResults: undefined,
                  };
                })
              );

              for (const {
                evaluatorName,
                direction,
                result,
                evaluatorTraceId,
                kind,
                model,
                version,
                turnResults,
              } of results) {
                const evalRun = {
                  name: evaluatorName,
                  ...(version && { version }),
                  result,
                  experimentRunId: runKey,
                  traceId: evaluatorTraceId,
                  exampleId: example.id,
                  direction,
                  kind,
                  ...(model && { model }),
                  ...(turnResults && { turnResults }),
                };
                evaluationRuns.push(evalRun);

                if (this.options.onEvaluationComplete) {
                  try {
                    await this.options.onEvaluationComplete({
                      experimentId,
                      experimentName,
                      datasetId,
                      datasetName: resolvedDataset.name,
                      taskRun: runs[runKey],
                      evaluationRun: evalRun,
                      exampleId: example.id ?? String(exampleIndex),
                    });
                  } catch (err) {
                    this.options.log.warning(
                      `Incremental score export failed for experiment "${experimentName}" (example=${exampleIndex}, repetition=${rep}): ${err}`
                    );
                  }
                }
              }
            })
          );
        });
      }

      // A failing job fails the experiment straight away. Nothing cancels the other jobs, so
      // they keep running in the background (until the worker shuts down) and may report
      // after the hook, which runs either way.
      try {
        await Promise.all(runJobs);
      } finally {
        if (this.options.onExperimentComplete) {
          try {
            await this.options.onExperimentComplete({ experimentId });
          } catch (err) {
            this.options.log.warning(
              `Experiment completion hook failed for experiment "${experimentName}": ${err}`
            );
          }
        }
      }

      const { missingScores, failedTranscripts, allFailed } = findUncoveredRuns({
        runs,
        evaluationRuns,
        expectedRunCount: selectedExamples.length * repetitions,
      });
      if (failedTranscripts.length > 0) {
        this.options.log.warning(
          `Experiment "${experimentName}": ${failedTranscripts.length} multi-turn run(s) recorded a failure: ${failedTranscripts.join(', ')}`
        );
      }
      if (allFailed) {
        throw new Error(
          `Experiment "${experimentName}": every multi-turn run failed: ${failedTranscripts.join(', ')}`
        );
      }
      // Without evaluators, no run is expected to have a score.
      if (evaluators.length > 0) {
        const singleTurnGaps = missingScores.filter(({ multiTurn }) => !multiTurn);
        const multiTurnGaps = missingScores.filter(({ multiTurn }) => multiTurn);
        if (singleTurnGaps.length > 0) {
          this.options.log.warning(
            `Experiment "${experimentName}": ${singleTurnGaps.length} run(s) got no score from any evaluator: ${singleTurnGaps
              .map(({ label }) => label)
              .join(', ')}`
          );
        }
        if (multiTurnGaps.length > 0) {
          throw new Error(
            `Coverage check failed for experiment "${experimentName}": ${multiTurnGaps.length} run(s) produced no result or no score: ${multiTurnGaps
              .map(({ label }) => label)
              .join(', ')}`
          );
        }
      }

      this.options.log.info(`✅ Experiment ${experimentId} completed`);

      const result: DatasetRunResult = {
        id: experimentId,
        experimentName,
        datasetId,
        datasetName: resolvedDataset.name,
        datasetDescription: resolvedDataset.description,
        runs,
        evaluationRuns,
        experimentMetadata: {
          ...experimentMetadata,
          model: this.options.model,
          executionId: this.options.executionId,
        },
      };

      this.datasetRunResults.push(result);
      return result;
    });
  }

  async getDatasetRunResults(): Promise<DatasetRunResult[]> {
    return this.datasetRunResults;
  }
}
