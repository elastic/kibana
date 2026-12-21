/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN } from './constants';
import { ACTION_DESCRIPTIONS } from './descriptions';
import type {
  ForensicsInput,
  GetCampaignInput,
  ListCampaignIdsInput,
  ThreatSummaryInput,
} from './types';
import {
  ForensicsInputSchema,
  GetCampaignInputSchema,
  ListCampaignIdsInputSchema,
  ThreatSummaryInputSchema,
} from './types';

export const threatActions: ConnectorSpec['actions'] = {
  getThreatSummary: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getThreatSummary,
    input: ThreatSummaryInputSchema,
    handler: async (ctx, input: ThreatSummaryInput) => {
      const { data } = await ctx.client.get(
        `${API_ORIGIN}/v2/threat/summary/${encodeURIComponent(input.threatId)}`
      );
      return data;
    },
  },

  getForensics: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getForensics,
    input: ForensicsInputSchema,
    handler: async (ctx, input: ForensicsInput) => {
      const { threatId, campaignId, includeCampaignForensics } = input;
      const { data } = await ctx.client.get(`${API_ORIGIN}/v2/forensics`, {
        params: { threatId, campaignId, includeCampaignForensics },
      });
      return data;
    },
  },

  listCampaignIds: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.listCampaignIds,
    input: ListCampaignIdsInputSchema,
    handler: async (ctx, input: ListCampaignIdsInput) => {
      const { interval, size, page } = input;
      const { data } = await ctx.client.get(`${API_ORIGIN}/v2/campaign/ids`, {
        params: { interval, size, page },
      });
      return data;
    },
  },

  getCampaign: {
    isTool: true,
    scope: 'read',
    description: ACTION_DESCRIPTIONS.getCampaign,
    input: GetCampaignInputSchema,
    handler: async (ctx, input: GetCampaignInput) => {
      const { data } = await ctx.client.get(
        `${API_ORIGIN}/v2/campaign/${encodeURIComponent(input.campaignId)}`
      );
      return data;
    },
  },
};
