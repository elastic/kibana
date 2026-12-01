/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Cisco Duo connector
 *
 * Identity-response actions against the Duo Admin API and Auth API: resolve
 * users, contain compromised accounts, manage groups, create bypass codes,
 * investigate authentication, administrator and telephony logs, and trigger
 * step-up authentication challenges.
 *
 * Authentication: HMAC v2 (SHA-1) request signing per
 * https://duo.com/docs/adminapi#authentication.
 * Admin API actions use the primary integration key; Auth API actions
 * (authenticate, preauthUser) use a separate optional credential set.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec';
import {
  AddUserToGroupInputSchema,
  AuthenticateInputSchema,
  CreateBypassCodeInputSchema,
  DeleteUserInputSchema,
  DeleteUserPhoneInputSchema,
  GetAdministratorLogsInputSchema,
  GetAuthenticationLogsInputSchema,
  GetPhoneInputSchema,
  GetTelephonyLogsInputSchema,
  GetUserInputSchema,
  ListGroupsInputSchema,
  ListUserGroupsInputSchema,
  ListUserPhonesInputSchema,
  ListUserTokensInputSchema,
  ListUsersInputSchema,
  PreauthUserInputSchema,
  RemoveUserFromGroupInputSchema,
  UpdateUserInputSchema,
} from './types';
import type {
  AddUserToGroupInput,
  AuthenticateInput,
  CreateBypassCodeInput,
  DeleteUserInput,
  DeleteUserPhoneInput,
  GetAdministratorLogsInput,
  GetAuthenticationLogsInput,
  GetPhoneInput,
  GetTelephonyLogsInput,
  GetUserInput,
  ListGroupsInput,
  ListUserGroupsInput,
  ListUserPhonesInput,
  ListUserTokensInput,
  ListUsersInput,
  PreauthUserInput,
  RemoveUserFromGroupInput,
  UpdateUserInput,
} from './types';
import { duoRequest, throwApiError, buildParams } from './client';

// ---------------------------------------------------------------------------
// Cisco Duo connector spec
// ---------------------------------------------------------------------------

