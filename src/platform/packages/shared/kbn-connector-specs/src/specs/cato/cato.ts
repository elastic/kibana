/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cato Networks connector
 *
 * Threat response and investigation over the Cato GraphQL API (one POST endpoint per account):
 * block lists (containers), users and sessions, quarantine and host isolation through rule
 * source lists, policy publishing, XDR stories, the events feed and sites.
 *
 * Auth: `x-api-key: <Cato API key>`; every request carries the configured account id.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { catoRequest, DEFAULT_API_URL, getAccountId } from './client';
import { containerActions } from './container_actions';
import { investigationActions } from './investigation_actions';
import { policyActions } from './policy_actions';
import { SITE_LOOKUP } from './queries';

export const Cato: ConnectorSpec = {
  metadata: {
    id: '.cato',
    displayName: 'Cato Networks',
    description: i18n.translate('connectorSpecs.cato.metadata.description', {
      defaultMessage:
        'Investigate and contain threats in Cato Networks: block destinations, quarantine users, isolate hosts and read XDR stories.',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header',
        defaults: { headerField: 'x-api-key' },
        overrides: {
          meta: {
            'x-api-key': {
              label: i18n.translate('connectorSpecs.cato.auth.apiKey.label', {
                defaultMessage: 'API key',
              }),
              helpText: i18n.translate('connectorSpecs.cato.auth.apiKey.helpText', {
                defaultMessage:
                  'A Cato API key (Administration > API Management). Give it Viewer on Containers, Users, Stories, Events, Sites and the Internet Firewall, WAN Firewall and Client Connectivity policies, and Editor on the same areas for the actions that change data. If the key has an IP allow list, add the Kibana egress address.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z
      .object({
        apiUrl: z
          .url({ protocol: /^https$/, hostname: /^(?:[a-z0-9-]+\.)*catonetworks\.com$/ })
          .max(2048)
          .default(DEFAULT_API_URL)
          .describe('Cato API endpoint')
          .meta({
            widget: 'text',
            placeholder: DEFAULT_API_URL,
            label: i18n.translate('connectorSpecs.cato.config.apiUrl.label', {
              defaultMessage: 'API URL',
            }),
            helpText: i18n.translate('connectorSpecs.cato.config.apiUrl.helpText', {
              defaultMessage:
                'The Cato API endpoint of your account. Keep the default unless Cato gave your account a regional API host. Only https addresses on a catonetworks.com host are accepted.',
            }),
          }),
        accountId: z
          .string()
          .trim()
          .min(1)
          .max(20)
          .regex(/^\d+$/, 'The Cato account ID is numeric')
          .describe('Cato account ID')
          .meta({
            widget: 'text',
            label: i18n.translate('connectorSpecs.cato.config.accountId.label', {
              defaultMessage: 'Account ID',
            }),
            helpText: i18n.translate('connectorSpecs.cato.config.accountId.helpText', {
              defaultMessage:
                'Your numeric Cato account ID, shown in the Cato Management Application under Administration > General Info.',
            }),
          }),
      })
      .strict()
  ),

  actions: {
    ...containerActions,
    ...policyActions,
    ...investigationActions,
  },

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description: i18n.translate('connectorSpecs.cato.test.description', {
      defaultMessage:
        'Looks up one site of the configured account to check the API key, its IP allow list and the account ID.',
    }),
    handler: async (ctx) => {
      const accountId = getAccountId(ctx);
      const data = await catoRequest<{ entityLookup?: { total?: number | null } | null }>(
        ctx,
        'test',
        SITE_LOOKUP,
        { accountId, search: '', from: 0, limit: 1 }
      );
      if (!data.entityLookup) {
        throw new Error('test: the Cato API returned no site lookup result');
      }
      return { message: `Connected to Cato account ${accountId}` };
    },
  },

  skill: [
    '## Cato Networks connector',
    '',
    'Every action works on the one Cato account configured on the connector. Read actions are agent tools, except listEvents (its pages can be very large); actions that change data are not.',
    '',
    '### Investigate',
    '- `listStories` (time frame such as last.P1D) then `getStory` with an id from it.',
    '- `lookupUser` by email or searchTerm gives the numeric user id of a user.',
    '- `listFirewallRules` shows the rules of a policy and its unpublished revisions.',
    '',
    '### Block lists',
    '- `listContainers` finds a container; `listDestinations` with value checks whether a domain or IP is in it (valueFound is also false when the container does not exist).',
    '',
    '### Gotchas',
    '- A block rule with an empty source matches everyone, so quarantine and isolation rules keep a placeholder entry.',
    '- Paged actions return one page: pass from (users, stories, sites) for the next.',
  ].join('\n'),
};
