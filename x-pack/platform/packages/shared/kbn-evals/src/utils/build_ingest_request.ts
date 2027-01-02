/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IngestScoresRequestBodyInput } from '@kbn/evals-common';
import type { SomeDevLog } from '@kbn/some-dev-log';
import type { BuildkiteCiMetadata } from './ci_metadata';
import type { GitMetadata } from './git_metadata';
import type { EvaluationCompleteEvent, DatasetRunResult, EvaluatorKind } from '../types';
import type { EvalModel } from './build_model_from_connector';

// TODO: Keep this in sync with `buildScoreDocuments` in `@kbn/evals-runner`, the
// workflow/plugin implementation of the same score-ingestion contract. The two are
// separate builders that can drift silently and already differ in evaluator naming
// (`Factuality` here vs `correctness.factuality` there); the intended fix is to
// converge this SDK path onto `buildScoreDocuments`.
const MAX_INGEST_BATCH_SIZE = 1000;

// Length caps on `IngestScoresRequestBody.scores[].evaluator` (ingest_scores_route.schema.yaml).
// `ingestScores` parses the request client-side, so one over-long value rejects the whole request
// and the score never lands. Judges routinely write explanations past 4096 characters.
export const MAX_SCORE_EXPLANATION_LENGTH = 4096;
export const MAX_SCORE_LABEL_LENGTH = 256;
const TRUNCATION_SUFFIX = '… [truncated]';

/**
 * Clamps a string to the ingest schema's `max(n)`. Zod counts UTF-16 code units, the same as
 * `String.prototype.length`, so slicing by `length` keeps the result within the cap.
 */
export const clampToIngestLimit = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  let head = value.slice(0, maxLength - TRUNCATION_SUFFIX.length);
  // Do not leave a lone high surrogate at the cut.
  if (/[\uD800-\uDBFF]$/.test(head)) {
    head = head.slice(0, -1);
  }
  return `${head}${TRUNCATION_SUFFIX}`;
};

const clampNullable = <T extends string | null | undefined>(value: T, maxLength: number): T =>
  (typeof value === 'string' ? clampToIngestLimit(value, maxLength) : value) as T;

type IngestScore = IngestScoresRequestBodyInput['scores'][number];

type BuildIngestRequestSource =
  | { kind: 'event'; event: EvaluationCompleteEvent }
  | { kind: 'experiments'; experiments: DatasetRunResult[] };

interface BuildIngestRequestArgs {
  taskModel: EvalModel;
  evaluatorModel: EvalModel;
  repetitions: number;
  hostName: string;
  gitMetadata: GitMetadata;
  suiteId?: string;
  executionId?: string;
  buildkiteMetadata?: BuildkiteCiMetadata;
  spaceIds?: string[];
  log?: Pick<SomeDevLog, 'warning'>;
  source: BuildIngestRequestSource;
}

interface BuildableScore {
  experimentId: string;
  experimentName?: string;
  score: IngestScore;
}

