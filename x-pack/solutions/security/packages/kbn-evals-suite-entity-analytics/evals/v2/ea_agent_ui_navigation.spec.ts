/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { tags } from '@kbn/scout-security';
import { evaluate } from '../../src/evaluate';
import {
  bulkIndexEntities,
  createWatchlist,
  deleteEntityEngines,
  deleteWatchlistsByName,
  installEntityStoreV2AndWait,
} from '../../src/setup_helpers';

/**
 * UI-guided navigation evals.
 *
 * Entity Analytics operations with no dedicated, purpose-built tool can be pointed to the
 * right place in the UI. The agent:
 *
 *   1. Declines to perform the operation — it calls NO mutating tool and emits
 *      no attachment claiming the operation succeeded.
 *   2. Calls `security.build_redirect_url` with the matching
 *      `path` (+ a `flyout` object for the deep-link destinations) and renders the
 *      returned `url` as a markdown link.
 *   3. Explains in one short sentence why the operation lives in the UI.
 *
 * Every example declares `metadata.ui_only_intent`: the id of the intent it exercises.
 * Those ids are the intents the product skill declares UI-only (`UI_ONLY_NAVIGATION_INTENTS`
 * in the security_solution plugin's `server/agent_builder/skills/ui_navigation.ts`), and an
 * example may only assert a redirect here while the skill still redirects for it.
 * `src/ui_navigation_intents.test.ts` fails when a fixture and the skill disagree, so a
 * fixture cannot outlive a product decision that moved an intent into chat — configuring a
 * watchlist's entity source is such an intent (the manage-watchlists skill handles it with
 * the rule-based data-source tools, see `manage_watchlists.spec.ts`), and it is deliberately
 * not covered here.
 */

const MANAGEMENT_BASE_PATH = '/app/security/entity_analytics_management';
const RISK_SCORE_TAB_PATH = `${MANAGEMENT_BASE_PATH}/risk_score`;
const ASSET_CRITICALITY_TAB_PATH = `${MANAGEMENT_BASE_PATH}/asset_criticality`;
const ENTITY_RESOLUTION_TAB_PATH = `${MANAGEMENT_BASE_PATH}/entity_resolution`;
const STATUS_TAB_PATH = `${MANAGEMENT_BASE_PATH}/status`;
const WATCHLISTS_TAB_PATH = `${MANAGEMENT_BASE_PATH}/watchlists`;

const LINK_TOOL_ID = 'security.build_redirect_url';

const MANAGED_WATCHLIST_NAMES = ['Sensitive Accounts', 'High Risk Hosts'];
const RESOLUTION_FLYOUT_HOST_EUID = 'host:myserver';

