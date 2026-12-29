/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Tenable Security Center connector.
 *
 * Talks to a customer-hosted Security Center server through its REST API (`/rest`) with an
 * API key pair. Every call is sent exactly once and nothing is retried. A refused call is
 * thrown with the action, the status and the error_msg Security Center gave.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { acceptRiskActions } from './accept_risk_actions';
import { scRequest } from './client';
import { scanActions } from './scan_actions';
import { vulnerabilityActions } from './vulnerability_actions';

export const TenableSc: ConnectorSpec = {
  metadata: {
    id: '.tenable_sc',
    displayName: 'Tenable Security Center',
    description: i18n.translate('connectorSpecs.tenableSc.metadata.description', {
      defaultMessage:
        'Search vulnerabilities and hosts, launch scans and manage accept-risk rules in Tenable Security Center.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'api_key_header_with_tls',
        isRecommended: true,
        defaults: { headerField: 'x-apikey' },
        overrides: {
          meta: {
            apiKey: {
              label: i18n.translate('connectorSpecs.tenableSc.auth.apiKey.label', {
                defaultMessage: 'API keys',
              }),
              helpText: i18n.translate('connectorSpecs.tenableSc.auth.apiKey.helpText', {
                defaultMessage:
                  'Enter the access key and secret key of an API key pair generated for a Security Center user, in the format: accesskey=YOUR_ACCESS_KEY; secretkey=YOUR_SECRET_KEY; API keys must be allowed in the Security Center system configuration. The actions see and change only what this user can. Security Center shows the secret key only once, when the keys are generated.',
              }),
              placeholder: 'accesskey={{YOUR_ACCESS_KEY}}; secretkey={{YOUR_SECRET_KEY}};',
            },
            caCert: {
              helpText: i18n.translate('connectorSpecs.tenableSc.auth.caCert.helpText', {
                defaultMessage:
                  'PEM certificate of the authority that issued the Security Center server certificate. Upload it when the server uses a certificate from a private authority, such as the one Security Center creates at installation.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate('connectorSpecs.tenableSc.auth.verificationMode.helpText', {
                defaultMessage:
                  'How strictly to check the server certificate. Use "full" when the host name or IP address of the URL is on the server certificate, and "certificate" when it is not.',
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
          .describe('Tenable Security Center server address')
          .meta({
            widget: 'text',
            placeholder: 'https://securitycenter.example.com',
            label: i18n.translate('connectorSpecs.tenableSc.config.url.label', {
              defaultMessage: 'Security Center URL',
            }),
            helpText: i18n.translate('connectorSpecs.tenableSc.config.url.helpText', {
              defaultMessage:
                'Address of your Security Center server with https, for example https://securitycenter.example.com. The connector adds the /rest path. If you use xpack.actions.allowedHosts, add this host.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    ...vulnerabilityActions,
    ...scanActions,
    ...acceptRiskActions,
  },

  skill: [
    '## Tenable Security Center',
    '',
    'Answer which hosts are vulnerable, how badly, and whether a fix or an accepted risk covers them.',
    '',
    '### Investigate',
    '- `searchAssets` resolves an IP or DNS name to the host; `searchVulnerabilities` lists its findings. Give at least one target filter (CVE, plugin, IP, DNS name, asset list or scan result).',
    '- Findings are about 3 KB each, so a page holds at most 20: page with `startOffset` and call `getPlugin` for the full description and solution of one plugin.',
    '- Repository ids come from `listRepositories`, asset list ids from `listAssetLists`.',
    '',
    '### Scans',
    '- `listScans` gives the scan ids, `listScanResults` the runs (`truncated` true means the list is not complete: narrow the time window), `getScanResult` the status of one run. `launchScan` is not an agent tool: tell the user which scan id to launch. A running scan is stopped in Security Center.',
    '',
    '### Accepted risk',
    '- `listAcceptRiskRules` shows which findings are accepted. `acceptRisk`, `deleteAcceptRiskRule` and `applyAcceptRiskRules` are not agent tools: tell the user the repository, plugin and hosts to use.',
    '- After `deleteAcceptRiskRule`, the findings stay accepted until `applyAcceptRiskRules` runs for the rule repository.',
    '',
    '### Gotchas',
    '- Paged lists return totalRecords as a numeric string; the next page starts at startOffset + returnedRecords.',
    '- Errors carry the action, the HTTP status and the message Security Center gave; nothing is retried.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.tenableSc.test.description', {
      defaultMessage:
        'Reads the user the API keys belong to, which checks the URL, the certificate trust and the keys.',
    }),
    handler: async (ctx) => {
      const user = await scRequest<{ username: string }>(ctx, {
        action: 'connection test',
        method: 'GET',
        path: '/currentUser',
        params: { fields: 'id,username' },
      });
      return { username: user.username };
    },
  },
};
