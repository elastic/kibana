/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Idira PAM SaaS (formerly CyberArk Privilege Cloud) connector.
 *
 * Privileged-access response actions on the Privilege Cloud REST API (/PasswordVault/API):
 * find and enrich vault accounts, have the CPM rotate, reconcile or verify a credential,
 * manage safe membership, and read, disable or enable vault users.
 *
 * Auth: a service user's OAuth confidential client (client credentials) against the identity
 * tenant's /oauth2/platformtoken endpoint; API calls go to the tenant's Privilege Cloud host.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec_ui';
import { accountActions } from './account_actions';
import {
  idiraRequest,
  INSECURE_API_URL_MESSAGE,
  INSECURE_TOKEN_URL_MESSAGE,
  isSecureApiUrl,
  isSecureTokenUrl,
} from './client';
import { credentialActions } from './credential_actions';
import { safeMemberActions } from './safe_member_actions';
import { sessionActions } from './session_actions';
import { userActions } from './user_actions';

/**
 * The token URL is checked when the connector is saved: Kibana requests the token, with the
 * client secret, before any action handler runs, so a check inside a handler would come too late.
 */
const TokenUrlSchema = lazySchema(() =>
  z.url().max(2048).refine(isSecureTokenUrl, INSECURE_TOKEN_URL_MESSAGE)
);

