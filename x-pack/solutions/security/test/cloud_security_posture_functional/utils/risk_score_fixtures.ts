/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import type { SecurityTelemetryFtrProviderContext } from '../config.base';

/** The risk score index of the default space, as written by the risk engine. */
export const RISK_SCORE_INDEX = 'risk-score.risk-score-default';

type RiskScoreEntityType = 'host' | 'user' | 'service';
const RISK_SCORE_ENTITY_TYPES: readonly RiskScoreEntityType[] = ['host', 'user', 'service'];

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/** The risk score fields the graph reads, with the types of security_solution's `riskScoreFieldMap`. */
const getRiskScoreIndexMappings = (): Record<string, MappingProperty> => ({
  '@timestamp': { type: 'date' },
  ...Object.fromEntries(
    RISK_SCORE_ENTITY_TYPES.map((entityType): [string, MappingProperty] => [
      entityType,
      {
        properties: {
          name: { type: 'keyword' },
          risk: {
            properties: {
              id_field: { type: 'keyword' },
              id_value: { type: 'keyword' },
              score_type: { type: 'keyword' },
              calculated_level: { type: 'keyword' },
              calculated_score: { type: 'float' },
              calculated_score_norm: { type: 'float' },
            },
          },
        },
      },
    ])
  ),
});

interface SeedReferenceScoreOptions {
  entityType: RiskScoreEntityType;
  /** The entity's `entity.id`, e.g. `host:origin-pinned-server`. */
  entityId: string;
  /** The entity's name, e.g. `origin-pinned-server`. */
  name: string;
  /** The normalized score, which the graph reads. */
  score: number;
  level: string;
  /** `resolution` is the score of a resolution group, anything else the entity's own score. */
  scoreType?: 'base' | 'resolution';
  timestamp: Date;
}

/**
 * Seeds the risk score documents the graph measures a risk score change from (the last score in
 * the 2 hours before its time range) and cleans them up. The risk engine is not installed in the
 * functional tests, so the index is created here, with the risk engine's field types, when it does
 * not exist: ES|QL needs the id fields to be keywords and the scores to be numbers, which dynamic
 * mappings would not give. Only what was created here is deleted.
 */
export const createRiskScoreFixtures = ({
  getService,
}: Pick<SecurityTelemetryFtrProviderContext, 'getService'>) => {
  const es = getService('es');
  const seededIds: string[] = [];
  let createdIndex = false;

  const ensureIndex = async (): Promise<void> => {
    if (await es.indices.exists({ index: RISK_SCORE_INDEX })) return;
    await es.indices.create({
      index: RISK_SCORE_INDEX,
      mappings: { properties: getRiskScoreIndexMappings() },
    });
    createdIndex = true;
  };

  const seedReferenceScore = async ({
    entityType,
    entityId,
    name,
    score,
    level,
    scoreType = 'base',
    timestamp,
  }: SeedReferenceScoreOptions): Promise<void> => {
    const { _id: documentId } = await es.index({
      index: RISK_SCORE_INDEX,
      // `create` also works when the risk engine made this a data stream, which only accepts it.
      op_type: 'create',
      document: {
        '@timestamp': timestamp.toISOString(),
        [entityType]: {
          name,
          risk: {
            id_field: 'entity.id',
            id_value: entityId,
            score_type: scoreType,
            calculated_score: score,
            calculated_score_norm: score,
            calculated_level: level,
          },
        },
      },
      refresh: true,
    });
    seededIds.push(documentId);
  };

  /** Deletes the documents seeded since the last call. */
  const deleteSeededScores = async (): Promise<void> => {
    if (seededIds.length === 0) return;
    await es.deleteByQuery({
      index: RISK_SCORE_INDEX,
      query: { ids: { values: seededIds } },
      refresh: true,
      conflicts: 'proceed',
      ignore_unavailable: true,
    });
    seededIds.length = 0;
  };

  /** Deletes the index when `ensureIndex` created it. */
  const removeCreatedIndex = async (): Promise<void> => {
    if (!createdIndex) return;
    await es.indices.delete({ index: RISK_SCORE_INDEX }, { ignore: [404] });
    createdIndex = false;
  };

  return { ensureIndex, seedReferenceScore, deleteSeededScores, removeCreatedIndex };
};

/**
 * The time of a reference score for a graph whose range starts at `rangeStartMs`: `minutesBefore`
 * minutes before the start. The graph reads the 2 hours before its start, so the default of 60
 * minutes is inside that window and anything over 120 is outside.
 */
export const getReferenceScoreTime = (rangeStartMs: number, minutesBefore = 60): Date =>
  new Date(rangeStartMs - minutesBefore * MINUTE_MS);
