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
import type { EnrichDomainInput, IrisInvestigateInput, IrisPivotInput } from './types';
import { EnrichDomainInputSchema, IrisInvestigateInputSchema, IrisPivotInputSchema } from './types';

const INVESTIGATE_URL = `${API_ORIGIN}/v1/iris-investigate/`;

export const irisActions: ConnectorSpec['actions'] = {
  irisInvestigate: {
    isTool: true,
    scope: 'read',
    description:
      'Iris Investigate profiles: give exactly one of domain, ip or email. With domain it returns the profile of that one domain. ' +
      'With ip or email it returns every domain that points to that IP address or uses that email, the same request as irisPivot with pivotType ip or email; ' +
      'use irisInvestigate to profile one domain and irisPivot to find related domains. ' +
      'Returns response.results[] with the risk score, registration, infrastructure (IP addresses, name servers, mail servers, SSL) and tags, plus response.total_count. ' +
      'One page per call; when response.has_more_results is true, pass response.position as position for the next page. ' +
      'Each call counts against the Iris Investigate quota.',
    input: IrisInvestigateInputSchema,
    handler: async (ctx, input: IrisInvestigateInput) => {
      const { domain, ip, email, pageSize, position, parsedWhois } = input;
      const { data } = await domaintoolsRequest('irisInvestigate', () =>
        ctx.client.get(INVESTIGATE_URL, {
          params: { domain, ip, email, page_size: pageSize, position, parsed_whois: parsedWhois },
        })
      );
      return data;
    },
  },

  irisPivot: {
    isTool: true,
    scope: 'read',
    description:
      'Find domains that share one attribute (an IP address, email, SSL certificate hash, name server, mail server, registrant organization or redirect domain) through Iris Investigate. ' +
      'Use it to find related domains; for the profile of one domain use irisInvestigate. With pivotType ip or email it sends the same request as irisInvestigate with ip or email. ' +
      'Returns response.results[] and response.total_count. One page per call; when response.has_more_results is true, pass response.position as position for the next page. ' +
      'More than 10,000 matches returns response.limit_exceeded true: narrow the query. Each call counts against the Iris Investigate quota.',
    input: IrisPivotInputSchema,
    handler: async (ctx, input: IrisPivotInput) => {
      const { pivotType, value, pageSize, position } = input;
      const { data } = await domaintoolsRequest('irisPivot', () =>
        ctx.client.get(INVESTIGATE_URL, {
          params: { [pivotType]: value, page_size: pageSize, position },
        })
      );
      return data;
    },
  },

  enrichDomain: {
    isTool: true,
    scope: 'read',
    description:
      'Iris Enrich profiles for up to 100 domains in one call: risk score, registration and infrastructure per domain in response.results[]. ' +
      'Lighter than irisInvestigate and the better choice for enriching the domains of an alert. Domains without a profile are listed in response.missing_domains.',
    input: EnrichDomainInputSchema,
    handler: async (ctx, input: EnrichDomainInput) => {
      const { domains, parsedWhois } = input;
      const { data } = await domaintoolsRequest('enrichDomain', () =>
        ctx.client.get(`${API_ORIGIN}/v1/iris-enrich/`, {
          params: { domain: domains.join(','), parsed_whois: parsedWhois },
        })
      );
      return data;
    },
  },
};
