/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { GRAPH_BASE, withGraphError } from './client';
import { mailboxActions } from './mailbox_actions';
import { messageActions } from './message_actions';

const GRAPH_SCOPE = 'https://graph.microsoft.com/.default';

/** The token request carries the application secret, so only HTTPS token URLs are accepted. */
const tokenUrlSchema = lazySchema(() =>
  z
    .url()
    .max(2048)
    .refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:', {
      message: i18n.translate('connectorSpecs.microsoftExchangeOnline.auth.tokenUrl.httpsOnly', {
        defaultMessage: 'The token URL must use HTTPS.',
      }),
    })
);

export const MicrosoftExchangeOnline: ConnectorSpec = {
  metadata: {
    id: '.microsoft_exchange_online',
    displayName: 'Microsoft Exchange Online',
    description: i18n.translate('connectorSpecs.microsoftExchangeOnline.metadata.description', {
      defaultMessage:
        'Search, read and triage mail across Exchange Online mailboxes, and review or disable suspicious inbox rules',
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
        type: 'oauth_client_credentials',
        isRecommended: true,
        defaults: { scope: GRAPH_SCOPE },
        overrides: {
          fields: { tokenUrl: tokenUrlSchema },
          meta: {
            scope: { hidden: true },
            tokenUrl: {
              label: i18n.translate(
                'connectorSpecs.microsoftExchangeOnline.auth.oauth.tokenUrl.label',
                { defaultMessage: 'Token URL' }
              ),
              placeholder: 'https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token',
              helpText: i18n.translate(
                'connectorSpecs.microsoftExchangeOnline.auth.oauth.tokenUrl.helpText',
                {
                  defaultMessage:
                    "Replace '{tenant-id}' with your Microsoft Entra tenant ID. For example: https://login.microsoftonline.com/your-tenant-id/oauth2/v2.0/token",
                }
              ),
            },
          },
        },
      },
      {
        type: 'oauth_client_credentials_private_key_jwt',
        defaults: { scope: GRAPH_SCOPE, algorithm: 'PS256', certificateBinding: 'x5t#S256' },
        overrides: {
          fields: { tokenUrl: tokenUrlSchema },
          meta: {
            scope: { hidden: true },
            algorithm: { hidden: true },
            certificateBinding: { hidden: true },
            keyId: { hidden: true },
            tokenUrl: {
              label: i18n.translate(
                'connectorSpecs.microsoftExchangeOnline.auth.privateKeyJwt.tokenUrl.label',
                { defaultMessage: 'Token URL' }
              ),
              placeholder: 'https://login.microsoftonline.com/{tenant-id}/oauth2/v2.0/token',
              helpText: i18n.translate(
                'connectorSpecs.microsoftExchangeOnline.auth.privateKeyJwt.tokenUrl.helpText',
                {
                  defaultMessage:
                    "Replace '{tenant-id}' with your Microsoft Entra tenant ID. For example: https://login.microsoftonline.com/your-tenant-id/oauth2/v2.0/token",
                }
              ),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() => z.object({})),

  actions: {
    ...messageActions,
    ...mailboxActions,
  },

  test: {
    description: i18n.translate('connectorSpecs.microsoftExchangeOnline.test.description', {
      defaultMessage:
        'Signs in and lists one user, which needs the User.Read.All application permission',
    }),
    handler: async (ctx) => {
      await ctx.client
        .get(`${GRAPH_BASE}/users`, { params: { $top: 1, $select: 'id' } })
        .catch(withGraphError);
      return {};
    },
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
  },

  skill: [
    '## Microsoft Exchange Online',
    '',
    'Investigate and contain email threats across the Exchange Online mailboxes of the tenant.',
    '',
    '### Patterns',
    '- Find the mailbox: pass a user principal name such as analyst@contoso.com, or call `listMailboxes` to find the id.',
    '- Triage a reported email: `searchMessages` with `from:sender@example.com` or `subject:text`, then `getMessage` for headers and body, `listAttachments` and `getAttachment` for attachments, `getMessageAsEml` for the raw message.',
    '- Contain: `moveMessage` to junkemail or to a quarantine folder created with `createFolder`. A move returns a NEW message id; use it for every later action.',
    '- Compromised mailbox: `listMailboxRules`, and look for rules that forward or redirect outside the organization, or delete or hide mail. `getMailboxRule` reads one rule.',
    '',
    '### Gotchas',
    '- Lists return one page. Keep `top` small (for example 25) and narrow the result with `filter`, `folderId` or a more specific query instead of raising `top`: a large page can be too big to read.',
    '- `listMessages`: every property in `orderby` must also appear in `filter`, in the same order and before any other property.',
    '- Well-known folder names (inbox, junkemail, deleteditems, archive) work without looking up ids.',
    '- A 403 means the app lacks the application permission or the mailbox is outside its Exchange RBAC for Applications scope. A 404 means the mailbox, message or rule does not exist, or the message moved.',
  ].join('\n'),
};
