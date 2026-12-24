/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Model as InferenceModel } from '@kbn/inference-common';
import type { IngestScoresRequestBodyInput } from '@kbn/evals-common';
import { isTranscript, limitTranscriptSize } from '@kbn/evals-runner';
import type { SomeDevLog } from '@kbn/some-dev-log';
import type { BuildkiteCiMetadata } from './ci_metadata';
import type { GitMetadata } from './git_metadata';
import type {
  EvaluationCompleteEvent,
  DatasetRunResult,
  EvaluatorKind,
  TaskCompleteEvent,
} from '../types';

// TODO: Keep this in sync with `buildScoreDocuments` in `@kbn/evals-runner`, the
// workflow/plugin implementation of the same score-ingestion contract. The two are
// separate builders that can drift silently and already differ in evaluator naming
// (`Factuality` here vs `correctness.factuality` there); the intended fix is to
// converge this SDK path onto `buildScoreDocuments`.
const MAX_INGEST_BATCH_SIZE = 1000;
const MAX_TURN_SCORE_BATCH_SIZE = 5000;
// Transcripts can be up to a megabyte each, so few go in one request to stay under the body limit.
const MAX_TRANSCRIPT_BATCH_SIZE = 4;
// The route accepts 5 MB. The rest is left for the fields every request repeats.
const MAX_REQUEST_ITEM_BYTES = 4.5 * 1024 * 1024;

type IngestScore = IngestScoresRequestBodyInput['scores'][number];
type IngestTurnScore = NonNullable<IngestScoresRequestBodyInput['turn_scores']>[number];
type IngestTranscript = NonNullable<IngestScoresRequestBodyInput['transcripts']>[number];

type BuildIngestRequestSource =
  | { kind: 'event'; event: EvaluationCompleteEvent }
  | { kind: 'task'; event: TaskCompleteEvent }
  | { kind: 'experiments'; experiments: DatasetRunResult[] };

interface BuildIngestRequestArgs {
  taskModel: InferenceModel;
  evaluatorModel: InferenceModel;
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
  score?: IngestScore;
  turnScores?: IngestTurnScore[];
  transcript?: IngestTranscript;
}

/** Narrows an inference model to the `{ id, family?, provider? }` shape scores are stamped with. */
export function toScoreModel(
  model: InferenceModel
): IngestScoresRequestBodyInput['task_model'] | undefined {
  if (!model.id) {
    return undefined;
  }
  return {
    id: model.id,
    ...(model.family && { family: model.family }),
    ...(model.provider && { provider: model.provider }),
  };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === 'object' && !Array.isArray(value);

/** The SDK names evaluator kinds `LLM`/`CODE`; the ingest API uses lowercase. */
const toIngestKind = (kind: EvaluatorKind): IngestScore['evaluator']['kind'] =>
  kind === 'LLM' ? 'llm' : 'code';

const toExampleRef = (
  event: Pick<EvaluationCompleteEvent, 'exampleId' | 'taskRun' | 'datasetId' | 'datasetName'>
) => ({
  id: event.exampleId,
  index: event.taskRun.exampleIndex,
  dataset: { id: event.datasetId, name: event.datasetName },
});

function buildScorePayload(event: EvaluationCompleteEvent): IngestScore {
  const { taskRun, evaluationRun } = event;
  // A transcript is stored once on its own, and the score points to it.
  const taskOutput =
    isPlainObject(taskRun.output) && !isTranscript(taskRun.output) ? taskRun.output : undefined;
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
      ...(result?.label !== undefined && { label: result.label }),
      ...(result?.explanation !== undefined && { explanation: result.explanation }),
      ...(isPlainObject(result?.metadata) && { metadata: result.metadata }),
      ...(evaluationRun.traceId !== undefined && { trace_id: evaluationRun.traceId }),
      direction: evaluationRun.direction,
      ...(evaluationRun.kind !== undefined && { kind: toIngestKind(evaluationRun.kind) }),
      ...(evaluationRun.model !== undefined && { model: evaluationRun.model }),
    },
  };
}

function buildTurnScorePayloads(event: EvaluationCompleteEvent): IngestTurnScore[] {
  const { taskRun, evaluationRun } = event;
  return (evaluationRun.turnResults ?? []).map(
    ({ conversationId, turnId, turnIndex, traceIds, result, evaluatorTraceId }) => ({
      example: toExampleRef(event),
      task: { repetition_index: taskRun.repetition },
      conversation: { key: conversationId },
      turn: { id: turnId, index: turnIndex, trace_ids: traceIds },
      evaluator: {
        name: evaluationRun.name,
        ...(evaluationRun.version !== undefined && { version: evaluationRun.version }),
        ...(result.score !== undefined && { score: result.score }),
        ...(result.label !== undefined && { label: result.label }),
        ...(result.explanation != null && { explanation: result.explanation.slice(0, 4096) }),
        ...(isPlainObject(result.metadata) && { metadata: result.metadata }),
        ...(evaluatorTraceId != null && { trace_id: evaluatorTraceId }),
        direction: evaluationRun.direction,
        ...(evaluationRun.kind !== undefined && { kind: toIngestKind(evaluationRun.kind) }),
        ...(evaluationRun.model !== undefined && { model: evaluationRun.model }),
      },
    })
  );
}

