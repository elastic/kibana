/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ENTITY_LATEST, getEntitiesAlias } from '@kbn/entity-store/server';
import { fetchCriticalityRiskCounts } from '../../../../../../public/entity_analytics/components/overview/asset_criticality_section/asset_criticality_distribution_query';

const NAMESPACE = `scout-asset-criticality-${Date.now()}`;
const ENTITY_INDEX = getEntitiesAlias(ENTITY_LATEST, NAMESPACE);

interface SeededEntity {
  name: string;
  criticality?: string;
  level?: string;
  groupLevel?: string;
  resolvedTo?: string;
}

const toDocument = ({ name, criticality, level, groupLevel, resolvedTo }: SeededEntity) => ({
  '@timestamp': new Date().toISOString(),
  entity: {
    id: `host:${name}`,
    name,
    EngineMetadata: { Type: 'host' },
    ...(level && { risk: { calculated_level: level } }),
    ...((groupLevel || resolvedTo) && {
      relationships: {
        resolution: {
          ...(resolvedTo && { resolved_to: `host:${resolvedTo}` }),
          ...(groupLevel && { risk: { calculated_level: groupLevel } }),
        },
      },
    }),
  },
  ...(criticality && { asset: { criticality } }),
});

const ENTITIES: SeededEntity[] = [
  { name: 'extreme-1', criticality: 'extreme_impact', level: 'Critical' },
  { name: 'low-1', criticality: 'low_impact', level: 'High' },
  // No criticality: counted as unassigned. No risk level: counted as Unknown.
  { name: 'plain-1', level: 'Low' },
  { name: 'plain-2' },
  // A group: its main entity is low impact, but its alias is extreme impact, so the group is
  // extreme impact, at the group's risk level.
  { name: 'group-main', criticality: 'low_impact', level: 'Low', groupLevel: 'Critical' },
  { name: 'group-alias', criticality: 'extreme_impact', level: 'Low', resolvedTo: 'group-main' },
  // A group whose main entity has no criticality, but its alias is high impact: it moves out of
  // unassigned too, and keeps the main entity's risk level since the group has none of its own.
  { name: 'group-unassigned-main', level: 'Medium' },
  {
    name: 'group-unassigned-alias',
    criticality: 'high_impact',
    level: 'Low',
    resolvedTo: 'group-unassigned-main',
  },
  // An alias whose main entity doc is missing: not a resolved entity, so counted nowhere.
  { name: 'orphan-alias', criticality: 'extreme_impact', level: 'High', resolvedTo: 'missing' },
];

apiTest.describe('Asset criticality distribution', { tag: [...tags.stateful.classic] }, () => {
  apiTest.beforeAll(async ({ esClient }) => {
    await esClient.indices.create({
      index: ENTITY_INDEX,
      settings: { index: { mode: 'lookup' } },
      mappings: {
        properties: {
          '@timestamp': { type: 'date' },
          asset: { properties: { criticality: { type: 'keyword' } } },
          entity: {
            properties: {
              id: { type: 'keyword' },
              name: { type: 'keyword' },
              EngineMetadata: { properties: { Type: { type: 'keyword' } } },
              risk: { properties: { calculated_level: { type: 'keyword' } } },
              relationships: {
                properties: {
                  resolution: {
                    properties: {
                      resolved_to: { type: 'keyword' },
                      risk: { properties: { calculated_level: { type: 'keyword' } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    await esClient.bulk({
      refresh: 'wait_for',
      operations: ENTITIES.flatMap((entity) => [
        { index: { _index: ENTITY_INDEX, _id: `host:${entity.name}` } },
        toDocument(entity),
      ]),
    });
  });

  apiTest.afterAll(async ({ esClient }) => {
    await esClient.indices.delete({ index: ENTITY_INDEX, ignore_unavailable: true });
  });

  apiTest(
    'counts each entity group once, at the highest criticality among its members and at the group risk level',
    async ({ esClient }) => {
      const counts = await fetchCriticalityRiskCounts(
        { namespace: NAMESPACE, concreteEntityIndexName: ENTITY_INDEX },
        async (steps) => {
          const { columns, values } = await esClient.esql.query({ query: steps.join('\n') });
          return values.map((row) =>
            Object.fromEntries(columns.map(({ name }, index) => [name, row[index]]))
          );
        }
      );

      // 6 entity groups in total: the moved groups appear only in their new level, not in both.
      expect(counts).toStrictEqual({
        // The group moved here from low impact, and counts at its own risk level.
        extreme_impact: { Critical: 2 },
        // The group moved here from unassigned.
        high_impact: { Medium: 1 },
        low_impact: { High: 1 },
        unassigned: { Low: 1, Unknown: 1 },
      });
    }
  );
});
