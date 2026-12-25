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
  buildCurrentRiskLevelCountsRequest,
  parseCurrentRiskLevelCounts,
} from '../../../../../../public/entity_analytics/components/overview/risk_posture/queries/risk_posture_current_counts_query';
import {
  buildRiskPostureSeriesQuery,
  readPostureSeries,
} from '../../../../../../public/entity_analytics/components/overview/risk_posture/queries/risk_posture_series_query';

/*
 * The risk posture queries must count each entity once, at the level it had at each moment, from the
 * hourly risk score history.
 *
 * | entity.id | history from | level over time                                              | counted as                 |
 * |-----------|--------------|--------------------------------------------------------------|----------------------------|
 * | host:c1   | 800          | Critical throughout                                          | Critical                   |
 * | host:h1   | 800          | High, at 100: Critical                                       | rises from High to Critical|
 * | user:m1   | 800          | Moderate throughout                                          | Moderate                   |
 * | host:l1   | 800          | Low throughout                                               | Low                        |
 * | host:g1   | 800          | own Low; group (resolution) High throughout                  | High: the group's level wins|
 * | host:new  | 20           | High; nothing earlier than 20 hours ago                      | High only from 20 hours ago|
 * | host:c1a  | 800          | alias of host:c1, own High throughout                        | not counted                |
 * | host:nodoc| 800          | Critical, but no entity doc                                  | not counted                |
 */

const NAMESPACE = `scout-risk-posture-${Date.now()}`;
const ENTITY_INDEX = getEntitiesAlias(ENTITY_LATEST, NAMESPACE);
const HOUR_MS = 60 * 60 * 1000;
const HISTORY_HOURS = 800;

const KEYWORD: MappingProperty = { type: 'keyword' };
const FLOAT: MappingProperty = { type: 'float' };
const DATE: MappingProperty = { type: 'date' };

type Level = 'Low' | 'Moderate' | 'High' | 'Critical';
const SCORE: Record<Level, number> = { Low: 30, Moderate: 50, High: 80, Critical: 95 };
/** From `hoursAgo` hours ago on, the entity has this level. */
type Change = [hoursAgo: number, level: Level];

interface EntitySeed {
  id: string;
  from: number;
  initial: Level;
  changes?: Change[];
  resolvedTo?: string;
  noEntityDoc?: boolean;
  /** The group's own (resolution) level on a main entity. */
  groupLevel?: Level;
}

const ENTITIES: readonly EntitySeed[] = [
  { id: 'host:c1', from: HISTORY_HOURS, initial: 'Critical' },
  { id: 'host:h1', from: HISTORY_HOURS, initial: 'High', changes: [[100, 'Critical']] },
  { id: 'user:m1', from: HISTORY_HOURS, initial: 'Moderate' },
  { id: 'host:l1', from: HISTORY_HOURS, initial: 'Low' },
  { id: 'host:g1', from: HISTORY_HOURS, initial: 'Low', groupLevel: 'High' },
  { id: 'host:new', from: 20, initial: 'High' },
  { id: 'host:c1a', from: HISTORY_HOURS, initial: 'High', resolvedTo: 'host:c1' },
  { id: 'host:nodoc', from: HISTORY_HOURS, initial: 'Critical', noEntityDoc: true },
];

const levelAt = ({ initial, changes = [] }: EntitySeed, hoursAgo: number): Level =>
  changes.reduce<Level>((level, [from, next]) => (hoursAgo <= from ? next : level), initial);

const typeOf = (id: string) => id.split(':')[0];

const riskDoc = (
  index: string,
  id: string,
  level: Level,
  hoursAgo: number,
  scoreType?: 'base' | 'resolution'
) => [
  { index: { _index: index } },
  {
    '@timestamp': new Date(Date.now() - (hoursAgo + 0.5) * HOUR_MS).toISOString(),
    [`${typeOf(id)}.risk.id_value`]: id,
    [`${typeOf(id)}.risk.calculated_score_norm`]: SCORE[level],
    [`${typeOf(id)}.risk.calculated_level`]: level,
    ...(scoreType ? { [`${typeOf(id)}.risk.score_type`]: scoreType } : {}),
  },
];

const riskMappings = {
  properties: {
    '@timestamp': DATE,
    'host.risk.id_value': KEYWORD,
    'host.risk.calculated_score_norm': FLOAT,
    'host.risk.calculated_level': KEYWORD,
    'host.risk.score_type': KEYWORD,
    'user.risk.id_value': KEYWORD,
    'user.risk.calculated_score_norm': FLOAT,
    'user.risk.calculated_level': KEYWORD,
    'user.risk.score_type': KEYWORD,
  },
};

