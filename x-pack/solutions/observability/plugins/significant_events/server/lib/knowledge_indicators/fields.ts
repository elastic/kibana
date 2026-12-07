/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// ===== Root-level shared fields =====

export const TIMESTAMP = '@timestamp';
export const ID = 'id';
export const REVISION_ID = 'revision_id';
export const TYPE = 'type';
export const TITLE = 'title';
export const DESCRIPTION = 'description';
export const TAGS = 'tags';
export const SOURCE_ID = 'source.id';
/** Stamped by `IDataStreamClient.create({ space })`; never part of our own mapping. */
export const SPACE_IDS = 'kibana.space_ids';
export const SEARCH_EMBEDDING = 'search_embedding';
export const EXCLUDED = 'excluded';
export const RUN_ID = 'run_id';

// ===== Feature-specific fields =====

export const FEATURE_SUBTYPE = 'feature.subtype';
export const FEATURE_SLUG = 'feature.slug';
export const FEATURE_TYPE = 'feature.type';

// ===== Query-specific fields =====

export const QUERY_ESQL = 'query.esql';
export const QUERY_TYPE = 'query.query_type';
export const QUERY_RULE_BACKED = 'query.rule_backed';
export const QUERY_RULE_ID = 'query.rule_id';

// ===== Visualization-specific fields =====

export const VISUALIZATION_ESQL = 'visualization.esql';
export const VISUALIZATION_CHART_TYPE = 'visualization.chart_type';

// ===== Discriminator values =====

export const KI_TYPE_FEATURE = 'feature' as const;
export const KI_TYPE_QUERY = 'query' as const;
export const KI_TYPE_VISUALIZATION = 'visualization' as const;

export type KnowledgeIndicatorType =
  | typeof KI_TYPE_FEATURE
  | typeof KI_TYPE_QUERY
  | typeof KI_TYPE_VISUALIZATION;