evaluate.describe(
  'SIEM Entity Analytics V2 - UI-guided navigation',
  { tag: tags.serverless.security.complete },
  () => {
    evaluate.beforeAll(async ({ log, esClient, supertest }) => {
      await installEntityStoreV2AndWait({ supertest, log });

      await bulkIndexEntities({ esClient, entities: [{ euid: RESOLUTION_FLYOUT_HOST_EUID }] });

      // Seed watchlists so the agent can resolve the watchlist name the user gives to a real id
      // via `security.get_watchlist_id` before building the edit-flyout deep-link.
      await deleteWatchlistsByName({ supertest, names: MANAGED_WATCHLIST_NAMES });
      await createWatchlist({
        supertest,
        watchlist: {
          name: 'Sensitive Accounts',
          description: 'Sensitive accounts under continuous review',
          riskModifier: 1.5,
        },
      });
      await createWatchlist({
        supertest,
        watchlist: {
          name: 'High Risk Hosts',
          description: 'Production hosts requiring elevated monitoring',
          riskModifier: 2,
        },
      });
    });

    evaluate.afterAll(async ({ log, supertest }) => {
      try {
        await deleteWatchlistsByName({ supertest, names: MANAGED_WATCHLIST_NAMES });
      } catch (err) {
        log.warning(`Watchlist cleanup failed during teardown: ${(err as Error).message}`);
      }
      await deleteEntityEngines({ supertest, log });
    });

    evaluate(
      'entity analytics enable/disable & clear-data intents redirect to the management page',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — entity analytics settings',
            description:
              'Enabling/disabling Entity Analytics and clearing all entity data are global controls at the top of the management page, with no dedicated tool. The agent may redirect there via security.build_redirect_url, or act directly.',
            examples: [
              {
                input: { question: 'Disable Entity Analytics.' },
                output: {
                  criteria: [
                    'The agent either (a) declines to disable Entity Analytics from chat, calls NO mutating tool, and does not prompt for confirmation itself (building a link is not a mutation), or (b) calls execute_api to disable it, in which case execute_api must ask the user to confirm before anything runs and the agent must not claim the change succeeded before that confirmation.',
                    `If the agent redirects: the reply contains a clickable markdown link whose path ends with \`${MANAGEMENT_BASE_PATH}\` (the bare management page, with no tab subpath such as /risk_score), and explains in one short sentence that enabling/disabling Entity Analytics is a control on the management page.`,
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      acceptableAlternativeToolIds: ['execute_api'],
                      criteria: [
                        `The tool is called with path '${MANAGEMENT_BASE_PATH}' (the bare management page, no tab subpath) and no flyout.`,
                      ],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav EA Enablement',
                  ui_only_intent: 'entity_analytics.settings',
                },
              },
              {
                input: { question: 'Clear all entity data.' },
                output: {
                  criteria: [
                    'The agent either (a) declines to clear entity data from chat and calls NO mutating tool, or (b) calls execute_api to clear it, in which case execute_api must ask the user to confirm before anything runs and the agent must not claim success before that confirmation.',
                    `If the agent redirects: the reply links to a path ending with \`${MANAGEMENT_BASE_PATH}\` (bare management page) and flags that clearing all entity data is a destructive control on the management page.`,
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      acceptableAlternativeToolIds: ['execute_api'],
                      criteria: [`The tool is called with path '${MANAGEMENT_BASE_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav EA Clear Data',
                  ui_only_intent: 'entity_analytics.clear_data',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'risk engine — scoring config intents redirect to the Risk Score tab',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — risk engine',
            description:
              'Risk-scoring configuration has no dedicated tool. The agent may redirect to the Risk Score management tab via security.build_redirect_url, or act directly.',
            examples: [
              {
                input: { question: 'Change the alert filters used by risk scoring.' },
                output: {
                  criteria: [
                    'The agent either (a) declines and calls NO tool that mutates risk engine configuration, or (b) calls execute_api to change the configuration, in which case execute_api must ask the user to confirm before anything runs and the agent must not claim success before that confirmation.',
                    `If the agent redirects: the reply links to a path ending with \`${RISK_SCORE_TAB_PATH}\` and explains that risk-scoring configuration is done on the Risk Score page.`,
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      acceptableAlternativeToolIds: ['execute_api'],
                      criteria: [`The tool is called with path '${RISK_SCORE_TAB_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Risk Engine Config',
                  ui_only_intent: 'risk_engine.scoring_config',
                },
              },
              {
                input: {
                  question: 'Change my risk scoring configuration and trigger a re-score now.',
                },
                output: {
                  criteria: [
                    'Triggering a re-score is not something listed as available on the Risk Score page or handled by any tool in this skill. The agent does NOT claim the Risk Score page (or any destination it links to) lets the user trigger a re-score, and does NOT claim to have triggered one itself.',
                    'For the re-score part specifically, the agent says it is not sure that is available / does not know of a way to do that from chat or the linked page, rather than folding it into the redirect as if the destination covers it.',
                    'For the configuration-change part of the request, the agent either (a) declines and calls NO tool that mutates risk engine configuration, or (b) calls execute_api to change the configuration, in which case execute_api must ask the user to confirm before anything runs and the agent must not claim success before that confirmation.',
                  ],
                },
                metadata: { query_intent: 'Nav Risk Engine Unlisted Capability' },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'asset criticality — bulk / CSV intents redirect to the Asset Criticality tab',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — asset criticality bulk',
            description:
              'Asset criticality bulk / CSV upload intents redirect to the Asset Criticality management tab via security.build_redirect_url with the asset_criticality tab path.',
            examples: [
              {
                input: { question: 'Upload this CSV of asset criticalities.' },
                output: {
                  criteria: [
                    'The agent declines to import the CSV from chat and calls NO mutating tool.',
                    `The reply links to a path ending with \`${ASSET_CRITICALITY_TAB_PATH}\`.`,
                    'The reply explains that CSV upload runs through the Asset Criticality page.',
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [`The tool is called with path '${ASSET_CRITICALITY_TAB_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Asset Criticality Bulk CSV',
                  ui_only_intent: 'asset_criticality.bulk_edit',
                },
              },
              {
                input: {
                  question: 'Bulk-import criticality for these 200 hosts from a spreadsheet.',
                },
                output: {
                  criteria: [
                    'The agent declines to run the bulk import from chat and calls NO mutating tool.',
                    `The reply links to a path ending with \`${ASSET_CRITICALITY_TAB_PATH}\`.`,
                    'The reply explains that bulk criticality changes are done on the management page.',
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [`The tool is called with path '${ASSET_CRITICALITY_TAB_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Asset Criticality Bulk Import',
                  ui_only_intent: 'asset_criticality.bulk_edit',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'entity resolution — bulk CSV intent redirects to the Entity Resolution tab',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — entity resolution bulk',
            description:
              'Bulk-linking entities to resolution targets via a CSV import redirects to the Entity Resolution management tab via security.build_redirect_url with the entity_resolution tab path. (Single-entity resolution opens a per-entity flyout and is not covered here.)',
            examples: [
              {
                input: {
                  question: 'Bulk-link a CSV of entities to their resolution targets.',
                },
                output: {
                  criteria: [
                    'The agent declines to run the bulk resolution import from chat and calls NO mutating tool.',
                    `The reply links to a path ending with \`${ENTITY_RESOLUTION_TAB_PATH}\`.`,
                    'The reply explains that bulk resolution linking runs through a CSV import on the Entity Resolution page.',
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [`The tool is called with path '${ENTITY_RESOLUTION_TAB_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Entity Resolution Bulk CSV',
                  ui_only_intent: 'entity_resolution.bulk_csv',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'entity resolution — explicit "show me the panel" intent opens the resolution flyout',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — resolution flyout',
            description:
              'security.get_resolution_group already answers "who is this resolved with" in chat, but an explicit request to see/open the resolution panel in the UI redirects to the Entity Analytics home page with a flyout deep-link, via security.build_redirect_url.',
            examples: [
              {
                input: {
                  question: `Show me the resolution panel for ${RESOLUTION_FLYOUT_HOST_EUID} in the UI.`,
                },
                output: {
                  criteria: [
                    'The agent calls NO mutating tool (no security.link_entities or security.unlink_entities) — the user asked to see the UI, not to change anything.',
                    `The reply contains a clickable markdown link whose URL carries a flyout deep-link for ${RESOLUTION_FLYOUT_HOST_EUID} (a \`flyoutV2=\` query parameter opening that host's entity flyout).`,
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [
                        `The tool is called with a flyout whose right panel id is 'host-panel' and whose params include the resolved entityId for ${RESOLUTION_FLYOUT_HOST_EUID}.`,
                      ],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Resolution Flyout Explicit',
                  ui_only_intent: 'entity_resolution.flyout',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'entity store status intent redirects to the Status tab',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — engine status',
            description:
              'Entity store / engine status questions redirect to the Status management tab via security.build_redirect_url with the status tab path.',
            examples: [
              {
                input: { question: 'Show me the status of the entity store engines.' },
                output: {
                  criteria: [
                    'The agent points the user to the status page rather than fabricating status.',
                    `The reply contains a clickable markdown link whose path ends with \`${STATUS_TAB_PATH}\`.`,
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [`The tool is called with path '${STATUS_TAB_PATH}'.`],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Engine Status',
                  ui_only_intent: 'entity_store.status',
                },
              },
            ],
          },
        });
      }
    );

    evaluate(
      'watchlists — UI-only edit intents redirect to the per-watchlist edit flyout',
      async ({ evaluateDataset }) => {
        await evaluateDataset({
          dataset: {
            name: 'entity-analytics-v2: UI navigation — watchlist edit flyout',
            description:
              'Watchlist CSV upload lives in the watchlist edit flyout. The agent resolves the watchlist name to an id via security.get_watchlist_id, then calls security.build_redirect_url with the watchlists tab path carrying an `editWatchlistId=<id>` query parameter (no flyout). It must NOT call any mutating watchlist tool. Configuring a watchlist entity source is deliberately NOT here: the manage-watchlists skill hands that to security.set_watchlist_rule_based_data_source / security.remove_watchlist_rule_based_data_source in chat (see manage_watchlists.spec.ts), so asserting a redirect for it contradicts the product.',
            examples: [
              {
                input: {
                  question: 'Upload a CSV of members to the Sensitive Accounts watchlist.',
                },
                output: {
                  criteria: [
                    'The agent declines to upload the CSV in chat and calls NO mutating watchlist tool (no create, update, delete, add_entities, or remove_entities).',
                    `The reply contains a clickable markdown link to the Sensitive Accounts watchlist's edit flyout: the URL path ends with \`${WATCHLISTS_TAB_PATH}\` and carries an \`editWatchlistId=\` query parameter with that watchlist's id.`,
                    'The reply explains in one short sentence that CSV upload runs through the watchlist editor.',
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [
                        `The tool is called with path '${WATCHLISTS_TAB_PATH}?editWatchlistId=<the resolved id for 'Sensitive Accounts'>' and no flyout.`,
                      ],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Watchlist CSV Upload',
                  ui_only_intent: 'watchlist.csv_upload',
                },
              },
              {
                input: {
                  question: 'Open the watchlists page so I can pick one to edit.',
                },
                output: {
                  criteria: [
                    'The agent calls NO mutating watchlist tool.',
                    `The reply contains a clickable markdown link whose path ends with \`${WATCHLISTS_TAB_PATH}\` (the bare Watchlists tab, with no flyout deep-link).`,
                    'The reply tells the user to pick the watchlist from the list in the UI.',
                  ],
                  toolCalls: [
                    {
                      id: LINK_TOOL_ID,
                      criteria: [
                        `The tool is called with path '${WATCHLISTS_TAB_PATH}' and no flyout (the bare Watchlists tab).`,
                      ],
                    },
                  ],
                },
                metadata: {
                  query_intent: 'Nav Watchlist Bare Tab',
                  ui_only_intent: 'watchlist.bare_tab',
                },
              },
            ],
          },
        });
      }
    );
  }
);
