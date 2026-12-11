/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KnowledgeIndicatorReader } from '../../../knowledge_indicators/contract/knowledge_indicator_reader';

const FEATURE_TYPES = ['entity', 'dependency', 'infrastructure'];
const MAX_FEATURES = 80;
const MAX_QUERIES = 60;

/** Entities, dependencies and detection queries that other sources in the space already know. */
export const getLogKnowledge = async ({
  reader,
  sourceIds,
  sourceTitles,
  types = FEATURE_TYPES,
}: {
  reader: KnowledgeIndicatorReader;
  sourceIds: string[];
  sourceTitles: ReadonlyMap<string, string>;
  types?: string[];
}) => {
  const [features, queries] = await Promise.all([
    reader.listFeatures({ sourceIds, types }),
    reader.listQueries({ sourceIds }),
  ]);
  return {
    sources: sourceIds.map((id) => ({ id, title: sourceTitles.get(id) })),
    features_total: features.length,
    features: features
      .filter(({ properties }) => properties.origin !== 'metrics')
      .slice(0, MAX_FEATURES)
      .map(({ uuid, source_id: sourceId, type, subtype, title, properties, filter }) => ({
        ki_id: uuid,
        source_id: sourceId,
        type,
        subtype,
        title,
        properties,
        filter,
      })),
    queries_total: queries.length,
    queries: queries
      .slice(0, MAX_QUERIES)
      .map(({ query, source_id: sourceId, rule_backed: ruleBacked }) => ({
        ki_id: query.id,
        source_id: sourceId,
        title: query.title,
        esql: query.esql.query,
        severity_score: query.severity_score,
        rule_backed: ruleBacked,
      })),
  };
};
