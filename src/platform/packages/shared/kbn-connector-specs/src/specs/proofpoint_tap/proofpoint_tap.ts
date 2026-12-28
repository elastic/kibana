/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Proofpoint TAP connector
 *
 * Reads threat events (SIEM API), threat, campaign and forensic intelligence, people risk and
 * decodes URL Defense links through the Proofpoint Targeted Attack Protection API at
 * https://tap-api-v2.proofpoint.com, with a TAP service principal and secret sent as HTTP Basic.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { API_ORIGIN, PROOFPOINT_TAP_CONNECTOR_TYPE_ID } from './constants';
import { peopleActions } from './people_actions';
import { siemActions } from './siem_actions';
import { threatActions } from './threat_actions';
import { urlActions } from './url_actions';

export const ProofpointTap: ConnectorSpec = {
  metadata: {
    id: PROOFPOINT_TAP_CONNECTOR_TYPE_ID,
    displayName: 'Proofpoint TAP',
    description: i18n.translate('connectorSpecs.proofpointTap.metadata.description', {
      defaultMessage:
        'Read threat events, campaigns, forensic reports, and the most attacked people in Proofpoint TAP, and decode rewritten URLs.',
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
        type: 'basic',
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.proofpointTap.auth.label', {
            defaultMessage: 'TAP service credential',
          }),
          meta: {
            username: {
              label: i18n.translate('connectorSpecs.proofpointTap.auth.username.label', {
                defaultMessage: 'Service principal',
              }),
              helpText: i18n.translate('connectorSpecs.proofpointTap.auth.username.helpText', {
                defaultMessage:
                  'Service principal of a TAP service credential, created in the TAP dashboard under Settings, Connected Applications.',
              }),
            },
            password: {
              label: i18n.translate('connectorSpecs.proofpointTap.auth.password.label', {
                defaultMessage: 'Secret',
              }),
              helpText: i18n.translate('connectorSpecs.proofpointTap.auth.password.helpText', {
                defaultMessage: 'Secret of the same service credential.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() => z.object({})),

  actions: {
    ...siemActions,
    ...threatActions,
    ...peopleActions,
    ...urlActions,
  },

  skill: [
    '## Proofpoint TAP',
    '',
    '- Events: `fetchAllEvents` (or one feed: `fetchDeliveredMessageEvents`, `fetchBlockedMessageEvents`, `fetchPermittedClickEvents`, `fetchBlockedClickEvents`, `fetchIssues`) with exactly one window of at most 1 hour: sinceSeconds (1 to 3600), sinceTime (within the last hour) or interval (30 seconds to 1 hour, up to 7 days back). Poll the next window from the returned queryEndTime.',
    '- Response size: TAP has no paging and Kibana refuses a response over 1 MB (xpack.actions.maxResponseContentLength). On a busy tenant use a shorter window, such as sinceSeconds 300 to 900, or ask the Kibana administrator to raise that setting.',
    '- An empty window is a normal result: empty arrays and queryEndTime.',
    '- Threats: take a threat id from an event (threatsInfoMap[].threatID or threatID) and call `getThreatSummary`, then `getForensics` for indicators.',
    '- Campaigns: `listCampaignIds` with an interval up to 1 day, then `getCampaign` for each id.',
    '- People: `listVeryAttackedPeople` and `listTopClickers` with window 14, 30 or 90.',
    '- Links: `decodeUrl` turns urldefense links into the original URL; a link it cannot decode comes back with success false.',
    '',
    'Quotas are counted per 24 hours. The SIEM actions share 1800 calls, and fetchPermittedClickEvents has its own 1800. listCampaignIds, listVeryAttackedPeople and listTopClickers allow only 50 calls, and getForensics 50 calls per threat id; a 429 error means the quota is used up, so do not call again right away.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.proofpointTap.test.description', {
      defaultMessage:
        'Reads the last minute of TAP SIEM events to check the service principal and secret. It uses one call of the SIEM quota.',
    }),
    handler: async (ctx) => {
      await ctx.client.get(`${API_ORIGIN}/v2/siem/all`, {
        params: { format: 'JSON', sinceSeconds: 60 },
      });
      return { message: 'Connected to Proofpoint TAP' };
    },
  },
};
