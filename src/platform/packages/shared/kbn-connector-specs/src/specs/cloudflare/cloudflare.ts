/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cloudflare connector
 *
 * Edge containment and remediation: IP access rules, WAF custom rules, account IP lists,
 * firewall events (GraphQL Analytics API), cache purge, DNS records and the zone security level.
 * Every call goes to the single global API host https://api.cloudflare.com/client/v4 with an
 * API token (Authorization: Bearer).
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { API_BASE, withCloudflareErrors, type CloudflareEnvelope } from './client';
import { firewallActions } from './firewall_actions';
import { listActions } from './list_actions';
import { zoneActions } from './zone_actions';

const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Every action rethrows a failed request with Cloudflare's own error codes and messages. */
const withVendorErrors = (actions: ConnectorSpec['actions']): ConnectorSpec['actions'] =>
  Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      {
        ...action,
        handler: async (ctx: ActionContext, input: unknown) => {
          try {
            return await action.handler(ctx, input);
          } catch (error) {
            throw withCloudflareErrors(name, error);
          }
        },
      },
    ])
  );

export const Cloudflare: ConnectorSpec = {
  metadata: {
    id: '.cloudflare',
    displayName: 'Cloudflare',
    description: i18n.translate('connectorSpecs.cloudflare.metadata.description', {
      defaultMessage:
        'Block or challenge attackers at the Cloudflare edge, manage WAF rules, IP lists and DNS, and read firewall events.',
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
        type: 'bearer',
        defaults: {},
        overrides: {
          meta: {
            token: {
              label: i18n.translate('connectorSpecs.cloudflare.auth.bearer.token.label', {
                defaultMessage: 'API token',
              }),
              helpText: i18n.translate('connectorSpecs.cloudflare.auth.bearer.token.helpText', {
                defaultMessage:
                  'A Cloudflare API token (user or account token). Grant only the permissions of the actions you use: Zone Read; Firewall Services; Account Firewall Access Rules; Zone WAF; Account Filter Lists; Analytics Read for the zone (Account Analytics Read with the zone under Zone Resources, or Zone Analytics Read); Cache Purge; DNS; Zone Settings. Read-only use needs only the Read permissions.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      accountId: z
        .string()
        .trim()
        .length(32)
        .regex(ID_PATTERN, 'Must be a Cloudflare account ID (32 characters).')
        .describe('Cloudflare account ID')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.cloudflare.config.accountId.label', {
            defaultMessage: 'Account ID',
          }),
          helpText: i18n.translate('connectorSpecs.cloudflare.config.accountId.helpText', {
            defaultMessage:
              'The 32-character account ID shown on the account home page in the Cloudflare dashboard. IP lists and account-level access rules use it, and List zones lists its zones.',
          }),
        }),
      zoneId: z
        .string()
        .trim()
        .max(32)
        .regex(/^([0-9a-f]{32})?$/, 'Must be a Cloudflare zone ID (32 lower-case hex characters).')
        .optional()
        .describe('Default Cloudflare zone ID')
        .meta({
          widget: 'text',
          label: i18n.translate('connectorSpecs.cloudflare.config.zoneId.label', {
            defaultMessage: 'Default zone ID',
          }),
          helpText: i18n.translate('connectorSpecs.cloudflare.config.zoneId.helpText', {
            defaultMessage:
              'Optional. The 32-character hexadecimal zone ID shown on the zone overview page. Zone actions use it when the call gives no zoneId; when it is empty, every zone action needs a zoneId.',
          }),
        }),
    })
  ),

  actions: withVendorErrors({
    ...firewallActions,
    ...listActions,
    ...zoneActions,
  }),

  skill: [
    '## Cloudflare',
    '',
    '- Zone actions take an optional zoneId; without it they use the connection default zone. Find a zone id from a domain with `listZones` (name).',
    '- To check whether a source is already blocked, call `listIpAccessRules` with target (and mode block); WAF custom rules are read with `listFirewallRules`.',
    '- List actions return one page per call: pass page (access rules, zones, DNS records) or result_info.cursors.after as cursor (IP list items) for the next page.',
    '- IP list item changes are asynchronous: read the operation id they return with `getIpListBulkOperation` until status is completed or failed.',
    '- `getFirewallEvents` needs datetimeStart and datetimeEnd; the widest and oldest range allowed depend on the plan.',
    '- Read the current level with `getZoneSecurityLevel` before changing it, so it can be restored.',
  ].join('\n'),

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description: i18n.translate('connectorSpecs.cloudflare.test.description', {
      defaultMessage: "Verifies that the API token can read the account's zones",
    }),
    handler: async (ctx) => {
      const accountId = typeof ctx.config?.accountId === 'string' ? ctx.config.accountId : '';
      const response = await ctx.client
        .get<CloudflareEnvelope>(`${API_BASE}/zones`, {
          params: { 'account.id': accountId, per_page: 5 },
        })
        .catch((error: unknown) => {
          throw withCloudflareErrors('Cloudflare test', error);
        });
      const body = response.data;
      if (body?.success !== true || !Array.isArray(body.result)) {
        const message = Array.isArray(body?.errors) ? body.errors[0]?.message : undefined;
        throw new Error(
          `Cloudflare test failed: ${message ?? 'unexpected response from the zones API'}`
        );
      }
      return {
        message: `Connected to Cloudflare: ${body.result.length} zone(s) visible on the first page`,
      };
    },
  },
};
