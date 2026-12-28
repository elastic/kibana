/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { DEFAULT_PAGE_SIZE } from './constants';
import { apiUrl, pageOf, send } from './client';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  CreateRulesetInput,
  DeleteLiveFeedInput,
  GetHistoricalHuntInput,
  GetHistoricalHuntResultsInput,
  GetLiveHuntResultsInput,
  GetRulesetInput,
  ListRulesetsInput,
  RulesetIdInput,
  StartHistoricalHuntInput,
  UpdateRulesetInput,
} from './types';
import {
  CreateRulesetInputSchema,
  DeleteLiveFeedInputSchema,
  GetHistoricalHuntInputSchema,
  GetHistoricalHuntResultsInputSchema,
  GetLiveHuntResultsInputSchema,
  GetRulesetInputSchema,
  ListRulesetsInputSchema,
  RulesetIdInputSchema,
  StartHistoricalHuntInputSchema,
  UpdateRulesetInputSchema,
} from './types';

const RULESET = apiUrl('/hunt/rule');
const LIVE_HUNT = apiUrl('/hunt/rule/live');
const LIVE_RESULTS = apiUrl('/hunt/live/list');
const HISTORICAL = apiUrl('/hunt/historical');

export const huntActions: ConnectorSpec['actions'] = {
  createRuleset: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.createRuleset,
    input: CreateRulesetInputSchema,
    handler: async (ctx, input: CreateRulesetInput) => {
      const { result } = await send<{ id: string }>(ctx, {
        method: 'POST',
        url: RULESET,
        data: { name: input.name, yara: input.yara, description: input.description },
      });
      return { rulesetId: result?.id, result };
    },
  },

  getRuleset: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getRuleset,
    input: GetRulesetInputSchema,
    handler: async (ctx, input: GetRulesetInput) => {
      const { result } = await send(ctx, {
        method: 'GET',
        url: RULESET,
        params: { id: input.rulesetId },
      });
      return result;
    },
  },

  listRulesets: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listRulesets,
    input: ListRulesetsInputSchema,
    handler: async (ctx, input: ListRulesetsInput) => {
      const answer = await send(ctx, {
        method: 'GET',
        url: apiUrl('/hunt/rule/list'),
        params: {
          name: input.name,
          status: input.status,
          favorites_only: input.favoritesOnly ? 1 : undefined,
          limit: input.limit ?? DEFAULT_PAGE_SIZE,
          offset: input.offset,
        },
      });
      return { rulesets: answer.result ?? [], ...pageOf(answer) };
    },
  },

  updateRuleset: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateRuleset,
    input: UpdateRulesetInputSchema,
    handler: async (ctx, input: UpdateRulesetInput) => {
      const { result } = await send(ctx, {
        method: 'PUT',
        url: RULESET,
        params: { id: input.rulesetId },
        data: { name: input.name, yara: input.yara, description: input.description },
      });
      return { rulesetId: input.rulesetId, result };
    },
  },

  deleteRuleset: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteRuleset,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { result } = await send(ctx, {
        method: 'DELETE',
        url: RULESET,
        params: { id: input.rulesetId },
      });
      return { rulesetId: input.rulesetId, result };
    },
  },

  startLiveHunt: {
    isTool: false,
    // Starting replaces the live hunt that already runs on the account.
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.startLiveHunt,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { result } = await send<{ livescan_id: string }>(ctx, {
        method: 'POST',
        url: LIVE_HUNT,
        data: { rule_id: input.rulesetId },
      });
      return { rulesetId: input.rulesetId, liveHuntId: result?.livescan_id, result };
    },
  },

  stopLiveHunt: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.stopLiveHunt,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { result } = await send(ctx, {
        method: 'DELETE',
        url: LIVE_HUNT,
        data: { rule_id: input.rulesetId },
      });
      return { rulesetId: input.rulesetId, result };
    },
  },

  getLiveHuntResults: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getLiveHuntResults,
    input: GetLiveHuntResultsInputSchema,
    handler: async (ctx, input: GetLiveHuntResultsInput) => {
      const answer = await send(ctx, {
        method: 'GET',
        url: LIVE_RESULTS,
        params: {
          livescan_id: input.liveHuntId,
          since: input.since,
          family: input.family,
          limit: input.limit ?? DEFAULT_PAGE_SIZE,
          offset: input.offset,
        },
      });
      return { results: answer.result ?? [], ...pageOf(answer) };
    },
  },

  deleteLiveFeed: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteLiveFeed,
    input: DeleteLiveFeedInputSchema,
    handler: async (ctx, input: DeleteLiveFeedInput) => {
      const { result } = await send(ctx, {
        method: 'DELETE',
        url: LIVE_RESULTS,
        data: { result_ids: input.resultIds },
      });
      return { resultIds: input.resultIds, result };
    },
  },

  startHistoricalHunt: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.startHistoricalHunt,
    input: StartHistoricalHuntInputSchema,
    handler: async (ctx, input: StartHistoricalHuntInput) => {
      const { result } = await send<{ id: string }>(ctx, {
        method: 'POST',
        url: HISTORICAL,
        data: {
          rule_id: input.rulesetId,
          window_days: input.windowDays === undefined ? undefined : Number(input.windowDays),
        },
      });
      return { huntId: result?.id, result };
    },
  },

  getHistoricalHunt: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getHistoricalHunt,
    input: GetHistoricalHuntInputSchema,
    handler: async (ctx, input: GetHistoricalHuntInput) => {
      const { result } = await send(ctx, {
        method: 'GET',
        url: HISTORICAL,
        params: { id: input.huntId },
      });
      return result;
    },
  },

  getHistoricalHuntResults: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getHistoricalHuntResults,
    input: GetHistoricalHuntResultsInputSchema,
    handler: async (ctx, input: GetHistoricalHuntResultsInput) => {
      const answer = await send(ctx, {
        method: 'GET',
        url: apiUrl('/hunt/historical/results/list'),
        params: {
          id: input.huntId,
          'rule-name': input.ruleName,
          family: input.family,
          'polyscore-lower': input.polyscoreLower,
          'polyscore-upper': input.polyscoreUpper,
          limit: input.limit ?? DEFAULT_PAGE_SIZE,
          offset: input.offset,
        },
      });
      return { results: answer.result ?? [], ...pageOf(answer) };
    },
  },
};
