/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { AnyIDataStreamClient, ClientSearchRequest } from '@kbn/data-streams';
import type { IngestScoresRequestBody, IngestTurnScore, Model } from '@kbn/evals-common';
import { EvaluationIndices } from '@kbn/evals-common';
import { createHash } from 'node:crypto';
import { resolveScoreEvaluatorModel } from '../scores/evaluation_score_service';
import {
  DEFAULT_SUITE_ID,
  toScoreRunFields,
  type ScoreRunFields,
} from '../scores/score_run_fields';
import {
  EMPTY_WRITE_RESULT,
  summarizeCreateResponse,
  type WriteResult,
} from '../scores/write_result';

export interface TurnScoreDocument extends ScoreRunFields {
  example: IngestTurnScore['example'];
  task: { repetition_index: number; model: Model };
  conversation: IngestTurnScore['conversation'];
  turn: IngestTurnScore['turn'];
  evaluator: Omit<IngestTurnScore['evaluator'], 'model'> & { model?: Model };
}

type DataStreamSearchResponse = Awaited<ReturnType<AnyIDataStreamClient['search']>>;

/**
 * Identifies one turn score, so a retried ingest writes it once. The evaluator name is the
 * derived name of the example score, so two scopes of one evaluator don't collide. Hashed,
 * since ids and names can contain any separator and together exceed the 512-byte id limit.
 */
export const computeTurnScoreDocumentId = (document: TurnScoreDocument): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        document.experiment_id,
        document.metadata?.suite_id ?? DEFAULT_SUITE_ID,
        document.task.model.id,
        document.example.dataset.id,
        document.example.id,
        document.evaluator.name,
        document.task.repetition_index,
        document.conversation.key,
        document.turn.id,
      ]),
      'utf8'
    )
    .digest('hex');

const toTurnScoreDocuments = (
  request: IngestScoresRequestBody,
  turnScores: IngestTurnScore[],
  timestamp: string,
  spaceIds: string[]
): Array<{ _id: string } & TurnScoreDocument> => {
  const runFields = toScoreRunFields(request, timestamp, spaceIds);
  return turnScores.map((turnScore) => {
    const evaluatorModel = resolveScoreEvaluatorModel(turnScore.evaluator, request.evaluator_model);
    const document: TurnScoreDocument = {
      ...runFields,
      example: turnScore.example,
      task: { repetition_index: turnScore.task.repetition_index, model: request.task_model },
      conversation: turnScore.conversation,
      turn: turnScore.turn,
      evaluator: {
        ...turnScore.evaluator,
        ...(evaluatorModel != null ? { model: evaluatorModel } : {}),
      },
    };
    return { _id: computeTurnScoreDocumentId(document), ...document };
  });
};

/** Writes and reads the scores of individual turns of multi-turn examples. */
export class TurnScoreService {
  constructor(
    private readonly logger: Logger,
    private readonly coreDataStreams: DataStreamsStart
  ) {}

  private async getClient(): Promise<AnyIDataStreamClient> {
    return this.coreDataStreams.initializeClient(EvaluationIndices.TURN_SCORES);
  }

  public async search(request: ClientSearchRequest): Promise<DataStreamSearchResponse> {
    const client = await this.getClient();
    return client.search(request);
  }

  async write(
    request: IngestScoresRequestBody,
    spaceIds: string[],
    { waitForRefresh = true }: { waitForRefresh?: boolean } = {}
  ): Promise<WriteResult> {
    const turnScores = request.turn_scores ?? [];
    if (turnScores.length === 0) {
      return EMPTY_WRITE_RESULT;
    }

    const documents = toTurnScoreDocuments(request, turnScores, new Date().toISOString(), spaceIds);
    const client = await this.getClient();
    const response = await client.create({
      documents,
      refresh: waitForRefresh ? 'wait_for' : false,
    });

    return summarizeCreateResponse({
      response,
      documentCount: documents.length,
      logger: this.logger,
      label: 'Turn score',
    });
  }
}
