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
import { composeDocumentId } from '../shared/document_id';
import { DEFAULT_SUITE_ID, toScoreRunFields } from './score_run_fields';
import { EMPTY_WRITE_RESULT, summarizeCreateResponse, type WriteResult } from './write_result';

export type { IngestFailure, WriteResult } from './write_result';

type DataStreamSearchResponse = Awaited<ReturnType<AnyIDataStreamClient['search']>>;

export const computeScoreDocumentId = (document: EvaluationScoreDocument): string => {
  const suiteId = document.metadata?.suite_id ?? DEFAULT_SUITE_ID;
  return composeDocumentId([
    document.experiment_id,
    suiteId,
    document.task.model.id,
    document.example.dataset.id,
    document.example.id,
    document.evaluator.name,
    document.task.repetition_index,
  ]);
};

type IngestScore = IngestScoresRequestBody['scores'][number];

/**
 * Resolves the model a single score's evaluator judged with. A model sent per score
 * wins; a `code` evaluator invoked none, so it stays unattributed; anything else
 * falls back to the request's `evaluator_model` so callers predating per-evaluator
 * attribution keep writing the same documents.
 */
export const resolveScoreEvaluatorModel = (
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
      ...toScoreRunFields(request, timestamp, spaceIds),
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
        ...(score.task.error != null && { error: score.task.error }),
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
      return EMPTY_WRITE_RESULT;
    }

    const timestamp = new Date().toISOString();
    const documents = toEvaluationScoreDocuments(request, timestamp, spaceIds);
    const client = await this.getClient();
    const response = await client.create({
      documents,
      refresh: waitForRefresh ? 'wait_for' : false,
    });

    return summarizeCreateResponse({
      response,
      documentCount: documents.length,
      logger: this.logger,
      label: 'Score',
    });
  }
}
