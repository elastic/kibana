/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * OneLogin connector
 *
 * Identity investigation and response against the OneLogin API: find a user, read their apps,
 * roles and activity events, and contain a compromised account (lock, sign out, set a new
 * password, delete).
 *
 * https://developers.onelogin.com/api-docs/2/getting-started/dev-overview
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ConnectorSpec } from '../../connector_spec';
import { UISchemas } from '../../connector_spec';
import {
  assertV1Success,
  getHeader,
  OneLoginApiError,
  oneLoginRequest,
  userPath,
  userPathV1,
} from './client';
import {
  DeleteUserInputSchema,
  GetEventsInputSchema,
  GetUserAppsInputSchema,
  GetUserInputSchema,
  GetUserRolesInputSchema,
  ListUsersInputSchema,
  LockUserInputSchema,
  LogUserOutInputSchema,
  SetPasswordCleartextInputSchema,
} from './types';
import type {
  DeleteUserInput,
  GetEventsInput,
  GetUserAppsInput,
  GetUserInput,
  GetUserRolesInput,
  ListUsersInput,
  LockUserInput,
  LogUserOutInput,
  SetPasswordCleartextInput,
} from './types';

// OneLogin API credential scopes; keep in sync with the auth help text and the docs page.
const SCOPE_MANAGE_ALL = 'Manage All';
const SCOPE_MANAGE_USERS = 'Manage users or Manage All';
const SCOPE_READ = 'Read users, Manage users, Read All or Manage All';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseCount = (value: string | undefined): number | null => {
  const count = value === undefined ? NaN : Number(value);
  return Number.isInteger(count) ? count : null;
};

