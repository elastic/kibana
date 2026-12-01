/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * EA vision prototype: the Overview's numbers, computed from the same corpus the mock data loader
 * puts in the entity store, so they agree with All entities. Time-window signals come live from the
 * tile queries instead (see `use_overview_signals`).
 */

import { getRiskLevel } from '../../../../common/entity_analytics/risk_engine/risk_levels';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import type { CriticalityLevelWithUnassigned } from '../../../../common/entity_analytics/asset_criticality/types';
import {
  sourcesForIdentity,
  watchlistsForIdentity,
  watchlistsForRecord,
} from '../../../../common/entity_analytics/ea_vision/corpus';
import {
  buildCorpusEntitiesWith,
  eventFieldsFor,
  identityFieldsFor,
  type GetEuid,
  type StoreEntityType,
} from '../../../../common/entity_analytics/ea_vision/entities';

export interface OverviewEntity {
  /** EUID of the main entity. */
  id: string;
  name: string;
  type: StoreEntityType;
  risk: number;
  level: EntityRiskLevels;
  delta24h: number;
  criticality: CriticalityLevelWithUnassigned;
  watchlists: string[];
  alerts: number;
  sources: string[];
  isNewToCritical: boolean;
  /** Identity fields of the main record, to find its events. */
  identityDoc: Record<string, unknown>;
}

export interface OverviewData {
  entities: OverviewEntity[];
  recordCount: number;
}

export const RISK_LEVELS: EntityRiskLevels[] = ['Critical', 'High', 'Moderate', 'Low', 'Unknown'];
export const CRITICALITY_LEVELS: CriticalityLevelWithUnassigned[] = [
  'extreme_impact',
  'high_impact',
  'medium_impact',
  'low_impact',
  'unassigned',
];

export const isHighRisk = (level: EntityRiskLevels) => level === 'Critical' || level === 'High';

export const buildOverviewData = (getEuid: GetEuid): OverviewData => {
  const corpus = buildCorpusEntitiesWith(getEuid);
  const entities = corpus
    .filter(({ resolvedTo }) => !resolvedTo)
    .map(({ record, identity, entityId, type }): OverviewEntity => {
      const risk = identity?.riskScore ?? record.riskScore;
      return {
        id: entityId,
        name: record.name,
        type,
        risk,
        level: getRiskLevel(risk),
        delta24h: identity?.riskDelta24h ?? record.riskDelta24h,
        criticality: identity?.criticality ?? record.criticality,
        watchlists: identity ? watchlistsForIdentity(identity.id) : watchlistsForRecord(record),
        alerts: identity?.alerts ?? record.alerts,
        sources: identity ? sourcesForIdentity(identity.id) : [record.source],
        isNewToCritical: identity?.isNewToCritical ?? false,
        identityDoc: { ...identityFieldsFor(record), ...eventFieldsFor(record) },
      };
    });
  return { entities, recordCount: corpus.length };
};

/** Deterministic 0–1 noise per key, so the trend looks the same on every load. */
const noise = (key: string) => {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
};

/** An entity's score `daysAgo`: yesterday is today minus its 24h change, earlier days wander off it. */
const scoreOn = (entity: OverviewEntity, daysAgo: number) => {
  if (daysAgo === 0) return entity.risk;
  const yesterday = entity.risk - entity.delta24h;
  const drift = (noise(`${entity.id}:${daysAgo}`) - 0.6) * 12 * Math.min(1, (daysAgo - 1) / 4);
  return Math.min(99.5, Math.max(1, yesterday + drift));
};

/** How much an entity's score moved over the last `days`; one day is its 24h change. */
export const getRiskChange = (entity: OverviewEntity, days: number) =>
  entity.risk - scoreOn(entity, days);

export interface TrendPoint {
  x: number;
  high: number;
  critical: number;
}

const DAY_MS = 24 * 3_600_000;

/** High-risk (high + critical) and critical entities per day, oldest first, today last. */
export const getHighRiskTrend = (entities: OverviewEntity[], days = 30): TrendPoint[] => {
  const today = Date.now();
  return Array.from({ length: days }, (_, i) => {
    const daysAgo = days - 1 - i;
    const levels = entities.map((entity) => getRiskLevel(scoreOn(entity, daysAgo)));
    return {
      x: today - daysAgo * DAY_MS,
      high: levels.filter(isHighRisk).length,
      critical: levels.filter((level) => level === 'Critical').length,
    };
  });
};

export type RiskLevelTrendPoint = { x: number } & Record<EntityRiskLevels, number>;

/** Entities at each risk level per day, oldest first, today last. Unscored entities stay unscored. */
export const getRiskLevelTrend = (entities: OverviewEntity[], days = 30): RiskLevelTrendPoint[] => {
  const today = Date.now();
  return Array.from({ length: days }, (_, i) => {
    const daysAgo = days - 1 - i;
    const point: RiskLevelTrendPoint = {
      x: today - daysAgo * DAY_MS,
      Critical: 0,
      High: 0,
      Moderate: 0,
      Low: 0,
      Unknown: 0,
    };
    entities.forEach((entity) => {
      point[entity.level === 'Unknown' ? 'Unknown' : getRiskLevel(scoreOn(entity, daysAgo))]++;
    });
    return point;
  });
};

/** The Risk landscape's review queue: the riskiest scored entities. */
export const getReviewQueue = (entities: OverviewEntity[], size = 10) =>
  entities
    .filter(({ level }) => level !== 'Unknown')
    .sort((a, b) => b.risk - a.risk)
    .slice(0, size);

const REVIEWED_KEY = 'securitySolution.entityAnalytics.reviewedEntities';

export const getReviewedIds = (): Set<string> => {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(REVIEWED_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
};

export const countByLevel = (entities: OverviewEntity[]) => {
  const critical = entities.filter(({ level }) => level === 'Critical').length;
  const high = entities.filter(({ level }) => level === 'High').length;
  return { critical, high, total: entities.length };
};
