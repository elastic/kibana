/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregatedFeature,
  Feature,
  KnowledgeIndicatorVisualization as VisualizationDefinition,
  StreamQuery,
} from '@kbn/significant-events-schema';

export type SearchKnowledgeIndicatorsKind = 'feature' | 'query' | 'visualization';

export interface SearchKnowledgeIndicatorsInput {
  /**
   * Optional: if omitted, search across all accessible sources.
   */
  source_ids?: string[];

  /**
   * Optional: free-text search (best-effort across stored fields).
   */
  search_text?: string;

  /**
   * What to return.
   * - ['query'] enables "queries-only KIs".
   * - default is empty array (or omitted), which returns features and queries. Visualizations are
   *   returned only when `kind` names them.
   */
  kind?: SearchKnowledgeIndicatorsKind[];

  /**
   * Optional feature filters.
   */
  feature_types?: Array<Feature['type']>;
  feature_ids?: string[];

  /**
   * Optional query filters.
   */
  query_types?: Array<StreamQuery['type']>;
  query_ids?: string[];
  rule_ids?: string[];
  rule_backed?: boolean;

  /**
   * Optional visualization filters.
   */
  visualization_ids?: string[];

  /**
   * One-based result page and page size.
   */
  page?: number;
  per_page?: number;
}

export interface SearchKnowledgeIndicatorsOutput {
  knowledge_indicators: SearchKnowledgeIndicator[];
  page: number;
  per_page: number;
  returned: number;
  total: number;
  has_more: boolean;
  next_page: number | null;
}

export interface TopologySeedResolution {
  featureIds: string[];
  selectedFeatureUuids: string[];
}

/**
 * A feature or query KI, as the Nightshift UI lists them. Visualization KIs are left out on purpose:
 * the UI does not show them, so its code can keep treating "not a feature" as a query.
 */
export type KnowledgeIndicator = KnowledgeIndicatorFeature | KnowledgeIndicatorQuery;

/** Any KI the search can return, visualizations included. */
export type SearchKnowledgeIndicator = KnowledgeIndicator | KnowledgeIndicatorVisualization;

export interface KnowledgeIndicatorFeature {
  kind: 'feature';
  feature: AggregatedFeature;
}

export interface KnowledgeIndicatorQuery {
  kind: 'query';
  query: StreamQuery;
  rule: {
    backed: boolean;
    id: string;
  };
  source_id: string;
}

export interface KnowledgeIndicatorVisualization {
  kind: 'visualization';
  visualization: VisualizationDefinition;
  source_id: string;
}