// OneLogin sends the After-Cursor header URL-encoded (for example ...%3D) and the HTTP client
// encodes the cursor query parameter again, so the cursor is returned decoded. A value that is
// not valid percent-encoding is returned as it is.
const decodeCursor = (value: string | undefined): string | null => {
  if (value === undefined) {
    return null;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const OneLogin: ConnectorSpec = {
  metadata: {
    id: '.onelogin',
    displayName: 'OneLogin',
    description: i18n.translate('connectorSpecs.onelogin.metadata.description', {
      defaultMessage:
        'Investigate OneLogin users, apps, roles and events, and lock, sign out or set a new password for a compromised user',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    docsUrl: 'https://www.elastic.co/docs/reference/kibana/connectors-kibana/onelogin-action-type',
    // A new connector type must reach Production-NonCanary before it can declare
    // user-facing features. Ship ['agentBuilder'] first, then add the others
    // in a follow-up PR.
    supportedFeatureIds: ['agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        defaults: {
          tokenEndpointAuthMethod: 'client_secret_post',
        },
        overrides: {
          meta: {
            scope: { hidden: true },
            tokenUrl: {
              placeholder: 'https://your-subdomain.onelogin.com/auth/oauth2/v2/token',
              helpText: i18n.translate('connectorSpecs.onelogin.auth.tokenUrl.helpText', {
                defaultMessage:
                  'Replace your-subdomain with your OneLogin subdomain, the same value as the Subdomain field.',
              }),
            },
            clientId: {
              helpText: i18n.translate('connectorSpecs.onelogin.auth.clientId.helpText', {
                defaultMessage:
                  'Client ID of a OneLogin API credential (Developers, API Credentials). Use the Manage All scope: lockUser and setPasswordCleartext need it. Manage users covers the other actions, and Read users or Read All covers the read actions only.',
              }),
            },
          },
        },
      },
    ],
  },

  schema: lazySchema(() =>
    z.object({
      subdomain: z
        .string()
        .min(1)
        .max(63)
        // Case-insensitive form of SUBDOMAIN_PATTERN; the handler lowercases the value.
        .regex(
          /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/,
          i18n.translate('connectorSpecs.onelogin.config.subdomain.invalid', {
            defaultMessage: 'Use only letters, digits and hyphens, for example acme.',
          })
        )
        .describe('OneLogin subdomain, for example acme for https://acme.onelogin.com')
        .meta({
          label: i18n.translate('connectorSpecs.onelogin.config.subdomain.label', {
            defaultMessage: 'Subdomain',
          }),
          placeholder: 'acme',
          helpText: i18n.translate('connectorSpecs.onelogin.config.subdomain.helpText', {
            defaultMessage:
              'The first part of your OneLogin address, for example acme for https://acme.onelogin.com.',
          }),
        }),
      apiUrl: UISchemas.url('https://acme.onelogin.com')
        .optional()
        .describe('Optional API base URL override. Leave empty to use the subdomain address.')
        .meta({
          label: i18n.translate('connectorSpecs.onelogin.config.apiUrl.label', {
            defaultMessage: 'API URL (optional)',
          }),
          helpText: i18n.translate('connectorSpecs.onelogin.config.apiUrl.helpText', {
            defaultMessage:
              'Leave empty to use the address built from the subdomain. Set it only when your OneLogin API is served from another host. Use https and enter the host without a path (http is accepted only for localhost).',
          }),
          validate: { allowedHosts: true },
        }),
    })
  ),

  actions: {
    getUser: {
      isTool: true,
      scope: 'read',
      description:
        'Get one OneLogin user by numeric user id: profile (email, username, name) and account state, including status (0 Unactivated, 1 Active, 2 Suspended, 3 Locked, 4 Password expired, 5 Awaiting password reset, 7 Password pending, 8 Security questions required), locked_until, last_login, password_changed_at and role_ids. Call listUsers first when you only have an email or username.',
      input: GetUserInputSchema,
      handler: async (ctx, input: GetUserInput) => {
        const response = await oneLoginRequest(
          ctx,
          { method: 'GET', path: userPath(input.userId) },
          { userId: input.userId, requiredScope: SCOPE_READ }
        );
        return response.data;
      },
    },

    listUsers: {
      isTool: true,
      scope: 'read',
      description:
        'Find OneLogin users by email, username or a list of user ids, optionally keeping only one account status. Returns users (with their numeric id), nextCursor (null on the last page) and totalCount. Use it to turn an email from an alert into the user id the other actions take.',
      input: ListUsersInputSchema,
      handler: async (ctx, input: ListUsersInput) => {
        const response = await oneLoginRequest(
          ctx,
          {
            method: 'GET',
            path: '/api/2/users',
            params: {
              email: input.email,
              username: input.username,
              user_ids: input.userIds,
              limit: input.limit,
              cursor: input.cursor,
            },
          },
          { requiredScope: SCOPE_READ }
        );
        const page: unknown[] = Array.isArray(response.data) ? response.data : [];
        const users =
          input.status === undefined
            ? page
            : page.filter((user) => isRecord(user) && user.status === input.status);
        return {
          users,
          nextCursor: decodeCursor(getHeader(response.headers, 'after-cursor')),
          totalCount: parseCount(getHeader(response.headers, 'total-count')),
        };
      },
    },

    getUserApps: {
      isTool: true,
      scope: 'read',
      description:
        "List the apps assigned to a OneLogin user by numeric user id: app id, name, the user's login id in the app and provisioning status. Returns the whole list.",
      input: GetUserAppsInputSchema,
      handler: async (ctx, input: GetUserAppsInput) => {
        const response = await oneLoginRequest(
          ctx,
          {
            method: 'GET',
            path: userPath(input.userId, '/apps'),
            params: { ignore_visibility: input.ignoreVisibility },
          },
          { userId: input.userId, requiredScope: SCOPE_READ }
        );
        return response.data;
      },
    },

    getUserRoles: {
      isTool: true,
      scope: 'read',
      description:
        'Get the ids of the roles assigned to a OneLogin user, by numeric user id. Returns id and role_ids (empty when the user has no roles).',
      input: GetUserRolesInputSchema,
      handler: async (ctx, input: GetUserRolesInput) => {
        const response = await oneLoginRequest(
          ctx,
          { method: 'GET', path: userPath(input.userId) },
          { userId: input.userId, requiredScope: SCOPE_READ }
        );
        const user = isRecord(response.data) ? response.data : {};
        return {
          id: user.id ?? input.userId,
          role_ids: Array.isArray(user.role_ids) ? user.role_ids : [],
        };
      },
    },

    getEvents: {
      isTool: true,
      scope: 'read',
      description:
        'List OneLogin activity events (sign-ins, failed logins, password and account changes), newest first, filtered by the user acted upon, event type ids and a time window. Returns data and pagination; while pagination.has_more is true, pass pagination.next_cursor as afterCursor with the same filters to read the next page.',
      input: GetEventsInputSchema,
      handler: async (ctx, input: GetEventsInput) => {
        const response = await oneLoginRequest(
          ctx,
          {
            method: 'GET',
            path: '/api/2/events',
            params: {
              user_id: input.userId,
              event_type_id: input.eventTypeId,
              since: input.since,
              until: input.until,
              limit: input.limit,
              after_cursor: input.afterCursor,
            },
          },
          { requiredScope: SCOPE_READ }
        );
        return response.data;
      },
    },

    lockUser: {
      isTool: true,
      scope: 'destroy',
      description:
        "Lock a OneLogin user's account by numeric user id so the user cannot sign in, for lockedUntil minutes. The lock can take a few minutes to show as status 3 in getUser. Needs the Manage All scope.",
      input: LockUserInputSchema,
      handler: async (ctx, input: LockUserInput) => {
        const errorContext = { userId: input.userId, requiredScope: SCOPE_MANAGE_ALL };
        const response = await oneLoginRequest(
          ctx,
          {
            method: 'PUT',
            path: userPathV1(input.userId, '/lock_user'),
            data: { locked_until: input.lockedUntil },
            mutating: true,
          },
          errorContext
        );
        const message = assertV1Success(response.data, errorContext);
        return { userId: input.userId, lockedUntil: input.lockedUntil, success: true, message };
      },
    },

    logUserOut: {
      isTool: true,
      scope: 'write',
      description:
        "End a OneLogin user's OneLogin session by numeric user id, so the user must sign in again before starting new single sign-on logins. Sessions already open in other apps are not ended. Succeeds when the user has no session.",
      input: LogUserOutInputSchema,
      handler: async (ctx, input: LogUserOutInput) => {
        const errorContext = { userId: input.userId, requiredScope: SCOPE_MANAGE_USERS };
        const response = await oneLoginRequest(
          ctx,
          { method: 'PUT', path: userPathV1(input.userId, '/logout'), mutating: true },
          errorContext
        );
        const message = assertV1Success(response.data, errorContext);
        return { userId: input.userId, success: true, message };
      },
    },

    setPasswordCleartext: {
      isTool: true,
      scope: 'destroy',
      description:
        "Set a new password for a OneLogin user by numeric user id, replacing a compromised one. OneLogin rejects a password that breaks the user's password policy. It does not force a change at next sign-in. Returns id, status and password_changed_at. Needs the Manage All scope.",
      input: SetPasswordCleartextInputSchema,
      handler: async (ctx, input: SetPasswordCleartextInput) => {
        const response = await oneLoginRequest(
          ctx,
          {
            method: 'PUT',
            path: userPath(input.userId),
            data: {
              password: input.password,
              password_confirmation: input.passwordConfirmation,
            },
            mutating: true,
          },
          {
            userId: input.userId,
            requiredScope: SCOPE_MANAGE_ALL,
            redact: [input.password, input.passwordConfirmation],
          }
        );
        const user = isRecord(response.data) ? response.data : {};
        return {
          id: user.id ?? input.userId,
          status: user.status ?? null,
          password_changed_at: user.password_changed_at ?? null,
        };
      },
    },

    deleteUser: {
      isTool: false,
      scope: 'destroy',
      description:
        'Permanently delete a OneLogin user by numeric user id. This cannot be undone. Returns deleted true, or deleted false and notFound true when the user does not exist.',
      input: DeleteUserInputSchema,
      handler: async (ctx, input: DeleteUserInput) => {
        try {
          await oneLoginRequest(
            ctx,
            { method: 'DELETE', path: userPath(input.userId), mutating: true },
            { userId: input.userId, requiredScope: SCOPE_MANAGE_USERS }
          );
        } catch (error) {
          if (error instanceof OneLoginApiError && error.status === 404) {
            return { userId: input.userId, deleted: false, notFound: true };
          }
          throw error;
        }
        return { userId: input.userId, deleted: true, notFound: false };
      },
    },
  },

  skill: [
    '## OneLogin',
    '',
    'Every action except listUsers and getEvents takes a numeric OneLogin user id (userId).',
    '',
    '### Patterns',
    '- Investigate a user from an alert: listUsers with the email, then getUser, getUserApps, getUserRoles and getEvents with the id from users[].id.',
    '- Contain a compromised account: lockUser, then logUserOut, then setPasswordCleartext if the password is known to be exposed. Confirm with getUser: status 3 means locked, and password_changed_at changes after a new password.',
    '- Recent sign-in activity: getEvents with userId and since; page with pagination.next_cursor as afterCursor while pagination.has_more is true.',
    '',
    '### Gotchas',
    '- listUsers matches email and username exactly; use * in email as a wildcard. Page with nextCursor until it is null.',
    '- Locks and password changes can take a few minutes to show in getUser.',
    '- This connector cannot unlock a user. A lock ends after lockedUntil minutes; with lockedUntil 0 and no lock period in the user policy, an administrator unlocks the user in the OneLogin admin portal.',
    '- A 401 that mentions Insufficient Permission means the API credential needs a broader scope (Manage All for lockUser and setPasswordCleartext).',
  ].join('\n'),

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description: i18n.translate('connectorSpecs.onelogin.test.description', {
      defaultMessage:
        'Requests an access token and reads one user to confirm the API credential works.',
    }),
    handler: async (ctx) => {
      await oneLoginRequest(
        ctx,
        { method: 'GET', path: '/api/2/users', params: { limit: 1 } },
        { requiredScope: SCOPE_READ }
      );
      return {};
    },
  },
};
