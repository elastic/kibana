/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappingProperty } from '@elastic/elasticsearch/lib/api/types';
import type { ESQLSearchResponse } from '@kbn/es-types';
import { ENTITY_LATEST, getEntitiesAlias } from '@kbn/entity-store/server';
import type { EsClient } from '@kbn/scout-security';
import { apiTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { getRiskScoreTimeSeriesIndex } from '../../../../../../common/entity_analytics/risk_engine';
import {
  buildRiskSpikeDetailsQuery,
  readRiskSpikeDetails,
} from '../../../../../../public/entity_analytics/components/overview/risk_posture/queries/risk_spike_movers_query';

/*
 * The entities behind a spike, between two moments of the 7 day chart
 *
 * | entity.id     | 72 hours ago          | 24 hours ago               | result                               |
 * |---------------|-----------------------|----------------------------|--------------------------------------|
 * | host:up       | Moderate 60           | Critical 90                | moved in (+30)                       |
 * | host:up2      | Low 30                | High 75                    | moved in (+45)                       |
 * | host:new      | no doc                | High 80                    | moved in (+80)                       |
 * | host:grp      | own Low, group Low 30 | own Low, group Critical 85 | moved in (+55): the group wins       |
 * | host:stay     | High 70               | High 72                    | no change                            |
 * | host:down     | Critical 95           | Moderate 50                | moved out                            |
 * | host:alias    | Low 20                | High 85                    | resolves to host:up: not counted     |
 * | host:nameless | no doc                | High 90                    | no entity name: not counted          |
 * | host:ghost    | no doc                | High 90                    | not in the entity store: not counted |
 * | host:bulk-1..8| Low 40                | High 45                    | moved in (+5): more than the list holds |
 */

const NAMESPACE = `scout-risk-spike-details-${Date.now()}`;
const ENTITY_INDEX = getEntitiesAlias(ENTITY_LATEST, NAMESPACE);
const RISK_INDEX = getRiskScoreTimeSeriesIndex(NAMESPACE);
const HOUR_MS = 60 * 60 * 1000;
const START_HOURS_BACK = 72;
const END_HOURS_BACK = 24;

const KEYWORD: MappingProperty = { type: 'keyword' };
const FLOAT: MappingProperty = { type: 'float' };
const DATE: MappingProperty = { type: 'date' };

type Level = 'Low' | 'Moderate' | 'High' | 'Critical';
type Value = [score: number, level: Level];

interface EntitySeed {
  id: string;
  before?: Value;
  after?: Value;
  /** The group's own value on a main entity, set apart from its own. */
  group?: { before: Value; after: Value };
  resolvedTo?: string;
  noName?: boolean;
  noEntityDoc?: boolean;
}

const ENTITIES: readonly EntitySeed[] = [
  { id: 'host:up', before: [60, 'Moderate'], after: [90, 'Critical'] },
  { id: 'host:up2', before: [30, 'Low'], after: [75, 'High'] },
  { id: 'host:new', after: [80, 'High'] },
  {
    id: 'host:grp',
    before: [20, 'Low'],
    after: [20, 'Low'],
    group: { before: [30, 'Low'], after: [85, 'Critical'] },
  },
  { id: 'host:stay', before: [70, 'High'], after: [72, 'High'] },
  { id: 'host:down', before: [95, 'Critical'], after: [50, 'Moderate'] },
  { id: 'host:alias', before: [20, 'Low'], after: [85, 'High'], resolvedTo: 'host:up' },
  { id: 'host:nameless', after: [90, 'High'], noName: true },
  { id: 'host:ghost', after: [90, 'High'], noEntityDoc: true },
  // Eight small risers: with the four above, more entities moved in than the list holds (10).
  ...Array.from({ length: 8 }, (_, index): EntitySeed => ({
    id: `host:bulk-${index + 1}`,
    before: [40, 'Low'],
    after: [45, 'High'],
  })),
];

const seedMoversData = async (client: EsClient, now: number) => {
  await client.indices.create({
    index: ENTITY_INDEX,
    settings: { index: { mode: 'lookup' } },
    mappings: {
      properties: {
        'entity.id': KEYWORD,
        'entity.name': KEYWORD,
        'entity.EngineMetadata.Type': KEYWORD,
        'entity.risk.calculated_level': KEYWORD,
        'entity.risk.calculated_score_norm': FLOAT,
        'entity.relationships.resolution.risk.calculated_level': KEYWORD,
        'entity.relationships.resolution.risk.calculated_score_norm': FLOAT,
        'entity.relationships.resolution.resolved_to': KEYWORD,
      },
    },
  });
  await client.indices.create({
    index: RISK_INDEX,
    mappings: {
      properties: {
        '@timestamp': DATE,
        'host.risk.id_value': KEYWORD,
        'host.risk.calculated_score_norm': FLOAT,
        'host.risk.calculated_level': KEYWORD,
        'host.risk.score_type': KEYWORD,
      },
    },
  });

  const riskDoc = (
    id: string,
    hoursBack: number,
    [score, level]: Value,
    scoreType: 'base' | 'resolution'
  ) => [
    { index: { _index: RISK_INDEX } },
    {
      '@timestamp': new Date(now - (hoursBack + 0.5) * HOUR_MS).toISOString(),
      'host.risk.id_value': id,
      'host.risk.calculated_score_norm': score,
      'host.risk.calculated_level': level,
      'host.risk.score_type': scoreType,
    },
  ];

  const operations = ENTITIES.flatMap((seed) => {
    const entityDoc = seed.noEntityDoc
      ? []
      : [
          { index: { _index: ENTITY_INDEX } },
          {
            'entity.id': seed.id,
            ...(seed.noName ? {} : { 'entity.name': seed.id.split(':')[1] }),
            'entity.EngineMetadata.Type': 'host',
            // The level now, which is what the chart counts on its newest point.
            ...(seed.after
              ? {
                  'entity.risk.calculated_score_norm': seed.after[0],
                  'entity.risk.calculated_level': seed.after[1],
                }
              : {}),
            ...(seed.group
              ? {
                  'entity.relationships.resolution.risk.calculated_score_norm': seed.group.after[0],
                  'entity.relationships.resolution.risk.calculated_level': seed.group.after[1],
                }
              : {}),
            ...(seed.resolvedTo
              ? { 'entity.relationships.resolution.resolved_to': seed.resolvedTo }
              : {}),
          },
        ];
    return [
      ...entityDoc,
      ...(seed.before ? riskDoc(seed.id, START_HOURS_BACK, seed.before, 'base') : []),
      ...(seed.after ? riskDoc(seed.id, END_HOURS_BACK, seed.after, 'base') : []),
      // A main entity has its own (base) docs and its group's (resolution) docs, under one id.
      ...(seed.group
        ? [
            ...riskDoc(seed.id, START_HOURS_BACK, seed.group.before, 'resolution'),
            ...riskDoc(seed.id, END_HOURS_BACK, seed.group.after, 'resolution'),
          ]
        : []),
    ];
  });
  const response = await client.bulk({ operations, refresh: 'wait_for' });
  if (response.errors) throw new Error('Bulk indexing of the risk spike movers data failed');
};

apiTest.describe(
  'Risk posture - the entities behind a spike',
  { tag: [...tags.stateful.classic] },
  () => {
    const now = Date.now();
    const startTime = now - START_HOURS_BACK * HOUR_MS;
    const endTime = now - END_HOURS_BACK * HOUR_MS;

    apiTest.beforeAll(async ({ esClient }) => {
      await seedMoversData(esClient, now);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await esClient.indices.delete({ index: [ENTITY_INDEX, RISK_INDEX], ignore_unavailable: true });
    });

    const detailsOf = async (esClient: EsClient, end: number, endsOnNewestPoint: boolean) =>
      readRiskSpikeDetails(
        (await esClient.esql.query({
          query: buildRiskSpikeDetailsQuery(
            NAMESPACE,
            ENTITY_INDEX,
            startTime,
            end,
            endsOnNewestPoint
          ),
        })) as unknown as ESQLSearchResponse
      );

    apiTest(
      'counts every entity that moved into high or critical risk and lists the biggest risers',
      async ({ esClient }) => {
        const { movedIn, movers } = await detailsOf(esClient, endTime, false);

        // Moved in: up, up2, new and grp (through its group) and the eight bulk entities. Aliases
        // and entities the store does not know are left out.
        expect(movedIn).toBe(12);
        // The total counts all of them, the list holds the 10 biggest score rises, the ties by name.
        expect(movers.map(({ entityId, scoreChange }) => [entityId, scoreChange])).toStrictEqual([
          ['host:new', 80],
          ['host:grp', 55],
          ['host:up2', 45],
          ['host:up', 30],
          ...Array.from({ length: 6 }, (_, index) => [`host:bulk-${index + 1}`, 5]),
        ]);
        expect(movers[0]).toMatchObject({ name: 'new', type: 'host' });
      }
    );

    apiTest(
      'reads the entity store when the spike ends on the newest point',
      async ({ esClient }) => {
        const { movedIn, movers } = await detailsOf(esClient, now, true);

        // Moved in by now: the same twelve. The entity without a name is left out.
        expect(movedIn).toBe(12);
        expect(movers).toHaveLength(10);
        expect(movers.map(({ entityId }) => entityId)).not.toContain('host:nameless');
      }
    );
  }
);
