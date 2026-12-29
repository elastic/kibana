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
  GetDomainReputationInput,
  GetHostingHistoryInput,
  GetReverseWhoisInput,
  LookupWhoisHistoryInput,
  LookupWhoisInput,
  ReverseIpInput,
} from './types';
import {
  GetAccountInformationInputSchema,
  GetDomainReputationInputSchema,
  GetHostingHistoryInputSchema,
  GetReverseWhoisInputSchema,
  LookupWhoisHistoryInputSchema,
  LookupWhoisInputSchema,
  ReverseIpInputSchema,
} from './types';

const pathUrl = (segment: string, route: string) =>
  `${API_ORIGIN}/v1/${encodeURIComponent(segment)}/${route}/`;

export const lookupActions: ConnectorSpec['actions'] = {
  getDomainReputation: {
    isTool: true,
    scope: 'read',
    description:
      'DomainTools Domain Risk Score of one domain: response.risk_score (0-100, the highest component score) and response.components[] ' +
      '(proximity, threat_profile, threat_profile_malware, threat_profile_phishing, threat_profile_spam, zerolist). Use it for a quick verdict on a domain.',
    input: GetDomainReputationInputSchema,
    handler: async (ctx, input: GetDomainReputationInput) => {
      const { data } = await domaintoolsRequest('getDomainReputation', () =>
        ctx.client.get(`${API_ORIGIN}/v1/risk/`, {
          params: { domain: input.domain },
        })
      );
      return data;
    },
  },

  lookupWhois: {
    isTool: true,
    scope: 'read',
    description:
      'Parsed WHOIS record of a domain or an IP address: response.registrant, response.registration (dates and registrar), response.name_servers[] and response.parsed_whois. ' +
      'When DomainTools cannot parse the record, the result holds the raw record in response.whois.record and response.error.code 206.',
    input: LookupWhoisInputSchema,
    handler: async (ctx, input: LookupWhoisInput) => {
      const { data } = await domaintoolsRequest('lookupWhois', () =>
        ctx.client.get(pathUrl(input.query, 'whois/parsed'))
      );
      return data;
    },
  },

  getReverseWhois: {
    isTool: true,
    scope: 'read',
    description:
      'Reverse WHOIS: domains whose current or historic WHOIS records contain the given terms, such as a registrant email or organization. ' +
      'Quote first: mode quote (default) returns only response.domain_count and response.report_price. Then mode purchase returns response.domains[] and may use the Reverse WHOIS allowance.',
    input: GetReverseWhoisInputSchema,
    handler: async (ctx, input: GetReverseWhoisInput) => {
      const { terms, exclude, scope, mode } = input;
      const { data } = await domaintoolsRequest('getReverseWhois', () =>
        ctx.client.get(`${API_ORIGIN}/v1/reverse-whois/`, {
          params: { terms, exclude, scope, mode },
        })
      );
      return data;
    },
  },

  lookupWhoisHistory: {
    isTool: true,
    scope: 'read',
    description:
      'WHOIS history of a domain, newest first by default: response.history[] (date, is_private, whois with registrant, registration, name servers and the record) and response.record_count. ' +
      'mode count returns only record_count; check_existence only says whether history exists. One page per call (offset and limit); records read count against the monthly allowance.',
    input: LookupWhoisHistoryInputSchema,
    handler: async (ctx, input: LookupWhoisHistoryInput) => {
      const { domain, limit, offset, sort, mode } = input;
      const { data } = await domaintoolsRequest('lookupWhoisHistory', () =>
        ctx.client.get(pathUrl(domain, 'whois/history'), {
          params: { limit, offset, sort, mode },
        })
      );
      return data;
    },
  },

  getHostingHistory: {
    isTool: true,
    scope: 'read',
    description:
      'Hosting history of a domain: response.ip_history[] (action, pre_ip, post_ip, actiondate) and response.nameserver_history[] (action, pre_mns, post_mns, actiondate). ' +
      'response.registrar_history is deprecated by DomainTools and comes back empty.',
    input: GetHostingHistoryInputSchema,
    handler: async (ctx, input: GetHostingHistoryInput) => {
      const { data } = await domaintoolsRequest('getHostingHistory', () =>
        ctx.client.get(pathUrl(input.domain, 'hosting-history'))
      );
      return data;
    },
  },

  reverseIp: {
    isTool: true,
    scope: 'read',
    description:
      'Domains hosted on an IP address: give ip, or domain to use the IP addresses that domain points to. response.ip_addresses.domain_count is the total known; ' +
      'domain_names[] holds at most limit names per address (default 25); raise limit for more. For a domain with several IP addresses, response.ip_addresses is a list.',
    input: ReverseIpInputSchema,
    handler: async (ctx, input: ReverseIpInput) => {
      const { ip, domain, limit } = input;
      const url = ip ? pathUrl(ip, 'host-domains') : pathUrl(domain ?? '', 'reverse-ip');
      const { data } = await domaintoolsRequest('reverseIp', () =>
        ctx.client.get(url, { params: { limit } })
      );
      return data;
    },
  },

  getAccountInformation: {
    isTool: true,
    scope: 'read',
    description:
      'DomainTools account and product entitlements: response.account (api_username, active) and response.products[] ' +
      '(id, per_month_limit, per_minute_limit, usage, expiration_date). Use it to check which products and how much quota remain; it spends no product quota.',
    input: GetAccountInformationInputSchema,
    handler: async (ctx) => {
      const { data } = await domaintoolsRequest('getAccountInformation', () =>
        ctx.client.get(`${API_ORIGIN}/v1/account/`)
      );
      return data;
    },
  },
};
