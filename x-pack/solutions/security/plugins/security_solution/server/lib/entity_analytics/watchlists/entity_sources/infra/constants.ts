/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// TODO: Migrate to a watchlist-specific base index name once naming is decided.
// Using PRIVMON_BASE_INDEX_NAME for now as integration source indices are shared.
import { PRIVMON_BASE_INDEX_NAME } from '@kbn/security-solution-entity-analytics-common';

export const integrationsSourceIndex = (namespace: string, integrationName: string) =>
  `${PRIVMON_BASE_INDEX_NAME}.sources.${integrationName}-${namespace}`;

export const INTEGRATION_TYPES = ['entityanalytics_okta', 'entityanalytics_ad'] as const;
export type IntegrationType = (typeof INTEGRATION_TYPES)[number];

// The entity source types that can be created, updated, or removed as a rule-based data source.
// Excludes `entity_analytics_integration`, which is only ever managed by an integration and never settable directly.
export const RuleBasedSourceType = {
  store: 'store',
  index: 'index',
} as const;
export type RuleBasedSourceType = (typeof RuleBasedSourceType)[keyof typeof RuleBasedSourceType];
export const RULE_BASED_SOURCE_TYPES = Object.values(RuleBasedSourceType) as [
  RuleBasedSourceType,
  ...RuleBasedSourceType[],
];

export const STREAM_INDEX_PATTERNS: Record<IntegrationType, (namespace: string) => string> = {
  entityanalytics_okta: (namespace) => `logs-entityanalytics_okta.user-${namespace}`,
  entityanalytics_ad: (namespace) => `logs-entityanalytics_ad.user-${namespace}`,
};

export const getStreamPatternFor = (integration: IntegrationType, namespace: string): string =>
  STREAM_INDEX_PATTERNS[integration](namespace);

export const oktaLastFullSyncMarkersIndex = (namespace: string) =>
  `logs-entityanalytics_okta.entity-${namespace}`;

/**
 * Index that carries the full-sync `completed`/`started` markers for a given integration.
 * Used by `integrations.syncMarkerIndex` on `entity_analytics_integration` sources — without
 * it, deletion detection never runs for that source (see sync_markers.ts).
 */
export const getLastFullSyncMarkersIndex = (
  namespace: string,
  integration: IntegrationType
): string => {
  if (integration === 'entityanalytics_ad') {
    return getStreamPatternFor(integration, namespace);
  }
  return oktaLastFullSyncMarkersIndex(namespace);
};
