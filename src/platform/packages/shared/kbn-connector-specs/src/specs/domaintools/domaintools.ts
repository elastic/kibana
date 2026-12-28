/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN, DOMAINTOOLS_CONNECTOR_TYPE_ID } from './constants';
import { detectActions } from './detect_actions';
import { irisActions } from './iris_actions';
import { lookupActions } from './lookup_actions';

export const DomainToolsConnector: ConnectorSpec = {
  metadata: {
    id: DOMAINTOOLS_CONNECTOR_TYPE_ID,
    displayName: 'DomainTools',
    description: i18n.translate('connectorSpecs.domaintools.metadata.description', {
      defaultMessage:
        'Investigate domains, IP addresses and WHOIS records in DomainTools and triage lookalike domains found by Iris Detect.',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        defaults: { headerField: 'X-Api-Key' },
        overrides: {
          meta: {
            'X-Api-Key': {
              label: i18n.translate('connectorSpecs.domaintools.auth.apiKey.label', {
                defaultMessage: 'API key',
              }),
              helpText: i18n.translate('connectorSpecs.domaintools.auth.apiKey.helpText', {
                defaultMessage:
                  'Your DomainTools API key. The API username is not needed. Each action needs the matching DomainTools product: Iris Investigate, Iris Enrich, Iris Detect (the escalate, block and ignore actions also need the Iris Detect Escalate and Ignore permissions), Domain Risk Score, Parsed WHOIS, WHOIS History, Hosting History, Reverse WHOIS or Reverse IP.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() => z.object({})),

  actions: {
    ...irisActions,
    ...lookupActions,
    ...detectActions,
  },

  skill: [
    '## DomainTools',
    '',
    '- One domain: `getDomainReputation` for a quick risk verdict, `irisInvestigate` for the full profile (registration, infrastructure, SSL, tags). Several domains from an alert: `enrichDomain` (up to 100 per call).',
    '- Pivots: `irisPivot` finds domains sharing an IP address, email, SSL hash, name server, mail server, registrant organization or redirect domain. `reverseIp` lists the domains on an IP address, `getReverseWhois` the domains whose WHOIS records name a registrant.',
    '- Registration: `lookupWhois` for the parsed WHOIS record, `lookupWhoisHistory` for past records, `getHostingHistory` for IP address and name server changes.',
    '- Iris Detect: `irisDetectListMonitors` for monitor ids, `irisDetectGetNewDomains` for new lookalike domains, `irisDetectGetBlocklistDomains` for domains marked blocked or escalated to Google Web Risk. The two domain lists allow one query per hour; read further pages with offset.',
    '- Quota: every Iris Investigate and Iris pivot call counts against the Investigate quota, and `getReverseWhois` with mode purchase can use the Reverse WHOIS allowance; use mode quote to see the count and price first. `getAccountInformation` shows the products and remaining quota.',
    '',
    'Marking detected domains as blocked, escalating them to Google Web Risk or ignoring them is not available here: ask the user to do it in Iris Detect. A block mark or an escalation cannot be undone through the DomainTools API; an ignored domain is moved back to Watched in the Iris Detect UI.',
    'A 403 error means the API key lacks the DomainTools product the action needs; a 503 error can mean the rate limit was reached. Tell the user which product the action needs.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.domaintools.test.description', {
      defaultMessage:
        'Reads the account information to check that DomainTools accepts the API key.',
    }),
    handler: async (ctx) => {
      await ctx.client.get(`${API_ORIGIN}/v1/account/`);
      return { message: 'Connected to DomainTools' };
    },
  },
};