export const CiscoDuo: ConnectorSpec = {
  metadata: {
    id: '.cisco_duo',
    displayName: 'Cisco Duo',
    description: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.metadata.description', {
      defaultMessage:
        'Manage Cisco Duo users, groups, phones, bypass codes, and investigate authentication and administrator logs.',
    }),
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['agentBuilder', 'workflows'],
  },

  auth: {
    types: [
      {
        type: 'none',
        defaults: {},
        overrides: {
          label: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.auth.label', {
            defaultMessage: 'HMAC v2 (credentials in config)',
          }),
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z
      .object({
        apiUrl: UISchemas.url('https://api-XXXXXXXX.duosecurity.com')
          .describe('Duo API hostname')
          .meta({
            label: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.config.apiUrl.label', {
              defaultMessage: 'Duo API hostname',
            }),
            helpText: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.config.apiUrl.helpText', {
              defaultMessage:
                'Your tenant-specific Duo API hostname with https (e.g. https://api-XXXXXXXX.duosecurity.com). ' +
                'Obtain from the Duo Admin Panel when creating the API application. ' +
                'HTTPS is required; HTTP is accepted only on loopback addresses for testing.',
            }),
          }),
        integrationKey: z
          .string()
          .min(1)
          .max(100)
          .describe('Admin API integration key (ikey)')
          .meta({
            label: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.integrationKey.label',
              { defaultMessage: 'Admin API integration key' }
            ),
            helpText: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.integrationKey.helpText',
              {
                defaultMessage:
                  'Integration key (ikey) from the Admin API application in the Duo Admin Panel. ' +
                  'The application needs Grant resource - Read, Grant resource - Write, and Grant read log permissions.',
              }
            ),
          }),
        secretKey: UISchemas.secret()
          .min(1)
          .max(100)
          .describe('Admin API secret key (skey)')
          .meta({
            sensitive: true,
            widget: 'password',
            label: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.config.secretKey.label', {
              defaultMessage: 'Admin API secret key',
            }),
            helpText: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.secretKey.helpText',
              {
                defaultMessage:
                  'Secret key (skey) from the Admin API application. Shown only once when created.',
              }
            ),
          }),
        authIntegrationKey: z
          .string()
          .max(100)
          .optional()
          .describe('Auth API integration key (optional)')
          .meta({
            label: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.authIntegrationKey.label',
              { defaultMessage: 'Auth API integration key (optional)' }
            ),
            helpText: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.authIntegrationKey.helpText',
              {
                defaultMessage:
                  'Integration key (ikey) from a separate Auth API application in the Duo Admin Panel. ' +
                  'Required for the authenticate and preauthUser actions.',
              }
            ),
          }),
        authSecretKey: UISchemas.secret()
          .max(100)
          .optional()
          .describe('Auth API secret key (optional)')
          .meta({
            sensitive: true,
            widget: 'password',
            label: i18n.translate('core.kibanaConnectorSpecs.ciscoDuo.config.authSecretKey.label', {
              defaultMessage: 'Auth API secret key (optional)',
            }),
            helpText: i18n.translate(
              'core.kibanaConnectorSpecs.ciscoDuo.config.authSecretKey.helpText',
              {
                defaultMessage:
                  'Secret key (skey) from the Auth API application. Required for authenticate and preauthUser actions.',
              }
            ),
          }),
      })
      .strict()
  ),

  validateUrls: { fields: ['apiUrl'] },

  test: {
    enabled: true,
    handler: async (ctx) => {
      try {
        const body = await duoRequest(ctx, {
          method: 'GET',
          path: '/admin/v1/info/summary',
        });
        const response = body.response as Record<string, unknown> | undefined;
        if (!response || typeof response !== 'object') {
          throw new Error(
            'Duo API returned an unexpected response shape from /admin/v1/info/summary. ' +
              'Confirm the Admin API credentials and permissions are correct.'
          );
        }
        return { connected: true, telephony_credits_used: response.telephony_credits_used };
      } catch (err) {
        throwApiError(err, 'Cisco Duo connection test failed');
      }
    },
  },

  skill: [
    '## Cisco Duo Connector',
    '',
    'Use this connector to investigate and respond to identity threats in Cisco Duo.',
    '',
    '### User investigation',
    '1. Call `listUsers` with a username or email to resolve an alert identity to a Duo user_id.',
    '2. Call `getUser` with the user_id for full details: status, phones, tokens, groups, last login.',
    '3. Call `listUserPhones` to see which devices are enrolled. Call `getPhone` for device details.',
    '4. Call `listUserTokens` to audit hardware tokens (HOTP/TOTP/YubiKey).',
    '5. Call `listUserGroups` to see which groups (and policies) apply to the user.',
    '',
    '### Account containment',
    '1. Call `updateUser` with status=disabled to block all access immediately.',
    '2. Call `addUserToGroup` to place the user in a quarantine policy group.',
    '   (Removing a specific phone or leaving a group requires a workflow step, not an agent tool call.)',
    '',
    '### Account recovery',
    '1. Call `updateUser` with status=active to restore normal access.',
    '',
    '### Log investigation',
    '- Call `getAuthenticationLogs` with a time range to review authentication events.',
    '- Call `getAdministratorLogs` for admin activity audit (rate limit: 2 requests/minute).',
    '- Call `getTelephonyLogs` for SMS and phone call event investigation.',
    '',
    '### Step-up authentication (requires Auth API credentials)',
    '1. Call `preauthUser` to check available factors and devices.',
    '2. Call `authenticate` with the chosen factor and device to challenge the user.',
    '',
    '### Pagination',
    '- List endpoints (listUsers, listGroups, listUserPhones, listUserGroups, listUserTokens) use offset-based pagination: pass offset and limit.',
    '- Log endpoints (getAuthenticationLogs, getAdministratorLogs, getTelephonyLogs) use cursor-based pagination: pass the returned metadata.next_offset as next_offset.',
  ].join('\n'),

  actions: {
    // -----------------------------------------------------------------------
    // User actions
    // -----------------------------------------------------------------------

    listUsers: {
      isTool: true,
      scope: 'read',
      description:
        'List Duo users, optionally filtered by username or email. Returns user IDs, ' +
        'status, and enrollment state. Use to resolve an alert identity to a Duo user_id.',
      input: ListUsersInputSchema,
      handler: async (ctx, input: ListUsersInput) => {
        try {
          const params = buildParams([
            ['username', input.username],
            ['email', input.email],
            ['status', input.status],
            ['limit', input.limit],
            ['offset', input.offset],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: '/admin/v1/users',
            params,
          });
          return { response: body.response, metadata: body.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to list Duo users');
        }
      },
    },

    getUser: {
      isTool: true,
      scope: 'read',
      description:
        'Get full details for a Duo user by user_id: status, phones, tokens, groups, ' +
        'and last login. Use for identity triage.',
      input: GetUserInputSchema,
      handler: async (ctx, input: GetUserInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}`,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to get Duo user');
        }
      },
    },

    updateUser: {
      isTool: true,
      scope: 'write',
      description:
        'Update a Duo user: change status (disabled, active, bypass, locked out), ' +
        'username, email, realname, or notes. The core containment action.',
      input: UpdateUserInputSchema,
      handler: async (ctx, input: UpdateUserInput) => {
        try {
          const params = buildParams([
            ['status', input.status],
            ['username', input.username],
            ['email', input.email],
            ['realname', input.realname],
            ['notes', input.notes],
          ]);
          const body = await duoRequest(ctx, {
            method: 'POST',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}`,
            params,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to update Duo user');
        }
      },
    },

    deleteUser: {
      isTool: false,
      scope: 'destroy',
      description: 'Permanently delete a Duo user and all associated data. Irreversible.',
      input: DeleteUserInputSchema,
      handler: async (ctx, input: DeleteUserInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'DELETE',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}`,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to delete Duo user');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Authentication logs
    // -----------------------------------------------------------------------

    getAuthenticationLogs: {
      isTool: true,
      scope: 'read',
      description:
        'Retrieve authentication log events filtered by time range, with optional ' +
        'user, result, and factor filters. Rate limit: 120 requests per minute.',
      input: GetAuthenticationLogsInputSchema,
      handler: async (ctx, input: GetAuthenticationLogsInput) => {
        try {
          const params = buildParams([
            ['mintime', input.mintime],
            ['maxtime', input.maxtime],
            ['limit', input.limit],
            ['next_offset', input.next_offset],
            ['sort', input.sort],
            ['users', input.users],
            ['results', input.results],
            ['factors', input.factors],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: '/admin/v2/logs/authentication',
            params,
          });
          // v2 API nests the log array and metadata inside body.response
          const r = body.response as {
            authlogs: unknown[];
            metadata: { next_offset?: unknown; total_objects?: number };
          };
          return { authlogs: r.authlogs, metadata: r.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to retrieve authentication logs');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Bypass codes
    // -----------------------------------------------------------------------

    createBypassCode: {
      isTool: false,
      scope: 'write',
      description:
        'Generate temporary bypass codes for a Duo user. Codes allow authentication ' +
        'without a second factor during lockout or device loss recovery.',
      input: CreateBypassCodeInputSchema,
      handler: async (ctx, input: CreateBypassCodeInput) => {
        try {
          const params = buildParams([
            ['count', input.count],
            ['valid_secs', input.valid_secs],
            ['reuse_count', input.reuse_count],
            ['preserve_existing', input.preserve_existing],
          ]);
          const body = await duoRequest(ctx, {
            method: 'POST',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/bypass_codes`,
            params,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to create bypass codes');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Phone actions
    // -----------------------------------------------------------------------

    listUserPhones: {
      isTool: true,
      scope: 'read',
      description:
        'List phones associated with a Duo user. Use to identify attacker-registered ' +
        'or lost devices that may need removal.',
      input: ListUserPhonesInputSchema,
      handler: async (ctx, input: ListUserPhonesInput) => {
        try {
          const params = buildParams([
            ['limit', input.limit],
            ['offset', input.offset],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/phones`,
            params,
          });
          return { response: body.response, metadata: body.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to list user phones');
        }
      },
    },

    deleteUserPhone: {
      isTool: false,
      scope: 'destroy',
      description:
        'Remove a phone from a Duo user as a device containment step. ' +
        'Only removes the association; does not delete the phone from Duo.',
      input: DeleteUserPhoneInputSchema,
      handler: async (ctx, input: DeleteUserPhoneInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'DELETE',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/phones/${encodeURIComponent(
              input.phone_id
            )}`,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to remove phone from user');
        }
      },
    },

    getPhone: {
      isTool: true,
      scope: 'read',
      description:
        'Get full details for a phone device: type, number, platform, model, ' +
        'activation status, and OS version.',
      input: GetPhoneInputSchema,
      handler: async (ctx, input: GetPhoneInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: `/admin/v1/phones/${encodeURIComponent(input.phone_id)}`,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to get phone details');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Group actions
    // -----------------------------------------------------------------------

    addUserToGroup: {
      isTool: true,
      scope: 'write',
      description:
        'Add a Duo user to a group, applying the group authentication policy. ' +
        'Use for quarantine or high-assurance policy assignment.',
      input: AddUserToGroupInputSchema,
      handler: async (ctx, input: AddUserToGroupInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'POST',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/groups`,
            params: { group_id: input.group_id },
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to add user to group');
        }
      },
    },

    removeUserFromGroup: {
      isTool: false,
      scope: 'destroy',
      description:
        'Remove a Duo user from a group, revoking group-scoped authentication policies. ' +
        'Use after incident remediation.',
      input: RemoveUserFromGroupInputSchema,
      handler: async (ctx, input: RemoveUserFromGroupInput) => {
        try {
          const body = await duoRequest(ctx, {
            method: 'DELETE',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/groups/${encodeURIComponent(
              input.group_id
            )}`,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to remove user from group');
        }
      },
    },

    listGroups: {
      isTool: true,
      scope: 'read',
      description:
        'List Duo groups with IDs and names. Use to resolve a group name to a ' +
        'group_id before adding or removing a user.',
      input: ListGroupsInputSchema,
      handler: async (ctx, input: ListGroupsInput) => {
        try {
          const params = buildParams([
            ['limit', input.limit],
            ['offset', input.offset],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: '/admin/v1/groups',
            params,
          });
          return { response: body.response, metadata: body.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to list Duo groups');
        }
      },
    },

    listUserGroups: {
      isTool: true,
      scope: 'read',
      description:
        'List groups a Duo user belongs to. Use to verify group membership ' +
        'after adding or removing the user from a group.',
      input: ListUserGroupsInputSchema,
      handler: async (ctx, input: ListUserGroupsInput) => {
        try {
          const params = buildParams([
            ['limit', input.limit],
            ['offset', input.offset],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/groups`,
            params,
          });
          return { response: body.response, metadata: body.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to list user groups');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Administrator logs
    // -----------------------------------------------------------------------

    getAdministratorLogs: {
      isTool: true,
      scope: 'read',
      description:
        'Retrieve administrator activity log events. Use to investigate ' +
        'configuration changes during an incident. Rate limit: 2 requests per minute.',
      input: GetAdministratorLogsInputSchema,
      handler: async (ctx, input: GetAdministratorLogsInput) => {
        try {
          const params = buildParams([
            ['mintime', input.mintime],
            ['maxtime', input.maxtime],
            ['limit', input.limit],
            ['next_offset', input.next_offset],
            ['sort', input.sort],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: '/admin/v2/logs/activity',
            params,
          });
          // v2 API nests the log array and metadata inside body.response
          const ar = body.response as {
            items: unknown[];
            metadata: { next_offset?: unknown; total_objects?: number };
          };
          return { items: ar.items, metadata: ar.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to retrieve administrator logs');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Auth API actions
    // -----------------------------------------------------------------------

    authenticate: {
      isTool: true,
      scope: 'write',
      description:
        'Send a second-factor authentication challenge to a Duo user via the Auth API. ' +
        'Returns allow or deny. If Duo does not return a terminal result within the polling ' +
        'timeout, the action throws an error — handle this on the workflow error path, not in a ' +
        'result branch. Requires Auth API credentials to be configured.',
      input: AuthenticateInputSchema,
      handler: async (ctx, input: AuthenticateInput) => {
        try {
          if (!input.username && !input.user_id) {
            throw new Error('Either username or user_id is required for authentication.');
          }
          const params = buildParams([
            ['username', input.username],
            ['user_id', input.user_id],
            ['factor', input.factor],
            ['device', input.device],
            ['passcode', input.passcode],
            ['ipaddr', input.ipaddr],
            ['async', '1'],
          ]);
          const body = await duoRequest(ctx, {
            method: 'POST',
            path: '/auth/v2/auth',
            params,
            useAuthCredentials: true,
            timeout: Math.min(65_000, ctx.client.defaults.timeout ?? 65_000),
          });
          const authResponse = body.response as Record<string, unknown> | undefined;
          const txid = authResponse?.txid as string | undefined;

          if (txid) {
            // Poll for async result
            const pollTimeout = Math.min(60_000, (ctx.client.defaults.timeout ?? 65_000) - 5_000);
            const start = performance.now();
            let lastStatus: Record<string, unknown> | undefined;

            while (performance.now() - start < pollTimeout) {
              await new Promise((resolve) => setTimeout(resolve, 2_000));
              const remaining = pollTimeout - (performance.now() - start);
              if (remaining <= 0) break;

              const statusBody = await duoRequest(ctx, {
                method: 'GET',
                path: '/auth/v2/auth_status',
                params: { txid },
                useAuthCredentials: true,
                timeout: Math.min(10_000, remaining),
              });
              lastStatus = statusBody.response as Record<string, unknown> | undefined;
              const result = lastStatus?.result;
              if (result === 'allow' || result === 'deny') {
                return { response: lastStatus };
              }
            }
            // Timed out — throw so the caller can distinguish from an explicit deny.
            throw new Error(
              'Authentication timed out: Duo did not respond within the allowed time. The transaction has been abandoned.'
            );
          }

          // Synchronous response (passcode factor)
          return { response: authResponse };
        } catch (err) {
          throwApiError(err, 'Failed to authenticate user');
        }
      },
    },

    preauthUser: {
      isTool: true,
      scope: 'read',
      description:
        "Check a Duo user's enrollment state and available authentication factors and " +
        'devices. Call before authenticate to determine available options.',
      input: PreauthUserInputSchema,
      handler: async (ctx, input: PreauthUserInput) => {
        try {
          if (!input.username && !input.user_id) {
            throw new Error('Either username or user_id is required for pre-authentication.');
          }
          const params = buildParams([
            ['username', input.username],
            ['user_id', input.user_id],
            ['ipaddr', input.ipaddr],
            ['trusted_device_token', input.trusted_device_token],
          ]);
          const body = await duoRequest(ctx, {
            method: 'POST',
            path: '/auth/v2/preauth',
            params,
            useAuthCredentials: true,
          });
          return { response: body.response };
        } catch (err) {
          throwApiError(err, 'Failed to preauth user');
        }
      },
    },

    // -----------------------------------------------------------------------
    // Telephony logs
    // -----------------------------------------------------------------------

    getTelephonyLogs: {
      isTool: true,
      scope: 'read',
      description:
        'Retrieve telephony log events (SMS and phone calls). Use for telephony ' +
        'abuse or fraud investigations.',
      input: GetTelephonyLogsInputSchema,
      handler: async (ctx, input: GetTelephonyLogsInput) => {
        try {
          const params = buildParams([
            ['mintime', input.mintime],
            ['maxtime', input.maxtime],
            ['limit', input.limit],
            ['next_offset', input.next_offset],
            ['sort', input.sort],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: '/admin/v2/logs/telephony',
            params,
          });
          // v2 API nests the log array and metadata inside body.response
          const tr = body.response as {
            items: unknown[];
            metadata: { next_offset?: unknown; total_objects?: number };
          };
          return { items: tr.items, metadata: tr.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to retrieve telephony logs');
        }
      },
    },

    // -----------------------------------------------------------------------
    // User tokens
    // -----------------------------------------------------------------------

    listUserTokens: {
      isTool: true,
      scope: 'read',
      description:
        'List hardware tokens (HOTP/TOTP/YubiKey) assigned to a Duo user. ' +
        'Use for token-based MFA investigation during an incident.',
      input: ListUserTokensInputSchema,
      handler: async (ctx, input: ListUserTokensInput) => {
        try {
          const params = buildParams([
            ['limit', input.limit],
            ['offset', input.offset],
          ]);
          const body = await duoRequest(ctx, {
            method: 'GET',
            path: `/admin/v1/users/${encodeURIComponent(input.user_id)}/tokens`,
            params,
          });
          return { response: body.response, metadata: body.metadata };
        } catch (err) {
          throwApiError(err, 'Failed to list user tokens');
        }
      },
    },
  },
};
