/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { DataStreamsStart } from '@kbn/core-data-streams-server';
import type { AnyIDataStreamClient, ClientSearchRequest } from '@kbn/data-streams';
import type {
  IngestScoresRequestBody,
  IngestTranscript,
  Model,
  Transcript,
  TranscriptFailurePhase,
} from '@kbn/evals-common';
import { EvaluationIndices } from '@kbn/evals-common';
import {
  DEFAULT_SUITE_ID,
  toScoreRunFields,
  type ScoreRunFields,
} from '../scores/score_run_fields';
import {
  EMPTY_WRITE_RESULT,
  summarizeCreateResponse,
  type IngestFailure,
  type WriteResult,
} from '../scores/write_result';
import { limitTranscriptSize, MAX_TRANSCRIPT_BYTES } from './limit_transcript_size';
import { composeDocumentId } from '../shared/document_id';

export interface TranscriptStats {
  conversation_count: number;
  turn_count: number;
  failed_turn_count: number;
  failure_phase?: TranscriptFailurePhase;
  truncated: boolean;
  size_bytes: number;
}

export interface TranscriptDocument extends ScoreRunFields {
  example: IngestTranscript['example'];
  task: { trace_id?: string; repetition_index: number; model: Model };
  transcript: Transcript;
  stats: TranscriptStats;
}

type DataStreamSearchResponse = Awaited<ReturnType<AnyIDataStreamClient['search']>>;

/**
 * Identifies the transcript of one example repetition. Score documents of the same example
 * and repetition share every part of it, which is how they point to their transcript.
 */
export const computeTranscriptDocumentId = (
  document: Pick<TranscriptDocument, 'experiment_id' | 'metadata' | 'example'> & {
    task: Pick<TranscriptDocument['task'], 'model' | 'repetition_index'>;
  }
): string =>
  composeDocumentId([
    document.experiment_id,
    document.metadata?.suite_id ?? DEFAULT_SUITE_ID,
    document.task.model.id,
    document.example.dataset.id,
    document.example.id,
    document.task.repetition_index,
  ]);

const toStats = (
  transcript: Transcript,
  truncated: boolean,
  sizeBytes: number
): TranscriptStats => {
  const turns = transcript.conversations.flatMap(
    ({ turns: conversationTurns }) => conversationTurns
  );
  return {
    conversation_count: transcript.conversations.length,
    turn_count: turns.length,
    failed_turn_count: turns.filter(({ status }) => status !== 'completed').length,
    ...(transcript.failure ? { failure_phase: transcript.failure.phase } : {}),
    truncated,
    size_bytes: sizeBytes,
  };
};

/** Writes and reads the transcripts of multi-turn examples. */
export class TranscriptService {
  constructor(
    private readonly logger: Logger,
    private readonly coreDataStreams: DataStreamsStart,
    private readonly maxTranscriptBytes: number = MAX_TRANSCRIPT_BYTES
  ) {}

  private async getClient(): Promise<AnyIDataStreamClient> {
    return this.coreDataStreams.initializeClient(EvaluationIndices.TRANSCRIPTS);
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
    const transcripts = request.transcripts ?? [];
    if (transcripts.length === 0) {
      return EMPTY_WRITE_RESULT;
    }

    const runFields = toScoreRunFields(request, new Date().toISOString(), spaceIds);
    const rejected: IngestFailure[] = [];
    const documents: Array<{ _id: string } & TranscriptDocument> = [];
    const documentIndices: number[] = [];

    transcripts.forEach((item, index) => {
      const limited = limitTranscriptSize(item.transcript, this.maxTranscriptBytes);
      if (limited.status === 'too_large') {
        rejected.push({
          index,
          status: 400,
          reason: `Transcript is ${limited.sizeBytes} bytes after shortening, over the ${this.maxTranscriptBytes} byte limit`,
        });
        return;
      }
      const document: TranscriptDocument = {
        ...runFields,
        example: item.example,
        task: {
          ...(item.task.trace_id ? { trace_id: item.task.trace_id } : {}),
          repetition_index: item.task.repetition_index,
          model: request.task_model,
        },
        transcript: limited.transcript,
        stats: toStats(limited.transcript, limited.truncated, limited.sizeBytes),
      };
      documents.push({ _id: computeTranscriptDocumentId(document), ...document });
      documentIndices.push(index);
    });

    if (documents.length === 0) {
      return { ingested: 0, conflicted: 0, failed: rejected };
    }

    const client = await this.getClient();
    const response = await client.create({
      documents,
      refresh: waitForRefresh ? 'wait_for' : false,
    });
    const written = summarizeCreateResponse({
      response,
      documentCount: documents.length,
      logger: this.logger,
      label: 'Transcript',
    });

    return {
      ...written,
      failed: [
        ...rejected,
        ...written.failed.map((failure) => ({ ...failure, index: documentIndices[failure.index] })),
      ].sort((a, b) => a.index - b.index),
    };
  }
}
