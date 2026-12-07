/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cisco Identity Services Engine (ISE) connector.
 *
 * Talks to a customer-hosted ISE deployment through two interfaces on the same address:
 * the External RESTful Services API (`/ers/config`, JSON) for Adaptive Network Control
 * policies, endpoints, groups, network devices and nodes, and the Monitoring API
 * (`/admin/API/mnt`, XML) for sessions and change-of-authorization commands.
 *
 * Every call is sent exactly once and nothing is retried. A refused call is thrown with the
 * action, the status and the reason ISE gave.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { ancActions } from './anc_actions';
import { ersRequest, type SearchResultBody } from './client';
import { endpointActions } from './endpoint_actions';
import { sessionActions } from './session_actions';

export const CiscoIse: ConnectorSpec = {
  metadata: {
    id: '.cisco_ise',
    displayName: 'Cisco ISE',
    description: i18n.translate('connectorSpecs.ciscoIse.metadata.description', {
      defaultMessage:
        'Quarantine endpoints with ANC policies, disconnect or re-authenticate sessions, and read sessions, endpoints and devices in Cisco ISE.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'basic_with_tls',
        isRecommended: true,
        defaults: {},
        overrides: {
          meta: {
            username: {
              helpText: i18n.translate('connectorSpecs.ciscoIse.auth.username.helpText', {
                defaultMessage:
                  'An ISE administrator account that may use both APIs this connector calls. For the configuration API the account must be in the ERS Admin group (ERS Operator is enough when only agents use the connector), and the External RESTful Services API must be turned on for the node (Administration, System, Settings, API Settings). For the session and change-of-authorization actions it must be in the MnT Admin group.',
              }),
            },
            caCert: {
              widget: 'fileUpload',
              widgetOptions: { accept: '.pem,.crt' },
              helpText: i18n.translate('connectorSpecs.ciscoIse.auth.caCert.helpText', {
                defaultMessage:
                  'PEM certificate of the authority that issued the admin certificate of the ISE node. ISE deployments usually present a certificate a public authority did not issue, so upload that authority certificate here.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate('connectorSpecs.ciscoIse.auth.verificationMode.helpText', {
                defaultMessage:
                  'How strictly to check the ISE certificate. Use "full" when the ISE URL is the host name on the certificate. Use "certificate" when you reach the node by IP address or by another name, because the host name then does not match the certificate.',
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
        url: z
          .url({ protocol: /^https$/ })
          .max(2048)
          .describe('Cisco ISE administration node address')
          .meta({
            widget: 'text',
            placeholder: 'https://ise.example.com',
            label: i18n.translate('connectorSpecs.ciscoIse.config.url.label', {
              defaultMessage: 'ISE URL',
            }),
            helpText: i18n.translate('connectorSpecs.ciscoIse.config.url.helpText', {
              defaultMessage:
                'Address of your ISE administration node with https, for example https://ise.example.com. Do not include a path. Both interfaces this connector uses are reached through it on port 443. If you use xpack.actions.allowedHosts, add this host.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    ...ancActions,
    ...endpointActions,
    ...sessionActions,
  },

  skill: [
    '## Cisco ISE',
    '',
    'Find out who and what is behind an address on the network, then contain the endpoint.',
    '',
    '### Investigate',
    '- `getSession` takes an IP or a MAC address and answers `found: false` when there is no active session, rather than failing.',
    '- `listActiveSessions` is the whole active list in one answer, capped by `maxItems`; it is the heaviest call on a busy deployment.',
    '- `getEndpoint` takes an endpoint identifier or a MAC address; `listEndpoints`, `listEndpointGroups` and `listNetworkDevices` take an optional filter, given as `filterField`, `filterOperator` and `filterValue` together.',
    '',
    '### Contain',
    '- `applyAncPolicy`, `terminateSession`, `reauthenticateEndpoint` and `clearAncPolicy` are not agent tools: they run only from workflows or the connector API. Find the endpoint, its session and the policy name, then tell the user which action to run with which values.',
    '- `listAncPolicies` gives the policy names; `applyAncPolicy` applies one to a MAC or an IP address. ISE resolves an IP address to the endpoint itself.',
    '- Confirm a quarantine with `listAncEndpoints`, then `getAncEndpoint` with the identifier it returns: the list itself carries no MAC address or policy name.',
    '- `terminateSession` and `reauthenticateEndpoint` need the policy service node that owns the session. Leave `psnHostname` out and the connector reads it from the session, or take it from `listIseNodes`.',
    '',
    '### Release',
    '- After the investigation clears the device, `clearAncPolicy` lifts the quarantine. ISE removes whatever ANC policy the endpoint carries, so read it with `getAncEndpoint` first.',
    '',
    '### Gotchas',
    '- Lists return one page per call: `size` is at most 100 and `page` starts at 1. A total of 0 is an empty list, not a failure.',
    '- An ANC policy name is also its identifier, and an endpoint can only carry one ANC policy at a time.',
    '- `terminateSession` with `portOption: 2` shuts the switch port down until someone re-enables it on the switch.',
    '- Nothing is retried. A refused call is reported with the status and the reason ISE gave.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.ciscoIse.test.description', {
      defaultMessage:
        'Reads one endpoint group, which checks the address, the credentials and that the configuration API is turned on for the node.',
    }),
    handler: async (ctx) => {
      const body = await ersRequest<SearchResultBody>(ctx, {
        action: 'connection test',
        method: 'GET',
        path: '/endpointgroup',
        params: { size: 1, page: 1 },
      });
      const total = body?.SearchResult?.total;
      if (typeof total !== 'number') {
        throw new Error(
          'Cisco ISE did not answer with an endpoint group list. Check that the URL is the ISE administration node and that the External RESTful Services API is turned on for it.'
        );
      }
      return { endpointGroups: total };
    },
  },
};
