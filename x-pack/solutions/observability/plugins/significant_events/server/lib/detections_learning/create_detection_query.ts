/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { deriveQueryType } from '@kbn/streams-schema';
import { HIGH_SEVERITY_THRESHOLD, type StreamQuery } from '@kbn/significant-events-schema';
import type { NightshiftSource } from '@kbn/nightshift-shared';
import { v4 as uuidv4 } from 'uuid';
import type { KnowledgeIndicatorClient } from '../knowledge_indicators';
import { canQueryBeRuleBacked } from '../significant_events/alerting/significant_events_alerting_context';
import { EsqlQueryValidationError } from '../significant_events/validate_esql_query';
import { validateDetectionEsql } from './validate_detection_esql';

export interface DetectionQueryInput {
  title: string;
  description: string;
  esql: string;
  severity_score: number;
  evidence?: string[];
  id?: string;
  expires_at?: string;
}

export class DetectionQueryRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DetectionQueryRejectedError';
  }
}

/**
 * Validates one detection query and saves it through the knowledge-indicator client.
 * Filter-only MATCH queries are rule-backed by that client. STATS queries are stored only.
 */
export const createDetectionQuery = async ({
  kiClient,
  source,
  queryInput,
  esClient,
  signal,
  requestTimeoutMs,
}: {
  kiClient: KnowledgeIndicatorClient;
  source: NightshiftSource;
  queryInput: DetectionQueryInput;
  esClient: ElasticsearchClient;
  signal?: AbortSignal;
  requestTimeoutMs?: number;
}): Promise<{ id: string; rule_backed: boolean }> => {
  if (queryInput.severity_score < HIGH_SEVERITY_THRESHOLD) {
    throw new DetectionQueryRejectedError(
      `severity_score must be at least ${HIGH_SEVERITY_THRESHOLD} to save a detection query`
    );
  }

  try {
    await validateDetectionEsql({
      esqlQuery: queryInput.esql,
      viewName: source.view_name,
      esClient,
      signal,
      requestTimeoutMs,
    });
  } catch (error) {
    if (error instanceof EsqlQueryValidationError) {
      throw new DetectionQueryRejectedError(error.message);
    }
    throw error;
  }

  const query: StreamQuery = {
    id: queryInput.id ?? uuidv4(),
    type: deriveQueryType(queryInput.esql),
    title: queryInput.title,
    description: queryInput.description,
    esql: { query: queryInput.esql },
    severity_score: queryInput.severity_score,
    evidence: queryInput.evidence,
    expires_at: queryInput.expires_at,
  };
  await kiClient.upsertQuery(source.id, query);
  return {
    id: query.id,
    rule_backed: canQueryBeRuleBacked({ type: query.type, esql: query.esql }),
  };
};