function buildTranscriptPayload(event: TaskCompleteEvent): IngestTranscript | undefined {
  const { taskRun } = event;
  if (!isTranscript(taskRun.output)) {
    return undefined;
  }
  // Shortened here as well as on the server, which rejects a body over its limit before it can
  // shorten anything. One that still doesn't fit is sent as it is, so the rejection is reported.
  const limited = limitTranscriptSize(taskRun.output);
  return {
    example: toExampleRef(event),
    task: {
      repetition_index: taskRun.repetition,
      ...(taskRun.traceId != null && { trace_id: taskRun.traceId }),
    },
    transcript: limited.status === 'ok' ? limited.transcript : taskRun.output,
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

const toBuildableScore = (event: EvaluationCompleteEvent): BuildableScore => ({
  experimentId: event.experimentId,
  experimentName: event.experimentName,
  score: buildScorePayload(event),
  turnScores: buildTurnScorePayloads(event),
});

const getTranscriptsFromExperiment = (experiment: DatasetRunResult): BuildableScore[] =>
  Object.entries(experiment.runs ?? {}).flatMap(([runKey, taskRun]) => {
    const exampleId = (experiment.evaluationRuns ?? []).find(
      ({ experimentRunId }) => experimentRunId === runKey
    )?.exampleId;
    const transcript = buildTranscriptPayload({
      experimentId: experiment.id,
      experimentName: experiment.experimentName,
      datasetId: experiment.datasetId,
      datasetName: experiment.datasetName ?? experiment.datasetId,
      taskRun,
      exampleId: exampleId ?? String(taskRun.exampleIndex),
    });
    return transcript
      ? [{ experimentId: experiment.id, experimentName: experiment.experimentName, transcript }]
      : [];
  });

function buildScores(source: BuildIngestRequestSource): BuildableScore[] {
  if (source.kind === 'event') {
    return [toBuildableScore(source.event)];
  }

  if (source.kind === 'task') {
    const transcript = buildTranscriptPayload(source.event);
    return transcript
      ? [
          {
            experimentId: source.event.experimentId,
            experimentName: source.event.experimentName,
            transcript,
          },
        ]
      : [];
  }

  return source.experiments.flatMap((experiment) => [
    ...getEventsFromExperiment(experiment).map(toBuildableScore),
    ...getTranscriptsFromExperiment(experiment),
  ]);
}

interface IngestBatch {
  scores: IngestScore[];
  turnScores: IngestTurnScore[];
  transcripts: IngestTranscript[];
}

/**
 * Splits items into requests by count and by size. An item too large for any request is sent on
 * its own, so the server's rejection is reported.
 */
const toBatches = ({ scores, turnScores, transcripts }: IngestBatch): IngestBatch[] => {
  const position = { scores: 0, turnScores: 0, transcripts: 0 };
  const batches: IngestBatch[] = [];

  while (
    position.scores < scores.length ||
    position.turnScores < turnScores.length ||
    position.transcripts < transcripts.length
  ) {
    let bytes = 0;
    const take = <T>(items: T[], key: keyof typeof position, maxCount: number): T[] => {
      const start = position[key];
      while (position[key] < items.length && position[key] - start < maxCount) {
        const size = Buffer.byteLength(JSON.stringify(items[position[key]]), 'utf8') + 1;
        if (bytes > 0 && bytes + size > MAX_REQUEST_ITEM_BYTES) break;
        bytes += size;
        position[key] += 1;
      }
      return items.slice(start, position[key]);
    };
    batches.push({
      scores: take(scores, 'scores', MAX_INGEST_BATCH_SIZE),
      turnScores: take(turnScores, 'turnScores', MAX_TURN_SCORE_BATCH_SIZE),
      transcripts: take(transcripts, 'transcripts', MAX_TRANSCRIPT_BATCH_SIZE),
    });
  }
  return batches;
};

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

  const requestsByExperiment = new Map<string, IngestBatch & { experimentName?: string }>();

  for (const { experimentId, experimentName, score, turnScores, transcript } of scores) {
    const existing = requestsByExperiment.get(experimentId) ?? {
      experimentName,
      scores: [],
      turnScores: [],
      transcripts: [],
    };
    if (score) existing.scores.push(score);
    if (turnScores) existing.turnScores.push(...turnScores);
    if (transcript) existing.transcripts.push(transcript);
    requestsByExperiment.set(experimentId, existing);
  }

  const requests: IngestScoresRequestBodyInput[] = [];

  for (const [experimentId, { experimentName, ...items }] of requestsByExperiment) {
    const gitInfo = {
      ...(gitMetadata.branch != null && { branch: gitMetadata.branch }),
      ...(gitMetadata.commitSha != null && { commit_sha: gitMetadata.commitSha }),
    };

    for (const batch of toBatches(items)) {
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
        scores: batch.scores,
        ...(batch.turnScores.length > 0 && { turn_scores: batch.turnScores }),
        ...(batch.transcripts.length > 0 && { transcripts: batch.transcripts }),
      });
    }
  }

  return requests;
}