export const IdiraPamSaas: ConnectorSpec = {
  metadata: {
    id: '.idira_pam_saas',
    displayName: 'Idira PAM SaaS',
    description: i18n.translate('connectorSpecs.idiraPamSaas.metadata.description', {
      defaultMessage:
        'Find privileged accounts and rotate, reconcile, or verify their credentials in Idira PAM SaaS',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    // Agent Builder and Workflows. No events: Privilege Cloud does not push to this connector.
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        // The API expects "Authorization: Bearer <token>". A fixed token type keeps that scheme
        // whatever case the token response's token_type uses.
        defaults: { tokenEndpointAuthMethod: 'client_secret_post', tokenType: 'Bearer' },
        overrides: {
          fields: { tokenUrl: TokenUrlSchema },
          meta: {
            scope: { hidden: true },
            tokenEndpointAuthMethod: { hidden: true },
            tokenType: { hidden: true },
            tokenUrl: {
              placeholder: 'https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken',
              helpText: i18n.translate('connectorSpecs.idiraPamSaas.auth.tokenUrl.helpText', {
                defaultMessage:
                  "Your identity tenant's platform token URL: replace your-tenant-id with your identity tenant ID. The service user needs a role with Privilege Cloud API access, and safe membership with these permissions on each safe it acts on: List accounts, View audit log, Initiate CPM account management operations, Specify next account content, Add accounts, Update account properties, Rename accounts, View Safe members, and Manage Safe members. Disabling and enabling vault users needs the Add/Update Users vault authorization, and reading a vault user needs the Audit users vault authorization. Ending, suspending and resuming live sessions needs AllowPSMNotifications set to Yes and the service user in the Terminating or Suspending Live Sessions Users and Groups. Leave out what you do not use.",
              }),
            },
            clientId: {
              helpText: i18n.translate('connectorSpecs.idiraPamSaas.auth.clientId.helpText', {
                defaultMessage:
                  'The user name of the service user, an Identity Administration user marked as an OAuth confidential client.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      apiUrl: UISchemas.url('https://your-subdomain.privilegecloud.cyberark.cloud')
        .max(2048)
        .refine(isSecureApiUrl, INSECURE_API_URL_MESSAGE)
        .describe('Privilege Cloud URL of the tenant')
        .meta({
          label: i18n.translate('connectorSpecs.idiraPamSaas.config.apiUrl.label', {
            defaultMessage: 'Privilege Cloud URL',
          }),
          helpText: i18n.translate('connectorSpecs.idiraPamSaas.config.apiUrl.helpText', {
            defaultMessage:
              'Your tenant address, for example https://your-subdomain.privilegecloud.cyberark.cloud. Tenants that have not moved to Shared Services use https://your-subdomain.privilegecloud.cyberark.com. The token URL is entered with the credentials.',
          }),
        }),
    })
  ),

  validateUrls: { fields: ['apiUrl'] },

  actions: {
    ...accountActions,
    ...credentialActions,
    ...sessionActions,
    ...safeMemberActions,
    ...userActions,
  },

  skill: [
    '## Idira PAM SaaS',
    '',
    'Privileged-access response on the Privilege Cloud vault (formerly CyberArk Privilege Cloud): find accounts, review their audit activity and who can reach their safe, and have the Central Policy Manager (CPM) verify credentials.',
    '',
    '### Finding IDs',
    '- An alert carries a user name or host address, not an account ID. Call `listAccounts` with them as `search` keywords (they match the user name, address and platform name; narrow with `safeName`), then use `value[].id` (for example "12_3") with the other account actions.',
    '- If several accounts match, compare `address`, `userName` and `safeName`, or ask; never act on a guessed ID.',
    '- `safeName` from an account record is the input for `listSafeMembers`.',
    '- A vault user name from an alert becomes a numeric user ID with `listUsers` (`search` with the user name; the answer has every match, so compare `username`); `getVaultUser` takes that ID.',
    '',
    '### Privileged sessions',
    '- `listLiveSessions` lists live privileged sessions; set `sort` to "-RiskScore" for the riskiest first, and narrow with `fromTime`/`toTime` (Unix seconds), `safeName` or `search`. `SessionGuid` identifies a session.',
    '- `listRecordings` lists ended sessions with the same filters, for evidence.',
    '- Turn a session into an account with `listAccounts`, searching for the session account user name and address, then investigate with `getAccountDetails` and `getAccountActivity`.',
    '',
    '### Containing a compromised credential',
    '1. `getAccountDetails` and record `secretManagement.lastModifiedTime` and `secretManagement.status`.',
    '2. `getAccountActivity` to see who retrieved or used the credential, and `listSafeMembers` to record who can reach the safe (with `permissions`).',
    '3. Say what should be done, with the account ID: rotate the credential, or reconcile it when it was changed outside Privilege Cloud. Accounts in an account group share one credential, so the whole group has to change.',
    '4. Rotating and reconciling credentials, setting a chosen password, ending, suspending or resuming sessions, removing safe members, granting access, disabling or re-enabling vault users and changing account properties are done by a person in the PAM SaaS portal or by a workflow.',
    '5. Afterwards, poll `getAccountDetails` until `secretManagement.lastModifiedTime` (rotation) or `secretManagement.lastReconciledTime` (reconcile) is later than before; `secretManagement.status` then says `succeeded` or `failed` (`inProcess` while the CPM works).',
    '',
    '### Gotchas',
    '- `verifyAccountCredentials` itself changes no credential, but a failed verification marks the account as failed, and the CPM can then replace the credential if the platform reconciles out-of-sync passwords automatically. It returns before the CPM finishes: poll `secretManagement.lastVerifiedTime` with `getAccountDetails`.',
    '- Permissions are per safe: a 403 on one safe and not another means the service user lacks the needed permission on that safe.',
    '- `listAccounts` and `listSafeMembers` return one page: while the answer has a `nextLink`, call again with `offset` set to the offset in it. `listLiveSessions` and `listRecordings` return one page and `Total`: raise `offset` by the page size until you have read `Total` items.',
  ].join('\n'),

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description:
      'Gets a token from the identity tenant and lists at most one account, to verify the token URL, the client credentials, the Privilege Cloud URL, and API access.',
    handler: async (ctx) => {
      await idiraRequest(ctx, { method: 'GET', path: '/Accounts', params: { limit: 1 } });
      return { message: 'Connected to Idira PAM SaaS.' };
    },
  },
};
