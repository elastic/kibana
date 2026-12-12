/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregatedFeature,
  QueryLink,
  VisualizationLink,
} from '@kbn/significant-events-schema';
import type {
  KnowledgeIndicatorFeature,
  KnowledgeIndicatorQuery,
  KnowledgeIndicatorVisualization,
} from './types';

export const visualizationLinkToKnowledgeIndicatorVisualization = ({
  visualization,
  source_id,
}: VisualizationLink): KnowledgeIndicatorVisualization => ({
  kind: 'visualization',
  visualization,
  source_id,
});

export const featureToKnowledgeIndicatorFeature = (
  feature: AggregatedFeature
): KnowledgeIndicatorFeature => {
  return {
    kind: 'feature',
    feature,
  };
};

export const queryLinkToKnowledgeIndicatorQuery = (
  queryLink: QueryLink
): KnowledgeIndicatorQuery => {
  const { query, rule_backed, rule_id, source_id } = queryLink;

  return {
    kind: 'query',
    query,
    rule: {
      backed: rule_backed,
      id: rule_id,
    },
    source_id,
  };
};
