/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { AnyIDataStreamClient, ClientSearchRequest } from '@kbn/data-streams';
import type { EvaluationScoreDocument, IngestScoresRequestBody } from '@kbn/evals-common';
import { EvaluationIndices } from '@kbn/evals-common';

export interface IngestFailure {
  index: number;
  status: number;
  reason: string;
}

export interface WriteResult {
  ingested: number;
  conflicted: number;
  failed: IngestFailure[];
}

const DEFAULT_SUITE_ID = 'unknown-suite';
type DataStreamSearchResponse = Awaited<ReturnType<AnyIDataStreamClient['search']>>;

// `@kbn/data-streams` rejects any `_id` containing this separator.
const RESERVED_ID_SEPARATOR = '::';
// What encode emits for `:`
const ENCODED_COLON = '%3A';

/**
 * Escapes `%` and `:` so the part can no longer contribute a reserved separator.
 */
const encodeIdPart = (part: string): string => part.replace(/%/g, '%25').replace(/:/g, ENCODED_COLON);

const toIdPart = (part: string | number): string => {
  const value = String(part);
  return value.includes(RESERVED_ID_SEPARATOR) || value.includes(ENCODED_COLON)
    ? encodeIdPart(value)
    : value;
};

export const computeScoreDocumentId = (document: EvaluationScoreDocument): string => {
  const suiteId = document.metadata?.suite_id ?? DEFAULT_SUITE_ID;
  return [
    document.experiment_id,
    suiteId,
    document.task.model.id,
    document.example.dataset.id,
    document.example.id,
    document.evaluator.name,
    document.task.repetition_index,
  ]
    .map(toIdPart)
    .join('-');
};

type IngestScore = IngestScoresRequestBody['scores'][number];

/**
 * Resolves the model a single score's evaluator judged with. A model sent per score
 * wins; a `code` evaluator invoked none, so it stays unattributed; anything else
 * falls back to the request's `evaluator_model` so callers predating per-evaluator
 * attribution keep writing the same documents.
 */
const resolveScoreEvaluatorModel = (
  evaluator: IngestScore['evaluator'],
  requestEvaluatorModel: IngestScoresRequestBody['evaluator_model']
): IngestScoresRequestBody['evaluator_model'] | undefined => {
  if (evaluator.model) {
    return evaluator.model;
  }
  if (evaluator.kind === 'code') {
    return undefined;
  }
  return requestEvaluatorModel;
};

const toEvaluationScoreDocuments = (
  request: IngestScoresRequestBody,
  timestamp: string,
  spaceIds: string[]
): Array<{ _id: string } & EvaluationScoreDocument> => {
  return request.scores.map((score) => {
    const evaluatorModel = resolveScoreEvaluatorModel(score.evaluator, request.evaluator_model);
    const payload: EvaluationScoreDocument = {
      '@timestamp': timestamp,
      experiment_id: request.experiment_id,
      experiment_name: request.experiment_name,
      space_ids: spaceIds,
      example: {
        id: score.example.id,
        index: score.example.index,
        input: score.example.input,
        metadata: score.example.metadata,
        dataset: score.example.dataset,
      },
      task: {
        trace_id: score.task.trace_id,
        repetition_index: score.task.repetition_index,
        output: score.task.output,
        model: request.task_model,
      },
      evaluator: {
        name: score.evaluator.name,
        ...(score.evaluator.version != null && { version: score.evaluator.version }),
        score: score.evaluator.score,
        label: score.evaluator.label,
        explanation: score.evaluator.explanation,
        metadata: score.evaluator.metadata,
        trace_id: score.evaluator.trace_id,
        direction: score.evaluator.direction,
        ...(score.evaluator.kind != null && { kind: score.evaluator.kind }),
        ...(evaluatorModel != null && { model: evaluatorModel }),
      },
      metadata: {
        execution_id: request.metadata.execution_id ?? request.experiment_id,
        ...(request.metadata.suite_id != null && { suite_id: request.metadata.suite_id }),
        total_repetitions: request.metadata.total_repetitions,
        hostname: request.metadata.hostname,
        ...(request.metadata.git != null && {
          git: {
            branch: request.metadata.git.branch ?? null,
            commit_sha: request.metadata.git.commit_sha ?? null,
          },
        }),
        ...(request.metadata.ci != null && { ci: request.metadata.ci }),
      },
    };

    return {
      _id: computeScoreDocumentId(payload),
      ...payload,
    };
  });
};

export class EvaluationScoreService {
  constructor(
    private readonly logger: Logger,
    private readonly coreDataStreams: DataStreamsStart,
    private readonly esClient: ElasticsearchClient
  ) {}

  private async getClient(): Promise<AnyIDataStreamClient> {
    return this.coreDataStreams.initializeClient(EvaluationIndices.SCORES);
  }

  public async search(request: ClientSearchRequest): Promise<DataStreamSearchResponse> {
    const client = await this.getClient();
    return client.search(request);
  }

  /** Makes every score written so far searchable, including those written with `waitForRefresh: false`. */
  async refresh(): Promise<void> {
    const { _shards: shards } = await this.esClient.indices.refresh({
      index: EvaluationIndices.SCORES,
      // Nothing to refresh before the first score is written.
      ignore_unavailable: true,
      allow_no_indices: true,
    });
    // The refresh API answers 200 even when some shards fail, leaving their scores unsearchable.
    if (shards && shards.failed > 0) {
      const reasons = (shards.failures ?? []).map(({ reason }) => reason.reason ?? reason.type);
      throw new Error(
        `Refreshing evaluation scores failed on ${shards.failed} of ${shards.total} shards${
          reasons.length > 0 ? `: ${reasons.join(', ')}` : ''
        }`
      );
    }
  }

  async write(
    request: IngestScoresRequestBody,
    spaceIds: string[],
    { waitForRefresh = true }: { waitForRefresh?: boolean } = {}
  ): Promise<WriteResult> {
    if (request.scores.length === 0) {
      return { ingested: 0, conflicted: 0, failed: [] };
    }

    const timestamp = new Date().toISOString();
    const documents = toEvaluationScoreDocuments(request, timestamp, spaceIds);
    const client = await this.getClient();
    const response = await client.create({
      documents,
      refresh: waitForRefresh ? 'wait_for' : false,
    });

    let conflicted = 0;
    const failed: IngestFailure[] = [];

    response.items.forEach((item, index) => {
      const createItem = item.create;
      const status = createItem?.status;
      if (!status) {
        failed.push({
          index,
          status: 500,
          reason: 'unknown failure reason',
        });
        return;
      }

      if (status === 409) {
        conflicted += 1;
        return;
      }

      if (status < 200 || status >= 300) {
        failed.push({
          index,
          status,
          reason: createItem.error?.reason ?? createItem.error?.type ?? 'unknown failure reason',
        });
      }
    });

    if (failed.length > 0) {
      this.logger.warn(
        `Score ingestion had ${failed.length} failure(s): ${failed.map((f) => f.reason).join('; ')}`
      );
    }

    return {
      ingested: documents.length - conflicted - failed.length,
      conflicted,
      failed,
    };
  }
}