/** Narrows an eval model to the `{ id, family?, provider?, reasoning_effort? }` shape scores are stamped with. */
export function toScoreModel(
  model: EvalModel
): IngestScoresRequestBodyInput['task_model'] | undefined {
  if (!model.id) {
    return undefined;
  }
  return {
    id: model.id,
    ...(model.family && { family: model.family }),
    ...(model.provider && { provider: model.provider }),
    ...(model.reasoningEffort && { reasoning_effort: model.reasoningEffort }),
  };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** The SDK names evaluator kinds `LLM`/`CODE`; the ingest API uses lowercase. */
const toIngestKind = (kind: EvaluatorKind): IngestScore['evaluator']['kind'] =>
  kind === 'LLM' ? 'llm' : 'code';

function buildScorePayload(event: EvaluationCompleteEvent): IngestScore {
  const { taskRun, evaluationRun } = event;
  const taskOutput = isPlainObject(taskRun.output) ? taskRun.output : undefined;
  const result = evaluationRun.result;

  return {
    example: {
      id: event.exampleId,
      index: taskRun.exampleIndex,
      ...(isPlainObject(taskRun.input) && { input: taskRun.input }),
      ...(isPlainObject(taskRun.metadata) && { metadata: taskRun.metadata }),
      dataset: {
        id: event.datasetId,
        name: event.datasetName,
      },
    },
    task: {
      repetition_index: taskRun.repetition,
      ...(taskRun.traceId != null && { trace_id: taskRun.traceId }),
      ...(taskOutput && { output: taskOutput }),
    },
    evaluator: {
      name: evaluationRun.name,
      ...(evaluationRun.version !== undefined && { version: evaluationRun.version }),
      ...(result?.score !== undefined && { score: result.score }),
      ...(result?.label !== undefined && {
        label: clampNullable(result.label, MAX_SCORE_LABEL_LENGTH),
      }),
      ...(result?.explanation !== undefined && {
        explanation: clampNullable(result.explanation, MAX_SCORE_EXPLANATION_LENGTH),
      }),
      ...(isPlainObject(result?.metadata) && { metadata: result.metadata }),
      ...(evaluationRun.traceId !== undefined && { trace_id: evaluationRun.traceId }),
      direction: evaluationRun.direction,
      ...(evaluationRun.kind !== undefined && { kind: toIngestKind(evaluationRun.kind) }),
      ...(evaluationRun.model !== undefined && { model: evaluationRun.model }),
    },
  };
}

function getEventsFromExperiment(experiment: DatasetRunResult): EvaluationCompleteEvent[] {
  const events: EvaluationCompleteEvent[] = [];
  const runs = experiment.runs ?? {};
  const evaluationRuns = experiment.evaluationRuns ?? [];
  const datasetName = experiment.datasetName ?? experiment.datasetId;

  for (const evaluationRun of evaluationRuns) {
    const taskRun = runs[evaluationRun.experimentRunId];
    if (!taskRun) {
      continue;
    }

    events.push({
      experimentId: experiment.id,
      experimentName: experiment.experimentName,
      datasetId: experiment.datasetId,
      datasetName,
      taskRun,
      evaluationRun,
      exampleId: evaluationRun.exampleId ?? String(taskRun.exampleIndex),
    });
  }

  return events;
}

function buildScores(source: BuildIngestRequestSource): BuildableScore[] {
  if (source.kind === 'event') {
    return [
      {
        experimentId: source.event.experimentId,
        experimentName: source.event.experimentName,
        score: buildScorePayload(source.event),
      },
    ];
  }

  return source.experiments.flatMap((experiment) =>
    getEventsFromExperiment(experiment).map((event) => ({
      experimentId: event.experimentId,
      experimentName: event.experimentName,
      score: buildScorePayload(event),
    }))
  );
}

export function buildIngestRequest({
  taskModel,
  evaluatorModel,
  repetitions,
  hostName,
  gitMetadata,
  suiteId,
  executionId,
  buildkiteMetadata,
  spaceIds,
  log,
  source,
}: BuildIngestRequestArgs): IngestScoresRequestBodyInput[] {
  const taskModelPayload = toScoreModel(taskModel);
  const evaluatorModelPayload = toScoreModel(evaluatorModel);
  const scores = buildScores(source);

  if (!taskModelPayload || !evaluatorModelPayload) {
    if (scores.length > 0) {
      log?.warning?.(`Skipped ${scores.length} score(s) due to missing model id`);
    }
    return [];
  }

  const requestsByExperiment = new Map<
    string,
    { experimentName?: string; scores: IngestScore[] }
  >();

  for (const { experimentId, experimentName, score } of scores) {
    const existing = requestsByExperiment.get(experimentId) ?? { experimentName, scores: [] };
    existing.scores.push(score);
    requestsByExperiment.set(experimentId, existing);
  }

  const requests: IngestScoresRequestBodyInput[] = [];

  for (const [experimentId, { experimentName, scores: experimentScores }] of requestsByExperiment) {
    const gitInfo = {
      ...(gitMetadata.branch != null && { branch: gitMetadata.branch }),
      ...(gitMetadata.commitSha != null && { commit_sha: gitMetadata.commitSha }),
    };

    for (let offset = 0; offset < experimentScores.length; offset += MAX_INGEST_BATCH_SIZE) {
      const chunk = experimentScores.slice(offset, offset + MAX_INGEST_BATCH_SIZE);
      requests.push({
        experiment_id: experimentId,
        ...(experimentName != null && { experiment_name: experimentName }),
        ...(spaceIds != null && spaceIds.length > 0 && { space_ids: spaceIds }),
        task_model: taskModelPayload,
        evaluator_model: evaluatorModelPayload,
        metadata: {
          execution_id: executionId ?? experimentId,
          ...(suiteId != null && { suite_id: suiteId }),
          total_repetitions: repetitions,
          hostname: hostName,
          ...(Object.keys(gitInfo).length > 0 && { git: gitInfo }),
          ...(buildkiteMetadata != null && { ci: buildkiteMetadata }),
        },
        scores: chunk,
      });
    }
  }

  return requests;
}
