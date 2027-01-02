/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Stormshield Network Security (SNS) connector
 *
 * Temporary IP bans on one customer-hosted SNS firewall, through the SNS Public API (/papi/v1)
 * that exists from SNS 5.0 on. Every action sends exactly one request and nothing is retried.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { isNotBannedError, parseBanList, snsRequest } from './client';
import {
  BanIpInputSchema,
  GetIpBanStatusInputSchema,
  ListBannedIpsInputSchema,
  UnbanIpInputSchema,
} from './types';
import type { BanIpInput, GetIpBanStatusInput, UnbanIpInput } from './types';

export const StormshieldSns: ConnectorSpec = {
  metadata: {
    id: '.stormshield_sns',
    displayName: 'Stormshield Network Security (SNS)',
    description: i18n.translate('connectorSpecs.stormshieldSns.metadata.description', {
      defaultMessage:
        'Ban and unban IP addresses on a Stormshield SNS firewall, and read its ban list.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'bearer_with_tls',
        defaults: {},
        overrides: {
          label: i18n.translate('connectorSpecs.stormshieldSns.auth.label', {
            defaultMessage: 'API key',
          }),
          meta: {
            token: {
              label: i18n.translate('connectorSpecs.stormshieldSns.auth.token.label', {
                defaultMessage: 'API key',
              }),
              helpText: i18n.translate('connectorSpecs.stormshieldSns.auth.token.helpText', {
                defaultMessage:
                  'Paste the complete API key as identifier:secret, without a Bearer prefix. The key needs the Blacklist management privilege: read/write to ban and unban, read-only for the two read actions. Only the admin account can enable the REST API, and it cannot create keys: another administrator with the API keys permission creates the key. API keys expire.',
              }),
            },
            caCert: {
              label: i18n.translate('connectorSpecs.stormshieldSns.auth.caCert.label', {
                defaultMessage: 'Firewall CA certificate (PEM)',
              }),
              helpText: i18n.translate('connectorSpecs.stormshieldSns.auth.caCert.helpText', {
                defaultMessage:
                  'Upload the PEM-encoded certificate authority that signed the firewall certificate. By default, this is SNS-WebServer-default-authority, which is specific to each firewall. Leave empty if Kibana already trusts the authority.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate(
                'connectorSpecs.stormshieldSns.auth.verificationMode.helpText',
                {
                  defaultMessage:
                    'How to verify the firewall certificate. "full" verifies the authority and the host name. "certificate" verifies the authority but not the host name: use it when the URL contains an IP address or a name that is not in the certificate. "none" disables verification and is not recommended.',
                }
              ),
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
          .url({
            protocol: /^https$/,
            error: i18n.translate('connectorSpecs.stormshieldSns.config.apiUrl.httpsErrorMessage', {
              defaultMessage: 'Use an https:// URL.',
            }),
          })
          .max(2048)
          .describe('SNS firewall address')
          .meta({
            widget: 'text',
            placeholder: 'https://firewall.example.com',
            validate: { allowedHosts: true },
            label: i18n.translate('connectorSpecs.stormshieldSns.config.apiUrl.label', {
              defaultMessage: 'Firewall URL',
            }),
            helpText: i18n.translate('connectorSpecs.stormshieldSns.config.apiUrl.helpText', {
              defaultMessage:
                'The https address of one SNS firewall, with the port when it is not 443, for example https://firewall.example.com:8443. The firewall must run SNS 5.0 or later. The connector adds the API path. The host must be in the Kibana allowed hosts list. Create one connector per firewall.',
            }),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['apiUrl'] },

  actions: {
    listBannedIps: {
      isTool: true,
      scope: 'read',
      description:
        'List every entry of the firewall ban list. Returns dynamic, the temporary bans with their address, durationSeconds and end date, and static, the permanent bans with their address only. durationSeconds is the total length of the ban, not the time left: use end. The address of an entry is a single address or a start-end range. To check one address, use getIpBanStatus instead: it also finds the ranges that contain the address.',
      input: ListBannedIpsInputSchema,
      handler: async (ctx) => parseBanList(await snsRequest(ctx, { method: 'GET' })),
    },

    getIpBanStatus: {
      isTool: true,
      scope: 'read',
      description:
        'Check whether one IP address is banned on the firewall. banned is true when at least one entry covers the address: an entry for the address itself or a range that contains it, temporary or permanent. Returns the matching entries in dynamic (temporary, with address, durationSeconds and end date) and static (permanent, with address only). durationSeconds is the total length of the ban, not the time left: use end. The firewall does not report the destination of an entry, so banned can also be true for a ban limited to one destination.',
      input: GetIpBanStatusInputSchema,
      handler: async (ctx, { address }: GetIpBanStatusInput) => {
        try {
          const bans = parseBanList(await snsRequest(ctx, { method: 'GET', address }));
          return { address, banned: bans.dynamic.length + bans.static.length > 0, ...bans };
        } catch (error) {
          if (isNotBannedError(error)) {
            return { address, banned: false, dynamic: [], static: [] };
          }
          throw error;
        }
      },
    },

    banIp: {
      isTool: false,
      scope: 'destroy',
      description:
        'Ban one IP address on the firewall for a given time, to contain it during an incident. If the address already has a temporary ban, the new duration replaces the time remaining, so it can shorten that ban: read it with getIpBanStatus first. The firewall refuses the ban when its ban list is full, or when the address is permanently banned, in its ban exclusion list or used by one of its interfaces. Returns the banned address and the duration in seconds.',
      input: BanIpInputSchema,
      handler: async (ctx, { address, durationSeconds }: BanIpInput) => {
        await snsRequest(ctx, { method: 'PUT', address, data: { duration_s: durationSeconds } });
        return { address, durationSeconds, banned: true };
      },
    },

    unbanIp: {
      isTool: false,
      scope: 'destroy',
      description:
        'Remove one temporary entry, a single address or a range, from the firewall ban list. The firewall refuses to remove a permanent entry, and an entry limited to one destination cannot be removed through this API. deleteAccepted means that the firewall accepted the request, not that the address is free: the firewall gives the same answer when the entry was not in the list, and an address inside a banned range can stay banned. To know the result, call getIpBanStatus for an address or listBannedIps for a range.',
      input: UnbanIpInputSchema,
      handler: async (ctx, { address }: UnbanIpInput) => {
        await snsRequest(ctx, { method: 'DELETE', address });
        return { address, deleteAccepted: true };
      },
    },
  },

  skill: [
    '## Stormshield Network Security (SNS)',
    '',
    'Read what is banned on a Stormshield SNS firewall. Changes run from a workflow only.',
    '',
    '### When the user asks for a ban',
    '- You cannot ban an address: `banIp` runs from a workflow only. Call `getIpBanStatus` first, and give the user the address and the entries that already cover it.',
    '- If there is a `dynamic` entry for the address itself, give its `end`. A new ban replaces the time remaining, so a shorter one ends the protection sooner.',
    '- If there is a `static` entry for the address itself, the firewall refuses another ban. The entry is permanent, but it can be limited to one destination: tell the user to check it on the firewall.',
    '- After the workflow has run, call `getIpBanStatus` again: the `dynamic` entry for the address shows the `end` of the new ban.',
    '- A ban is temporary and does not replace a filter rule. If the block must last, tell the user that the firewall needs a filter rule, made in Stormshield Management Center (SMC) when SMC manages the firewall.',
    '- The ban list is short: the example in the Stormshield documentation shows a limit of 64 entries. It is for the addresses that matter for an incident, not for a list of indicators.',
    '',
    '### When the user asks to lift a ban',
    '- You cannot lift a ban: `unbanIp` runs from a workflow only. Several entries can cover one address, so call `getIpBanStatus` and give the user the `address` of every `dynamic` entry it returns, not only the address you looked up. If an entry is a range, give the whole range.',
    '- After the ban is lifted, read again: `getIpBanStatus` for an address, `listBannedIps` for a range.',
    '- A `static` entry is removed on the firewall, not with this connector.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.stormshieldSns.test.description', {
      defaultMessage:
        'Reads the ban list to check the URL, the certificate, the API key and the read privilege. It does not check the write privilege needed to ban or unban.',
    }),
    handler: async (ctx) => {
      await snsRequest(ctx, { method: 'GET' });
      return {};
    },
  },
};
