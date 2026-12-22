/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apiTest, tags } from '@kbn/scout-security';
import { expect } from '@kbn/scout-security/api';
import { ENTITY_LATEST, getEntitiesAlias } from '@kbn/entity-store/server';
import { fetchWatchlistRiskCounts } from '../../../../../../public/entity_analytics/components/overview/watchlists_section/watchlist_risk_counts_query';

const NAMESPACE = `scout-watchlist-risk-counts-${Date.now()}`;
const ENTITY_INDEX = getEntitiesAlias(ENTITY_LATEST, NAMESPACE);
const WATCHLIST_1 = 'watchlist-1';
const WATCHLIST_2 = 'watchlist-2';
const WATCHLIST_OF_ORPHAN = 'watchlist-of-orphan';

interface SeededEntity {
  name: string;
  watchlists?: string[];
  level?: string;
  groupLevel?: string;
  resolvedTo?: string;
}

const toDocument = ({ name, watchlists, level, groupLevel, resolvedTo }: SeededEntity) => ({
  '@timestamp': new Date().toISOString(),
  entity: {
    id: `host:${name}`,
    name,
    EngineMetadata: { Type: 'host' },
    ...(watchlists && { attributes: { watchlists } }),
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
});

const ENTITIES: SeededEntity[] = [
  { name: 'high-1', watchlists: [WATCHLIST_1], level: 'High' },
  { name: 'critical-1', watchlists: [WATCHLIST_1], level: 'Critical' },
  // No risk level: counted as Unknown.
  { name: 'unscored-1', watchlists: [WATCHLIST_1] },
  // Not on a watchlist: counted nowhere.
  { name: 'plain', level: 'High' },
  // A group: the main entity is on watchlist 1 and has the group's level. Its alias is on both
  // watchlists, so the group is a member of watchlist 2 as well, but of watchlist 1 only once.
  { name: 'group-main', watchlists: [WATCHLIST_1], level: 'Low', groupLevel: 'Critical' },
  {
    name: 'group-alias',
    watchlists: [WATCHLIST_1, WATCHLIST_2],
    level: 'Low',
    resolvedTo: 'group-main',
  },
  // A group whose main entity is on no watchlist: its two aliases put the group on both lists, and
  // it is one entity on a watchlist, not two.
  { name: 'solo-main', level: 'Low', groupLevel: 'High' },
  {
    name: 'solo-alias-1',
    watchlists: [WATCHLIST_1, WATCHLIST_2],
    level: 'Low',
    resolvedTo: 'solo-main',
  },
  { name: 'solo-alias-2', watchlists: [WATCHLIST_2], level: 'Low', resolvedTo: 'solo-main' },
  // An alias whose main entity doc is missing: not a resolved entity, so counted nowhere.
  { name: 'orphan-alias', watchlists: [WATCHLIST_OF_ORPHAN], level: 'High', resolvedTo: 'missing' },
];

apiTest.describe(
  'Watchlists - members by risk level, per resolved entity',
  { tag: [...tags.stateful.classic] },
  () => {
    apiTest.beforeAll(async ({ esClient }) => {
      await esClient.indices.create({
        index: ENTITY_INDEX,
        settings: { index: { mode: 'lookup' } },
        mappings: {
          properties: {
            '@timestamp': { type: 'date' },
            entity: {
              properties: {
                id: { type: 'keyword' },
                name: { type: 'keyword' },
                EngineMetadata: { properties: { Type: { type: 'keyword' } } },
                attributes: { properties: { watchlists: { type: 'keyword' } } },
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
      'counts each resolved entity once per watchlist, and once overall, at its group risk level',
      async ({ esClient }) => {
        const members = await fetchWatchlistRiskCounts(
          { namespace: NAMESPACE, concreteEntityIndexName: ENTITY_INDEX },
          async (steps) => {
            const { columns, values } = await esClient.esql.query({ query: steps.join('\n') });
            return values.map((row) =>
              Object.fromEntries(columns.map(({ name }, index) => [name, row[index]]))
            );
          }
        );

        expect(members.byWatchlist).toStrictEqual({
          // The first group counts at its level, once though its alias is on the watchlist too.
          // The second group is on it through an alias only.
          [WATCHLIST_1]: { High: 2, Critical: 2, Unknown: 1 },
          // Both groups gain it from an alias, the second one from two.
          [WATCHLIST_2]: { Critical: 1, High: 1 },
        });
        // Entities on any watchlist, once each
        expect(members.distinctByLevel).toStrictEqual({ High: 2, Critical: 2, Unknown: 1 });
      }
    );
  }
);
