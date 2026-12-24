/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import { DEFAULT_PAGE_SIZE } from './constants';
import { apiUrl, listOf, pageOf, resultOf, send, startedId } from './client';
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
      const { data } = await send(ctx, 'createRuleset', {
        method: 'POST',
        url: RULESET,
        data: { name: input.name, yara: input.yara, description: input.description },
      });
      const result = resultOf(data) ?? null;
      return { rulesetId: startedId(result, 'createRuleset', 'ruleset id'), result };
    },
  },

  getRuleset: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getRuleset,
    input: GetRulesetInputSchema,
    handler: async (ctx, input: GetRulesetInput) => {
      const { data } = await send(ctx, 'getRuleset', {
        method: 'GET',
        url: RULESET,
        params: { id: input.rulesetId },
      });
      return resultOf(data) ?? null;
    },
  },

  listRulesets: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listRulesets,
    input: ListRulesetsInputSchema,
    handler: async (ctx, input: ListRulesetsInput) => {
      const { data } = await send(ctx, 'listRulesets', {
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
      return { rulesets: listOf(data, 'listRulesets'), ...pageOf(data) };
    },
  },

  updateRuleset: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.updateRuleset,
    input: UpdateRulesetInputSchema,
    handler: async (ctx, input: UpdateRulesetInput) => {
      const { data } = await send(ctx, 'updateRuleset', {
        method: 'PUT',
        url: RULESET,
        params: { id: input.rulesetId },
        data: { name: input.name, yara: input.yara, description: input.description },
      });
      return { rulesetId: input.rulesetId, result: resultOf(data) ?? null };
    },
  },

  deleteRuleset: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteRuleset,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { data } = await send(ctx, 'deleteRuleset', {
        method: 'DELETE',
        url: RULESET,
        params: { id: input.rulesetId },
      });
      return { rulesetId: input.rulesetId, result: resultOf(data) ?? null };
    },
  },

  startLiveHunt: {
    isTool: false,
    // Starting replaces the live hunt that already runs on the account.
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.startLiveHunt,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { data } = await send(ctx, 'startLiveHunt', {
        method: 'POST',
        url: LIVE_HUNT,
        data: { rule_id: input.rulesetId },
      });
      const result = resultOf(data) ?? null;
      return {
        rulesetId: input.rulesetId,
        liveHuntId: startedId(
          isRecord(result) ? result.livescan_id : undefined,
          'startLiveHunt',
          'live hunt id (livescan_id)'
        ),
        result,
      };
    },
  },

  stopLiveHunt: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.stopLiveHunt,
    input: RulesetIdInputSchema,
    handler: async (ctx, input: RulesetIdInput) => {
      const { data } = await send(ctx, 'stopLiveHunt', {
        method: 'DELETE',
        url: LIVE_HUNT,
        data: { rule_id: input.rulesetId },
      });
      return { rulesetId: input.rulesetId, result: resultOf(data) ?? null };
    },
  },

  getLiveHuntResults: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getLiveHuntResults,
    input: GetLiveHuntResultsInputSchema,
    handler: async (ctx, input: GetLiveHuntResultsInput) => {
      const { data } = await send(ctx, 'getLiveHuntResults', {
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
      return { results: listOf(data, 'getLiveHuntResults'), ...pageOf(data) };
    },
  },

  deleteLiveFeed: {
    isTool: false,
    scope: 'destroy',
    description: ACTION_DESCRIPTIONS.deleteLiveFeed,
    input: DeleteLiveFeedInputSchema,
    handler: async (ctx, input: DeleteLiveFeedInput) => {
      const { data } = await send(ctx, 'deleteLiveFeed', {
        method: 'DELETE',
        url: LIVE_RESULTS,
        data: { result_ids: input.resultIds },
      });
      return { resultIds: input.resultIds, result: resultOf(data) ?? null };
    },
  },

  startHistoricalHunt: {
    isTool: false,
    scope: 'write',
    description: ACTION_DESCRIPTIONS.startHistoricalHunt,
    input: StartHistoricalHuntInputSchema,
    handler: async (ctx, input: StartHistoricalHuntInput) => {
      const { data } = await send(ctx, 'startHistoricalHunt', {
        method: 'POST',
        url: HISTORICAL,
        data: {
          rule_id: input.rulesetId,
          window_days: input.windowDays === undefined ? undefined : Number(input.windowDays),
        },
      });
      const result = resultOf(data) ?? null;
      return { huntId: startedId(result, 'startHistoricalHunt', 'historical hunt id'), result };
    },
  },

  getHistoricalHunt: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getHistoricalHunt,
    input: GetHistoricalHuntInputSchema,
    handler: async (ctx, input: GetHistoricalHuntInput) => {
      const { data } = await send(ctx, 'getHistoricalHunt', {
        method: 'GET',
        url: HISTORICAL,
        params: { id: input.huntId },
      });
      return resultOf(data) ?? null;
    },
  },

  getHistoricalHuntResults: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getHistoricalHuntResults,
    input: GetHistoricalHuntResultsInputSchema,
    handler: async (ctx, input: GetHistoricalHuntResultsInput) => {
      const { data } = await send(ctx, 'getHistoricalHuntResults', {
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
      return { results: listOf(data, 'getHistoricalHuntResults'), ...pageOf(data) };
    },
  },
};
