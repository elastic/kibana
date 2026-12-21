/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Juniper SRX Firewall connector.
 *
 * Talks to the REST service of a customer-hosted SRX device, which listens on port 3443 for HTTPS
 * by default. Every action sends one POST to the single `/rpc` path with a request document the
 * connector builds: a subtree filter has to travel in a body, and a prefix carries a slash, which
 * the device's simpler read address uses as its own separator.
 *
 * Changes to the configuration are staged in the device's candidate configuration and are enforced
 * only once `commitConfig` runs, and that commit publishes the whole candidate, including edits
 * staged by anybody else. Every call is sent exactly once and nothing is retried.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { addressActions } from './address_actions';
import { buildXml, hasElement, rpcRequest } from './client';
import { commitActions } from './commit_actions';
import { DEFAULT_ADDRESS_BOOK, RPC } from './constants';
import { policyActions } from './policy_actions';
import { readActions } from './read_actions';
import { sessionActions } from './session_actions';
import { JunosNameSchema } from './shared_types';

const textMeta = (label: string, helpText: string) => ({
  widget: 'text' as const,
  label,
  helpText,
});

export const JuniperSrx: ConnectorSpec = {
  metadata: {
    id: '.juniper_srx',
    displayName: 'Juniper SRX Firewall',
    description: i18n.translate('connectorSpecs.juniperSrx.metadata.description', {
      defaultMessage:
        'Block addresses and applications, suspend policies, clear live sessions and commit configuration on a Juniper SRX firewall.',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['agentBuilder', 'workflows'],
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
              helpText: i18n.translate('connectorSpecs.juniperSrx.auth.username.helpText', {
                defaultMessage:
                  'A Junos login account on the SRX whose login class may enter configuration mode and commit, change the security hierarchy, roll back, clear sessions and view operational data and the configuration. The account must not hold the right to view secrets. Switch the REST service on for HTTPS on the device before using it.',
              }),
            },
            caCert: {
              helpText: i18n.translate('connectorSpecs.juniperSrx.auth.caCert.helpText', {
                defaultMessage:
                  'PEM certificate of the authority that issued the certificate the SRX presents. SRX devices usually present a certificate no public authority issued, so upload that authority certificate here. Paste it with its line breaks intact.',
              }),
            },
            verificationMode: {
              helpText: i18n.translate('connectorSpecs.juniperSrx.auth.verificationMode.helpText', {
                defaultMessage:
                  'How strictly to check the certificate the SRX presents. Use full when the address below is the host name on that certificate, and certificate when you reach the device by IP address or by another name.',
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
          // The connector posts to the device's own RPC path, so only the origin is used. Catching
          // a path, a query, a fragment or a user name here means the mistake is reported while the
          // connector is saved, instead of every action failing afterwards. The docs mention
          // POST /rpc, so a saved address ending in /rpc is an easy mistake to make.
          .refine(
            (value) => {
              const parsed = URL.parse(value);
              return (
                parsed !== null &&
                parsed.pathname === '/' &&
                parsed.search === '' &&
                parsed.hash === '' &&
                parsed.username === '' &&
                parsed.password === ''
              );
            },
            {
              message:
                'Enter only the protocol, the host and the port, with no path, query string, fragment or user name. The connector adds the device request path itself.',
            }
          )
          .describe('Address of the SRX REST service')
          .meta({
            widget: 'text',
            placeholder: 'https://srx.example.com:3443',
            label: i18n.translate('connectorSpecs.juniperSrx.config.url.label', {
              defaultMessage: 'SRX device address',
            }),
            helpText: i18n.translate('connectorSpecs.juniperSrx.config.url.helpText', {
              defaultMessage:
                'Address of the device REST service with https and its port, for example https://srx.example.com:3443. The service listens on port 3443 for HTTPS by default. Enter only the protocol, the host and the port, without a path. The plain HTTP port carries the password in clear text and is not supported. If you use xpack.actions.allowedHosts, add this host.',
            }),
          }),
        addressBookName: JunosNameSchema.default(DEFAULT_ADDRESS_BOOK)
          .describe('Security address book that holds the containment address set')
          .meta(
            textMeta(
              i18n.translate('connectorSpecs.juniperSrx.config.addressBookName.label', {
                defaultMessage: 'Address book',
              }),
              i18n.translate('connectorSpecs.juniperSrx.config.addressBookName.helpText', {
                defaultMessage:
                  'The security address book that holds the containment address set. The shared address book is named global and serves every zone that has no book of its own; when your zones have their own book, enter that name.',
              })
            )
          ),
        addressSetName: JunosNameSchema.describe(
          'Address set the deny policy references on its source side'
        ).meta(
          textMeta(
            i18n.translate('connectorSpecs.juniperSrx.config.addressSetName.label', {
              defaultMessage: 'Containment address set, source side',
            }),
            i18n.translate('connectorSpecs.juniperSrx.config.addressSetName.helpText', {
              defaultMessage:
                'The address set that your deny security policy already references on its source side. The connector adds addresses to this set and removes them from it; it never creates it.',
            })
          )
        ),
        destinationAddressSetName: JunosNameSchema.optional()
          .describe('Address set the deny policy references on its destination side')
          .meta(
            textMeta(
              i18n.translate('connectorSpecs.juniperSrx.config.destinationAddressSetName.label', {
                defaultMessage: 'Containment address set, destination side',
              }),
              i18n.translate(
                'connectorSpecs.juniperSrx.config.destinationAddressSetName.helpText',
                {
                  defaultMessage:
                    'The address set that a deny security policy already references on its destination side. It is needed only for blocking or unblocking in the destination direction; without it those calls are refused before anything reaches the device.',
                }
              )
            )
          ),
        denyPolicyName: JunosNameSchema.optional()
          .describe('Existing deny security policy that application blocking edits')
          .meta(
            textMeta(
              i18n.translate('connectorSpecs.juniperSrx.config.denyPolicyName.label', {
                defaultMessage: 'Deny security policy',
              }),
              i18n.translate('connectorSpecs.juniperSrx.config.denyPolicyName.helpText', {
                defaultMessage:
                  'The existing deny security policy that application blocking edits. Each application action can name a different policy instead.',
              })
            )
          ),
        fromZone: JunosNameSchema.optional()
          .describe('Source zone of the deny security policy')
          .meta(
            textMeta(
              i18n.translate('connectorSpecs.juniperSrx.config.fromZone.label', {
                defaultMessage: 'Source zone of the deny policy',
              }),
              i18n.translate('connectorSpecs.juniperSrx.config.fromZone.helpText', {
                defaultMessage:
                  'The source zone of the deny security policy named above. Each application action can name a different zone instead.',
              })
            )
          ),
        toZone: JunosNameSchema.optional()
          .describe('Destination zone of the deny security policy')
          .meta(
            textMeta(
              i18n.translate('connectorSpecs.juniperSrx.config.toZone.label', {
                defaultMessage: 'Destination zone of the deny policy',
              }),
              i18n.translate('connectorSpecs.juniperSrx.config.toZone.helpText', {
                defaultMessage:
                  'The destination zone of the deny security policy named above. Each application action can name a different zone instead.',
              })
            )
          ),
        broadSessionClear: z
          .enum(['refuse', 'allow'])
          .default('refuse')
          .describe('Whether clearing sessions may cover a prefix broader than a /24')
          .meta({
            label: i18n.translate('connectorSpecs.juniperSrx.config.broadSessionClear.label', {
              defaultMessage: 'Clearing sessions for a broad prefix',
            }),
            helpText: i18n.translate(
              'connectorSpecs.juniperSrx.config.broadSessionClear.helpText',
              {
                defaultMessage:
                  'Refuse keeps the Clear sessions action to a prefix of /24 or narrower, a /120 or narrower for IPv6, so a typo cannot cut the sessions of a whole subnet. A prefix length of 0, which covers every address, is always refused and this setting cannot allow it.',
              }
            ),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['url'] },

  actions: {
    ...addressActions,
    ...policyActions,
    ...commitActions,
    ...readActions,
    ...sessionActions,
  },

  skill: [
    '## Juniper SRX Firewall',
    '',
    'Changes are staged, not applied. `blockIp`, `unblockIp`, `blockApplication`, `unblockApplication`,',
    '`disableSecurityPolicy` and `enableSecurityPolicy` only write into the device candidate',
    'configuration. Nothing you stage takes effect until the candidate is committed, and committing',
    'is not available to you: a workflow or an operator does it. Say so when you report what you did,',
    'so nobody believes the change is already live.',
    '',
    '### Containing an address',
    '- `blockIp` adds the address to the containment address set an existing deny policy already references; it becomes live when the candidate is committed. `unblockIp` reverses it.',
    '- The connector never creates the address set, the address book or the deny policy. A missing one is reported as an error by the lookup each action makes first, so fix it on the device rather than retrying.',
    '- `direction` destination or both also needs a destination-side address set in the connector settings, and the call is refused before any request when it is not set.',
    '',
    '### Containing an application',
    '- `listApplications` gives the names `blockApplication` accepts, including the junos- entries that ship with the device.',
    '- `blockApplication` is refused when the policy already matches every application, and `unblockApplication` is refused when the named application is the only one the policy matches.',
    '',
    '### Suspending a policy',
    '- `disableSecurityPolicy` marks a policy inactive and `enableSecurityPolicy` restores it unchanged. Both need the policy name and both zones; neither falls back to the connector settings.',
    '- `listSecurityPolicies` marks a suspended policy with an inactive flag. Read the candidate database to see staged edits and the committed database to see what the device enforces now.',
    '',
    '### What you cannot do',
    '- You cannot commit or discard the candidate, roll the device back, cut live connections, or run a device request by name. Those change the whole device or cannot be undone, so they are left to workflows and to operators.',
    '- The candidate is shared. It can already hold edits staged by other people, and whoever commits publishes all of them together, so stage only what you were asked for and report exactly what you staged.',
    '',
    '### Reading',
    '- `listActiveSessions` needs at least one of `sourceIp` and `destinationIp`.',
    '',
    '### Gotchas',
    '- The three list actions cut their answer at `limit` and set `truncated` when they did. Narrow the filter rather than raising the limit.',
    '- Nothing is retried. A refused call is reported with the status and the message the device gave.',
  ].join('\n'),

  test: {
    enabled: true,
    description: i18n.translate('connectorSpecs.juniperSrx.test.description', {
      defaultMessage:
        'Reads the software information of the device, which checks the address, the HTTPS port, the certificate settings and the device account.',
    }),
    handler: async (ctx) => {
      const answer = await rpcRequest(ctx, {
        action: 'connection test',
        json: true,
        body: buildXml({ name: RPC.softwareInformation }),
      });
      // The device answers a refused request with HTTP 200, and a captive login page answers 200
      // too, so the connection counts as working only when the expected element came back.
      if (!hasElement(answer.body, 'software-information')) {
        throw new Error(
          'Juniper SRX did not answer with software information. Check that the address is the device REST service and that the service is switched on for HTTPS.'
        );
      }
      return { answered: true };
    },
  },
};
