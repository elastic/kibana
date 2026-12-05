/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { Feature, FeatureUpsert, MetricDefinition } from '@kbn/significant-events-schema';
import {
  METRIC_DEFINITION_FEATURE_TYPE,
  parseMetricDefinition,
} from '@kbn/significant-events-schema';
import { definitionId } from '../bindings/build_bindings';

export const MAX_DEFINITIONS_PER_SOURCE = 200;

/** The two KI client calls the store needs, so tests can pass a fake. */
export interface DefinitionKiClient {
  getFeatures(
    sourceId: string,
    options: { type: string[]; limit?: number }
  ): Promise<{ hits: Feature[] } | Feature[]>;
  bulk(
    sourceId: string,
    operations: Array<
      { index: { feature: FeatureUpsert } } | { delete: { type: 'feature'; id: string } }
    >
  ): Promise<{ applied: number; skipped: number }>;
}

export interface StoreResult {
  written: number;
  unchanged: number;
  deleted: number;
  overflow: number;
}

/** Fields that change on every run and must not count as a definition change. */
const VOLATILE: ReadonlyArray<keyof MetricDefinition> = ['produced_by', 'preview_record'];

const stable = (definition: MetricDefinition): Partial<MetricDefinition> => {
  const copy: Partial<MetricDefinition> = { ...definition };
  for (const key of VOLATILE) delete copy[key];
  return copy;
};

/** Higher for catalog bindings with a passing preview; agent-made definitions start lower. */
export const definitionConfidence = (definition: MetricDefinition): number => {
  const base = definition.origin === 'catalog' ? 90 : 60;
  return definition.checks.preview === 'pass' ? base : base - 30;
};

const describe = (definition: MetricDefinition): string => {
  const entity = definition.entity.name_field ? ` per ${definition.entity.name_field}` : '';
  return `${definition.signal} from ${definition.field}${entity}`.slice(0, 1000);
};

export const toFeature = (definition: MetricDefinition): FeatureUpsert => ({
  id: definitionId(definition),
  type: METRIC_DEFINITION_FEATURE_TYPE,
  subtype: definition.origin,
  title: definition.signal,
  description: describe(definition),
  confidence: definitionConfidence(definition),
  properties: definition as unknown as Record<string, unknown>,
  tags: [definition.symptom_class, definition.origin],
});

/**
 * Replaces a source's stored definitions of one origin with `definitions`: writes new and changed
 * ids, leaves unchanged ones, deletes ids that are gone, and keeps at most the cap, most confident
 * first. Definitions are durable: no expiry, they live until the next run replaces them.
 */
export const storeDefinitions = async ({
  kiClient,
  sourceId,
  origin,
  definitions,
}: {
  kiClient: DefinitionKiClient;
  sourceId: string;
  origin: MetricDefinition['origin'];
  definitions: MetricDefinition[];
}): Promise<StoreResult> => {
  const response = await kiClient.getFeatures(sourceId, {
    type: [METRIC_DEFINITION_FEATURE_TYPE],
    limit: 10_000,
  });
  const existing = (Array.isArray(response) ? response : response.hits)
    .map((feature) => parseMetricDefinition(feature))
    .filter((parsed) => parsed.ok && parsed.definition.origin === origin)
    .map((parsed) => (parsed.ok ? { id: parsed.id, definition: parsed.definition } : undefined))
    .filter((item): item is { id: string; definition: MetricDefinition } => item !== undefined);
  const existingById = new Map(existing.map((item) => [item.id, item.definition]));

  const ranked = [...definitions].sort(
    (left, right) => definitionConfidence(right) - definitionConfidence(left)
  );
  const kept = ranked.slice(0, MAX_DEFINITIONS_PER_SOURCE);
  const keptIds = new Set(kept.map(definitionId));

  const writes = kept.filter((definition) => {
    const prior = existingById.get(definitionId(definition));
    return !prior || !isEqual(stable(prior), stable(definition));
  });
  const deletes = existing.filter(({ id }) => !keptIds.has(id));

  await kiClient.bulk(sourceId, [
    ...writes.map((definition) => ({ index: { feature: toFeature(definition) } })),
    ...deletes.map(({ id }) => ({ delete: { type: 'feature' as const, id } })),
  ]);
  return {
    written: writes.length,
    unchanged: kept.length - writes.length,
    deleted: deletes.length,
    overflow: ranked.length - kept.length,
  };
};
