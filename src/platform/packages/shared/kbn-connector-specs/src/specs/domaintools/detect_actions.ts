/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { domaintoolsRequest } from './client';
import { API_ORIGIN } from './constants';
import type {
  IrisDetectBlocklistDomainsInput,
  IrisDetectEscalateDomainsInput,
  IrisDetectGetBlocklistDomainsInput,
  IrisDetectGetNewDomainsInput,
  IrisDetectIgnoreDomainsInput,
  IrisDetectListMonitorsInput,
} from './types';
import {
  IrisDetectBlocklistDomainsInputSchema,
  IrisDetectEscalateDomainsInputSchema,
  IrisDetectGetBlocklistDomainsInputSchema,
  IrisDetectGetNewDomainsInputSchema,
  IrisDetectIgnoreDomainsInputSchema,
  IrisDetectListMonitorsInputSchema,
} from './types';

const DETECT_URL = `${API_ORIGIN}/v1/iris-detect`;

/** Iris Detect list filters are bracketed keys, one per value: risk_score_ranges[]=70-99. */
const BRACKET_ARRAYS = { indexes: false } as const;

export const detectActions: ConnectorSpec['actions'] = {
  irisDetectListMonitors: {
    isTool: true,
    scope: 'read',
    description:
      'List the Iris Detect monitors of the account: monitors[] with id, term and state, plus total_count. ' +
      'Use a monitor id as monitorId to read the domains detected for one monitor. One page per call (offset and limit).',
    input: IrisDetectListMonitorsInputSchema,
    handler: async (ctx, input: IrisDetectListMonitorsInput) => {
      const { limit, offset, includeCounts, datetimeCountsSince } = input;
      const { data } = await domaintoolsRequest('irisDetectListMonitors', () =>
        ctx.client.get(`${DETECT_URL}/monitors/`, {
          params: {
            limit,
            offset,
            include_counts: includeCounts,
            datetime_counts_since: datetimeCountsSince,
          },
        })
      );
      return data;
    },
  },

  irisDetectGetNewDomains: {
    isTool: false,
    scope: 'read',
    description:
      'Newly detected lookalike domains from Iris Detect, for every monitor or one monitorId: watchlist_domains[] (id, domain, state, risk_score, discovered_date) and total_count. ' +
      'DomainTools allows ONE query per hour on this list; further pages (offset) and preview calls are exempt. One page per call.',
    input: IrisDetectGetNewDomainsInputSchema,
    handler: async (ctx, input: IrisDetectGetNewDomainsInput) => {
      const {
        monitorId,
        limit,
        offset,
        preview,
        discoveredSince,
        includeDomainData,
        riskScoreRanges,
      } = input;
      const { data } = await domaintoolsRequest('irisDetectGetNewDomains', () =>
        ctx.client.get(`${DETECT_URL}/domains/new/`, {
          params: {
            monitor_id: monitorId,
            limit,
            offset,
            preview,
            discovered_since: discoveredSince,
            include_domain_data: includeDomainData,
            risk_score_ranges: riskScoreRanges,
          },
          paramsSerializer: BRACKET_ARRAYS,
        })
      );
      return data;
    },
  },

  irisDetectGetBlocklistDomains: {
    isTool: false,
    scope: 'read',
    description:
      'Iris Detect watched domains with one escalation type: blocked (default) or google_safe (escalated to Google Web Risk). ' +
      'Returns watchlist_domains[] (id, domain, escalations[]) and total_count. DomainTools allows ONE query per hour on this list; ' +
      'further pages (offset) and preview calls are exempt. One page per call.',
    input: IrisDetectGetBlocklistDomainsInputSchema,
    handler: async (ctx, input: IrisDetectGetBlocklistDomainsInput) => {
      const { monitorId, limit, offset, preview, escalatedSince, escalationType } = input;
      const { data } = await domaintoolsRequest('irisDetectGetBlocklistDomains', () =>
        ctx.client.get(`${DETECT_URL}/domains/watched/`, {
          params: {
            monitor_id: monitorId,
            limit,
            offset,
            preview,
            escalated_since: escalatedSince,
            escalation_types: [escalationType],
          },
          paramsSerializer: BRACKET_ARRAYS,
        })
      );
      return data;
    },
  },

  irisDetectEscalateDomains: {
    isTool: false,
    scope: 'destroy',
    description:
      'Escalate up to 10 Iris Detect domains to Google Web Risk (an external submission that cannot be undone through the API). ' +
      'Escalating a new domain also moves it to Watched. Returns the DomainTools response as received.',
    input: IrisDetectEscalateDomainsInputSchema,
    handler: async (ctx, input: IrisDetectEscalateDomainsInput) => {
      const { data } = await domaintoolsRequest('irisDetectEscalateDomains', () =>
        ctx.client.post(`${DETECT_URL}/escalations/`, {
          watchlist_domain_ids: input.watchlistDomainIds,
          escalation_type: 'google_safe',
        })
      );
      return data;
    },
  },

  irisDetectBlocklistDomains: {
    isTool: false,
    scope: 'destroy',
    description:
      'Mark up to 100 Iris Detect domains as blocked; this also moves them to Watched. It only marks the domains in DomainTools: ' +
      'blocking traffic needs a firewall, DNS or web security connector. Cannot be undone through the API. Returns the DomainTools response as received.',
    input: IrisDetectBlocklistDomainsInputSchema,
    handler: async (ctx, input: IrisDetectBlocklistDomainsInput) => {
      const { data } = await domaintoolsRequest('irisDetectBlocklistDomains', () =>
        ctx.client.post(`${DETECT_URL}/escalations/`, {
          watchlist_domain_ids: input.watchlistDomainIds,
          escalation_type: 'blocked',
        })
      );
      return data;
    },
  },

  irisDetectIgnoreDomains: {
    isTool: false,
    scope: 'destroy',
    description:
      'Dismiss up to 100 Iris Detect domains: with state ignored (default) they leave New, move to Ignored and raise no more monitoring alerts. ' +
      'With state watched the domains move to Watched, which restores an ignored domain. Returns watchlist_domains[] with the new state of each domain.',
    input: IrisDetectIgnoreDomainsInputSchema,
    handler: async (ctx, input: IrisDetectIgnoreDomainsInput) => {
      const { data } = await domaintoolsRequest('irisDetectIgnoreDomains', () =>
        ctx.client.patch(`${DETECT_URL}/domains/`, {
          watchlist_domain_ids: input.watchlistDomainIds,
          state: input.state,
        })
      );
      return data;
    },
  },
};
