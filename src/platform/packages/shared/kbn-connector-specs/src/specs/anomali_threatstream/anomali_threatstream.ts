/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Anomali ThreatStream connector.
 *
 * Searches and scores threat intelligence, imports and updates observables, manages
 * investigations and their linked entities, and detonates files and URLs in the ThreatStream
 * sandbox, on ThreatStream cloud (US or EU) or an on-premises appliance. Auth: the account
 * username and API key, sent as `Authorization: apikey <username>:<apiKey>`. Every action sends
 * one request and nothing is retried.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { associationActions } from './association_actions';
import { tsRequest } from './client';
import { incidentActions } from './incident_actions';
import { intelligenceActions } from './intelligence_actions';
import { sandboxActions } from './sandbox_actions';

export const AnomaliThreatStream: ConnectorSpec = {
  metadata: {
    id: '.anomali_threatstream',
    displayName: 'Anomali ThreatStream',
    description: i18n.translate('connectorSpecs.anomaliThreatStream.metadata.description', {
      defaultMessage:
        'Search threat intelligence, update observables and investigations, and detonate files and URLs in Anomali ThreatStream.',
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
        type: 'api_key_header_with_tls',
        isRecommended: true,
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.anomaliThreatStream.auth.label', {
            defaultMessage: 'ThreatStream API key',
          }),
          meta: {
            apiKey: {
              label: i18n.translate('connectorSpecs.anomaliThreatStream.auth.apiKey.label', {
                defaultMessage: 'Username and API key',
              }),
              placeholder: 'apikey analyst@example.com:YOUR_API_KEY',
              helpText: i18n.translate('connectorSpecs.anomaliThreatStream.auth.apiKey.helpText', {
                defaultMessage:
                  'Enter the word apikey, a space, then the ThreatStream username (email), a colon, and the API key of the same account, for example: apikey analyst@example.com:1a2b3c. The actions see and change only what this user can.',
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
          .default('https://api.threatstream.com')
          .describe('ThreatStream API URL')
          .meta({
            widget: 'text',
            placeholder: 'https://api.threatstream.com',
            label: i18n.translate('connectorSpecs.anomaliThreatStream.config.url.label', {
              defaultMessage: 'ThreatStream API URL',
            }),
            helpText: i18n.translate('connectorSpecs.anomaliThreatStream.config.url.helpText', {
              defaultMessage:
                'Address of the ThreatStream API with https: https://api.threatstream.com (US cloud), https://api-eu.threatstream.com (EU cloud) or your on-premises appliance. Do not include a path. If you use xpack.actions.allowedHosts, add this host.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    ...intelligenceActions,
    ...incidentActions,
    ...sandboxActions,
    ...associationActions,
  },

  skill: [
    '## Anomali ThreatStream',
    '',
    'Answer what ThreatStream knows about an indicator, which investigations are open, and what the sandbox found.',
    '',
    '### Investigate an indicator',
    '- `getIndicatorReputation` looks up one exact value (IP, domain, URL, hash, email): an empty objects list means ThreatStream has no active record (set includeInactive to also check inactive and false-positive records). Read confidence (0-100), meta.severity, threat_type and itype.',
    '- `searchIntelligence` filters observables by value (exact, contains, startswith), type, itype, confidence, status, TLP, threat type or feed id, or takes an advanced query instead of those filters.',
    '- `getObservable` reads one observable by id; `listThreatModels` finds actors, campaigns, malware and other threat-model entities by name; `listAssociations` lists what is linked to one of them.',
    '',
    '### Investigations',
    '- `listIncidents` lists investigations (status in-progress for open ones); `getIncident` reads one; `listAssociations` with entityType investigation lists its linked entities.',
    '',
    '### Sandbox and imports',
    '- Agents cannot import observables, change them, create or update investigations, link entities or detonate files and URLs: tell the user what to do in ThreatStream, or which workflow to run.',
    '- `getDetonationReport` reads a submission by id (view status or report); `getImportSession` reads an import session (status, numIndicators, numRejected).',
    '',
    '### Gotchas',
    '- Lists return one page: meta.total_count and meta.next, then objects. Page with offset (add the rows returned).',
    '- ThreatStream allows about 150 intelligence reads and 750 threat-model searches per minute per user and 90 imports per hour per organization; the other calls (investigations, sandbox, associations, import sessions) about 1 per minute per user. Space your calls.',
    '- Errors carry the action, the HTTP status and the ThreatStream message; nothing is retried.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.anomaliThreatStream.test.description', {
      defaultMessage:
        'Reads one observable, which checks the URL, the certificate settings, the username and the API key.',
    }),
    handler: async (ctx) => {
      await tsRequest(ctx, 'connection test', {
        method: 'GET',
        path: '/api/v2/intelligence/',
        params: { limit: 1 },
      });
      return {};
    },
  },
};