const loadFixture = async (client: EsClient) => {
  await client.indices.create({
    index: ENTITY_INDEX,
    settings: { index: { mode: 'lookup' } },
    mappings: {
      properties: {
        'entity.id': KEYWORD,
        'entity.name': KEYWORD,
        'entity.EngineMetadata.Type': KEYWORD,
        'entity.risk.calculated_level': KEYWORD,
        'entity.relationships.resolution.resolved_to': KEYWORD,
        'entity.relationships.resolution.risk.calculated_level': KEYWORD,
      },
    },
  });
  await client.indices.create({
    index: getRiskScoreTimeSeriesIndex(NAMESPACE),
    mappings: riskMappings,
  });

  const index = getRiskScoreTimeSeriesIndex(NAMESPACE);
  const operations = ENTITIES.flatMap((seed) => {
    const entityDoc = seed.noEntityDoc
      ? []
      : [
          { index: { _index: ENTITY_INDEX } },
          {
            'entity.id': seed.id,
            'entity.name': seed.id.split(':')[1],
            'entity.EngineMetadata.Type': seed.id.split(':')[0],
            'entity.risk.calculated_level': levelAt(seed, 0),
            ...(seed.groupLevel
              ? { 'entity.relationships.resolution.risk.calculated_level': seed.groupLevel }
              : {}),
            ...(seed.resolvedTo
              ? { 'entity.relationships.resolution.resolved_to': seed.resolvedTo }
              : {}),
          },
        ];
    const history = Array.from({ length: seed.from + 1 }, (_, hoursAgo) =>
      // A main entity has its own (base) docs and its group's (resolution) docs, under one id.
      seed.groupLevel
        ? [
            ...riskDoc(index, seed.id, levelAt(seed, hoursAgo), hoursAgo, 'base'),
            ...riskDoc(index, seed.id, seed.groupLevel, hoursAgo, 'resolution'),
          ]
        : riskDoc(index, seed.id, levelAt(seed, hoursAgo), hoursAgo)
    ).flat();
    return [...entityDoc, ...history];
  });
  const response = await client.bulk({
    operations,
    refresh: 'wait_for',
  });
  if (response.errors) throw new Error('Bulk indexing of the risk posture fixture failed');
};

apiTest.describe(
  'Risk posture - entities by risk level over time',
  { tag: [...tags.stateful.classic] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await loadFixture(esClient);
    });

    apiTest.afterAll(async ({ esClient }) => {
      await esClient.indices.delete({
        index: [ENTITY_INDEX, getRiskScoreTimeSeriesIndex(NAMESPACE)],
        ignore_unavailable: true,
      });
    });

    const seriesOf = async (esClient: EsClient, range: '24h' | '7d' | '30d') =>
      readPostureSeries(
        (await esClient.esql.query({
          query: buildRiskPostureSeriesQuery(NAMESPACE, ENTITY_INDEX, range),
        })) as unknown as ESQLSearchResponse,
        range
      );

    apiTest(
      'counts each entity once at the level it had at each point of the last 24 hours',
      async ({ esClient }) => {
        const points = await seriesOf(esClient, '24h'); // 9 points, 3 hours apart, oldest first

        expect(points.map(({ hoursBack }) => hoursBack)).toStrictEqual([
          24, 21, 18, 15, 12, 9, 6, 3, 0,
        ]);
        // host:new has no history before 20 hours ago, so it only joins from the point 18 hours
        // back; the alias host:c1a and host:nodoc (no entity doc) never count.
        expect(points.map((point) => point.counts)).toStrictEqual([
          { Critical: 2, High: 1, Moderate: 1, Low: 1 },
          { Critical: 2, High: 1, Moderate: 1, Low: 1 },
          ...Array.from({ length: 7 }, () => ({ Critical: 2, High: 2, Moderate: 1, Low: 1 })),
        ]);
      }
    );

    apiTest(
      'the entity store counts now match the newest point of the history',
      async ({ esClient }) => {
        const { aggregations } = await esClient.search(
          buildCurrentRiskLevelCountsRequest(NAMESPACE)
        );
        const current = parseCurrentRiskLevelCounts(
          aggregations as Parameters<typeof parseCurrentRiskLevelCounts>[0]
        );
        const [newest] = (await seriesOf(esClient, '24h')).slice(-1);

        expect(current.levels).toStrictEqual(newest.counts);
      }
    );

    apiTest(
      'follows an entity that rises, and uses the group level over the own one, over 7 days',
      async ({ esClient }) => {
        const points = await seriesOf(esClient, '7d'); // 8 points, a day apart (168h ... now)

        // host:h1 is Critical from 100 hours ago on: the points 96h back and newer. host:g1 is
        // High through its group (own: Low), and host:new only counts now.
        expect(points.map(({ counts }) => counts?.Critical)).toStrictEqual([
          1, 1, 1, 2, 2, 2, 2, 2,
        ]);
        expect(points.map(({ counts }) => counts?.High)).toStrictEqual([2, 2, 2, 1, 1, 1, 1, 2]);
        expect(points.every(({ counts }) => counts?.Low === 1)).toBe(true);
      }
    );

    apiTest('reads a 30 day range', async ({ esClient }) => {
      const points = await seriesOf(esClient, '30d'); // 31 daily points

      expect(points).toHaveLength(31);
      // 800 hours of history reach every point back to 720 hours ago.
      expect(points.every(({ counts }) => counts !== null)).toBe(true);
    });
  }
);
