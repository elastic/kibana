/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cisco FTD connector
 *
 * Containment and lookups on a Cisco Secure Firewall Threat Defense device managed locally by
 * Firewall Device Manager, through the Device Manager REST API (v6). The connector signs in with
 * the stored username and password (password grant), keeps the access token in memory and sends
 * it as a bearer token. Every change is staged until a deployment runs.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec';
import { ftdRequest } from './client';
import type { FtdPage } from './client';
import { objectActions } from './object_actions';
import { readActions } from './read_actions';
import { ruleActions } from './rule_actions';

export const CiscoFtd: ConnectorSpec = {
  metadata: {
    id: '.cisco_ftd',
    displayName: 'Cisco FTD',
    description: i18n.translate('connectorSpecs.ciscoFtd.metadata.description', {
      defaultMessage:
        'Block IP addresses and manage access rules, network objects and deployments on a Cisco FTD device.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'oauth_password',
        isRecommended: true,
        defaults: { requestBodyFormat: 'json', verificationMode: 'full' },
        overrides: {
          meta: {
            tokenUrl: {
              helpText: i18n.translate('connectorSpecs.ciscoFtd.auth.tokenUrl.helpText', {
                defaultMessage:
                  'The Device Manager token address: the device address followed by /api/fdm/v6/fdm/token, for example https://ftd.example.com/api/fdm/v6/fdm/token.',
              }),
            },
            clientId: { hidden: true },
            scope: { hidden: true },
            username: {
              helpText: i18n.translate('connectorSpecs.ciscoFtd.auth.username.helpText', {
                defaultMessage:
                  'A Firewall Device Manager account with API access. Cisco documents the admin account; the change actions and deploy need write access.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate('connectorSpecs.ciscoFtd.auth.verificationMode.helpText', {
                defaultMessage:
                  'How to verify the device certificate. Device Manager uses a self-signed certificate by default: upload it as the CA certificate and use certificate when the address does not match the certificate name.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      url: UISchemas.url('https://ftd.example.com')
        .max(2048)
        .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:', {
          message: 'The device address must start with https://',
        })
        .describe('Address of the device management interface')
        .meta({
          label: i18n.translate('connectorSpecs.ciscoFtd.config.url.label', {
            defaultMessage: 'Device address',
          }),
          helpText: i18n.translate('connectorSpecs.ciscoFtd.config.url.helpText', {
            defaultMessage:
              'The https address of the device management interface: host name or IP address, with a port when it is not 443. Do not include a path.',
          }),
        }),
    })
  ),

  validateUrls: { fields: ['url'] },

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.ciscoFtd.test.description', {
      defaultMessage:
        'Signs in to the device and reads one access policy to check the address, certificate settings and credentials.',
    }),
    handler: async (ctx) => {
      const page = await ftdRequest<FtdPage>(ctx, {
        method: 'GET',
        path: '/policy/accesspolicies',
        params: { limit: 1 },
      });
      if (!Array.isArray(page?.items)) {
        throw new Error(
          'The device answered without an access policy list; check that the address points to Firewall Device Manager.'
        );
      }
      return { connected: true };
    },
  },

  skill: [
    '## Cisco FTD Connector',
    '',
    'Use this connector to look up and contain threats on a Cisco FTD firewall managed by Firewall Device Manager.',
    '',
    '### Changes',
    '- `createNetworkObject` and `createNetworkGroup` stage objects that rules can use. Access rules and deployments are made by a workflow or a person, not by an agent.',
    '- Every change is staged: it is enforced only after a deployment. Say so in the answer.',
    '',
    '### Look things up',
    '- `listAccessPolicies` returns the policy id that `listAccessRules` takes as parentId.',
    '- `listNetworkObjects` with a name filter (name:<object name>) shows whether an object already exists.',
    '- `listNetworkGroups`, `listInterfaces` and `getDeploymentStatus` read groups, interfaces and a deployment job.',
    '',
    '### Paging',
    '- List actions return one page (items and paging). Pass offset and limit; the next page starts at offset + limit. The last page has fewer items than limit.',
  ].join('\n'),

  actions: {
    ...readActions,
    ...ruleActions,
    ...objectActions,
  },
};
