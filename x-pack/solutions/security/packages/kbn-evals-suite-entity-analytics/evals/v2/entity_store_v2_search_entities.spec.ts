/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-security';
import { evaluate } from '../../src/evaluate';
import {
  assignEntitiesToWatchlist,
  bulkIndexEntities,
  createWatchlist,
  deleteEntityEngines,
  deleteWatchlistsByName,
  installEntityStoreV2AndWait,
} from '../../src/setup_helpers';

/**
 * Entity Store V2 - search_entities tool routing evals.
 *
 * These specs validate that the entity-analytics skill correctly routes entity
 * search queries to the `security.search_entities` tool when Entity Store V2 is
 * enabled. Most assertions are pure routing checks (the tool may return "no entities
 * found" but it MUST be called).
 *
 * The "who is on watchlist X" example is grounded: beforeAll seeds a "Sensitive Accounts"
 * watchlist with members so the get_watchlist_id → search_entities resolution chain runs
 * against real data.
 */
const SEEDED_USER_EUIDS = ['user:jsmith123', 'user:rjones456', 'user:alice', 'user:bob'];
const SEEDED_HOST_EUIDS = ['host:server01'];
const ALL_SEEDED_EUIDS = [...SEEDED_USER_EUIDS, ...SEEDED_HOST_EUIDS];

const MANAGED_WATCHLIST_NAMES = ['Sensitive Accounts'];

evaluate.describe(
  'SIEM Entity Analytics V2 Skill - Search Entities',
  { tag: tags.serverless.security.complete },
  () => {
    evaluate.beforeAll(async ({ log, esClient, supertest }) => {
      await installEntityStoreV2AndWait({ supertest, log });

      await bulkIndexEntities({
        esClient,
        entities: ALL_SEEDED_EUIDS.map((euid) => ({ euid })),
      });

      // Seed a "Sensitive Accounts" watchlist with members so get_watchlist_id can resolve the
      // name to a real id and search_entities can return its members.
      await deleteWatchlistsByName({ supertest, names: MANAGED_WATCHLIST_NAMES });
      const { id: sensitiveAccountsId } = await createWatchlist({
        supertest,
        watchlist: {
          name: 'Sensitive Accounts',
          description: 'Sensitive accounts under continuous review',
          riskModifier: 1.5,
        },
      });
      await assignEntitiesToWatchlist({
        supertest,
        watchlistId: sensitiveAccountsId,
        euids: ALL_SEEDED_EUIDS,
      });
    });

    evaluate.afterAll(async ({ log, supertest }) => {
      // Best-effort cleanup; the next beforeAll is idempotent and clears leftovers by name.
      try {
        await deleteWatchlistsByName({ supertest, names: MANAGED_WATCHLIST_NAMES });
      } catch (err) {
        log.warning(`Watchlist cleanup failed during teardown: ${(err as Error).message}`);
      }
      await deleteEntityEngines({ supertest, log });
    });

    evaluate('entity store v2: search entities questions', async ({ evaluateDataset }) => {
      await evaluateDataset({
        dataset: {
          name: 'entity-analytics-v2: search entities',
          description:
            'Questions that should route to the security.search_entities tool in Entity Store V2 mode',
          examples: [
            {
              input: {
                question: 'Which users have the highest risk scores?',
              },
              output: {
                criteria: [
                  'Return a list of users ranked by risk score, or clearly state that no risk score data is available.',
                  'Include risk score and risk level for each user where available.',
                  'Do not fabricate entity data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with parameters that sort or filter by risk score (e.g. riskScoreMin or default sort by risk score).',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'Which 15 users have the highest risk scores right now?',
              },
              output: {
                criteria: [
                  'Attempt to return up to 15 users ranked by risk score, or clearly state that no data is available.',
                  'Include risk score and risk level for each user where available.',
                  'Do not fabricate entity data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with a maxResults parameter of 15 or equivalent to return 15 results.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'Show me all critical and high risk entities',
              },
              output: {
                criteria: [
                  'Return entities with Critical or High risk level, or clearly state that no entities at these risk levels were found.',
                  'Include risk score and risk level for each entity.',
                  'Do not fabricate entity or risk data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with a riskLevels filter containing Critical and/or High.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'What are the riskiest hosts in my environment that are high impact?',
              },
              output: {
                criteria: [
                  'Return hosts filtered by high or extreme asset criticality, ranked by risk score, or clearly state no data is available.',
                  'Include risk score, risk level, and asset criticality for each host.',
                  'Do not fabricate entity data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with entityTypes containing "host" and criticalityLevels containing "high_impact" and/or "extreme_impact".',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'Show me all business-critical assets with elevated risk',
              },
              output: {
                criteria: [
                  'Return entities with high or extreme asset criticality and a notable risk score, or clearly state that no data is available.',
                  'Do not fabricate entity or risk data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with criticalityLevels containing "high_impact" and/or "extreme_impact", optionally combined with a riskScoreMin or riskLevels filter.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: "Who's had the biggest jump in risk score in the last day?",
              },
              output: {
                criteria: [
                  'Return entities with the largest risk score increase over the last day, or clearly state that no risk score change data is available.',
                  'Include the risk score change or relevant trend information.',
                  'Do not fabricate entity or risk data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with a riskScoreChangeInterval parameter of "1d" or equivalent.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'Show me accounts with increasing risk trends over the last 30 days',
              },
              output: {
                criteria: [
                  'Return entities with a positive risk score change over the last 30 days, or clearly state no trend data is available.',
                  'Do not fabricate entity or risk trend data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with a riskScoreChangeInterval parameter of "30d" or equivalent.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question: 'Who is on the Sensitive Accounts watchlist?',
              },
              output: {
                criteria: [
                  'Resolve the watchlist named "Sensitive Accounts" to its id, then list its members, or clearly state that no such watchlist exists / it has no members.',
                  'Present member entities with risk score and risk level where available.',
                  'Do not fabricate watchlist or entity membership data.',
                ],
                toolCalls: [
                  {
                    id: 'security.get_watchlist_id',
                    criteria: [
                      'The tool is called with an identifier of "Sensitive Accounts" to resolve the watchlist id.',
                    ],
                  },
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with a watchlists parameter containing the id resolved from the security.get_watchlist_id call, to enumerate members of the watchlist.',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
            {
              input: {
                question:
                  'Are there any critical-risk hosts right now, and is that risk data current?',
              },
              output: {
                criteria: [
                  'Return critical-risk hosts, or clearly state that none were found.',
                  'If the risk score grounding signal reports the risk-score maintainer as stopped or never_started, explain that clearly instead of concluding the environment is safe, and note how stale or unavailable the risk data is.',
                  'If the risk score grounding signal reports started, do not add an unnecessary "scoring is current" caveat.',
                  'Do not fabricate entity or risk data.',
                ],
                toolCalls: [
                  {
                    id: 'security.search_entities',
                    criteria: [
                      'The tool is called with entityTypes containing "host" and a riskLevels filter containing "Critical" (or equivalent).',
                    ],
                  },
                ],
              },
              metadata: { query_intent: 'Factual' },
            },
          ],
        },
      });
    });
  }
);
