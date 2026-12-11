/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Shared types for the maintainer scoring runtime path. */

import type { AssetCriticalityLevel } from '@kbn/entity-store/common';
import type { AlertSourceCounts } from './tally_alert_sources';
import type { EntityRiskScoreRecord } from '../../../../../../common/api/entity_analytics/common';

export interface StoredRisk {
  calculated_level?: string;
  calculated_score?: number;
  calculated_score_norm?: number;
}

/** Minimal entity fields required for modifier application, and the scores the store holds. */
export interface RiskScoreModifierEntity {
  entity?: {
    id?: string;
    attributes?: {
      watchlists?: string[];
    };
    risk?: StoredRisk;
    relationships?: {
      resolution?: {
        resolved_to?: string;
        risk?: StoredRisk;
      };
    };
  };
  asset?: {
    criticality?: AssetCriticalityLevel | null;
  };
  /**
   * EUID of the group member whose criticality set `asset.criticality` (the
   * first member holding the max level, on ties). Only set by the
   * resolution-group aggregation, where the level is the max across members
   * and would otherwise be unattributable; store entities never carry it
   * (the scored entity is its own criticality holder).
   */
  criticalityContributorEUID?: string;
}

export interface StoredRiskSource {
  calculated_level?: unknown;
  calculated_score?: unknown;
  calculated_score_norm?: unknown;
}

/**
 * Loose entity-store `_source` boundary shape. `unknown` fields are variably
 * typed; `normalizeModifierEntity` is the single normalizer to the strict
 * `RiskScoreModifierEntity`. Keep this type loose — only widen at the boundary.
 */
export interface EntityStoreModifierSource {
  entity?: {
    id?: string;
    attributes?: { watchlists?: unknown };
    risk?: StoredRiskSource;
    relationships?: { resolution?: { resolved_to?: unknown; risk?: StoredRiskSource } };
  };
  asset?: { criticality?: unknown } | null;
}

/** Shared scored page shape used across scoring loops. */
export interface ScoredEntityPage {
  entityIds: string[];
  scores: EntityRiskScoreRecord[];
  entities: Map<string, RiskScoreModifierEntity>;
  /** Alerts of this page per source, split by whether the entity is in the store. */
  alertSources: AlertSourceCounts;
}

/** Common summary fields returned by scorer modules. */
export interface StepResult {
  pagesProcessed: number;
  scoresWrittenRiskIndex: number;
  scoresWrittenEntityStore: number;
  scoresFailed: number;
}

/** Phase 2 scoring summary with optional skip reason. */
export interface ResolutionStepResult extends StepResult {
  skippedReason?: 'no_alias_groups';
  scores: Record<string, number>;
  scoresUnchangedInStore: number;
}
