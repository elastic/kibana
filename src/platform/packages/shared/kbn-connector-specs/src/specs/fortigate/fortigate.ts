/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Fortinet FortiGate (FortiOS) connector
 *
 * Containment actions against the FortiOS REST API (/api/v2) of a customer-hosted FortiGate:
 * address-group blocks, quarantine bans, URL filter entries and firewall policy maintenance.
 *
 * Auth: `Authorization: Bearer <token>` with the token of a REST API administrator.
 * Every call is sent exactly once; nothing is retried, because three failed token logins from
 * one source address within 60 seconds lock that address out for a doubling period.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { addressActions } from './address_actions';
import { FORTIGATE_CONNECTOR_TYPE_ID } from './constants';
import { policyActions } from './policy_actions';
import { quarantineActions } from './quarantine_actions';
import { readActions, runTestConnectivity } from './read_actions';
import { urlFilterActions } from './urlfilter_actions';

export const Fortigate: ConnectorSpec = {
  metadata: {
    id: FORTIGATE_CONNECTOR_TYPE_ID,
    displayName: 'Fortinet FortiGate',
    description: i18n.translate('connectorSpecs.fortigate.metadata.description', {
      defaultMessage:
        'Block addresses, domains and URLs on Fortinet FortiGate, quarantine hosts, and read firewall addresses, groups and policies.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
    docsUrl: 'https://www.elastic.co/docs/reference/kibana/connectors-kibana/fortigate-action-type',
  },

  auth: {
    types: [
      {
        type: 'bearer',
        defaults: {},
        overrides: {
          meta: {
            token: {
              label: i18n.translate('connectorSpecs.fortigate.auth.token.label', {
                defaultMessage: 'REST API token',
              }),
              helpText: i18n.translate('connectorSpecs.fortigate.auth.token.helpText', {
                defaultMessage:
                  'Token of a FortiGate REST API administrator (System > Administrators > Create New > REST API Admin). FortiOS shows the token once. Paste the token only: the connector sends the Authorization header itself. Give the administrator profile only the permissions of the actions you use, in the virtual domains you use: read on Firewall address, Firewall policy, Web filter and Monitor > User for the list actions and the connector test, write on Firewall address for the address and address group actions, write on Firewall policy for the policy actions, write on Web filter for URL blocks, write on Monitor > User for quarantine bans, and read on System > VDOM to list virtual domains. The Kibana address must be in the trusted hosts of that administrator.',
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
          .url({ protocol: /^https$/ })
          .max(2048)
          .describe('FortiGate management address')
          .meta({
            widget: 'text',
            placeholder: 'https://fortigate.example.com',
            validate: { allowedHosts: true },
            label: i18n.translate('connectorSpecs.fortigate.config.apiUrl.label', {
              defaultMessage: 'FortiGate URL',
            }),
            helpText: i18n.translate('connectorSpecs.fortigate.config.apiUrl.helpText', {
              defaultMessage:
                'Address of your own FortiGate management interface with https, for example https://fortigate.example.com or https://fortigate.example.com:8443. FortiGate is customer-hosted, so there is no vendor address and no region to choose. The connector adds the API path. The host must be in the Kibana allowed hosts list. A unit that presents its factory certificate needs an entry under xpack.actions.customHostSettings in kibana.yml.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['apiUrl'] },

  actions: {
    ...readActions,
    ...addressActions,
    ...urlFilterActions,
    ...quarantineActions,
    ...policyActions,
  },

  skill: [
    '## Fortinet FortiGate',
    '',
    'Contain an address, a domain or a URL on a customer-hosted FortiGate, and read back what changed.',
    '',
    '### Before you block',
    '- The blocklist address group and the deny policy that uses it must already exist. The connector never creates them: when the group is missing the action says so by name.',
    '- `listAddressGroups` shows the groups and their members; `listFirewallPolicies` shows which policy uses a group and in what order policies are evaluated.',
    '',
    '### Containment',
    '- Durable: `blockIp` or `blockDomain` with the group name, then `listAddressGroups` with that name to see the member.',
    '- Immediate but volatile: `banIp` quarantines an address straight away; `listBannedIps` shows the entries. These bans live in the unit memory and are lost on a reboot unless banned-ip-persistency is enabled.',
    '- Web: `listUrlFilterEntries` gives the table id, then `blockUrl`. A profile with no URL filter table bound to it cannot be used; the action says what the administrator has to create.',
    '',
    '### Reversing a containment',
    'You cannot reverse a block or a ban yourself: removing enforcement runs from a workflow or is done by a person. Tell the user what has to be reversed, with the group name and the value:',
    '- IP block: the address object kbn-block-<ip> is removed from the blocklist group, and deleted when nothing else references it.',
    '- Domain block: the address object kbn-block-<domain> is removed from the blocklist group and then deleted. The IP unblock takes IPv4 addresses only, so it cannot reverse a domain block.',
    '- Quarantine ban: the ban is cleared for the addresses named, or it ends on its own when its expiry passes.',
    '- Afterwards `listAddressGroups` and `listBannedIps` confirm the result.',
    '',
    '### Gotchas',
    '- Virtual domain names are case-sensitive: `root` works, `ROOT` is refused like an unknown domain. `listVdoms` gives valid values.',
    '- Lists return one page per call. For the next page send `nextStart` from the result as `start`; `nextIdx` is a table index, not a cursor.',
    '- Nothing is retried. A failed call is reported with the FortiGate message; three failed token logins lock the Kibana address out for a doubling period.',
    '- Repeating a block is safe: an address that is already blocked is reported as already blocked and nothing is written.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.fortigate.test.description', {
      defaultMessage:
        'Checks the management address, the API token and the Firewall address read permission with one small read.',
    }),
    handler: async (ctx) => runTestConnectivity(ctx, {}),
  },
};
