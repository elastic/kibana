/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Idira Identity Security Platform (formerly CyberArk Identity) connector.
 *
 * Identity-side containment: find a user, lock, disable or sign out the account, restrict
 * sign-in with a role, and undo each. Acts on users and roles in the Identity directory;
 * vaulted privileged accounts are in the Idira PAM SaaS connector.
 *
 * Auth: a service user's OAuth confidential client (client credentials) against the tenant's
 * /oauth2/platformtoken endpoint. The same tenant host serves the API.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  identityPost,
  INSECURE_TOKEN_URL_MESSAGE,
  isIdentityTokenUrl,
  redrockPage,
  toRowsPage,
} from './client';
import {
  DEFAULT_PAGE_SIZE,
  ListRolesInputSchema,
  RoleIdInputSchema,
  SearchUsersInputSchema,
  UserIdInputSchema,
  UserRoleInputSchema,
} from './types';
import type {
  ListRolesInput,
  RoleIdInput,
  SearchUsersInput,
  UserIdInput,
  UserRoleInput,
} from './types';

/**
 * The token URL is checked when the connector is saved: Kibana requests the token, with the
 * client secret, before any action handler runs, so a check inside a handler would come too late.
 */
const TokenUrlSchema = lazySchema(() =>
  z.url().max(2048).refine(isIdentityTokenUrl, INSECURE_TOKEN_URL_MESSAGE)
);

const setUserState = async (ctx: ActionContext, userId: string, active: boolean) => {
  await identityPost(ctx, '/CDirectoryService/ChangeUserState', {
    data: { uuid: userId, state: active },
  });
  return { userId, enabled: active };
};

const setUserLock = async (ctx: ActionContext, userId: string, locked: boolean) => {
  await identityPost(ctx, '/UserMgmt/SetCloudLock', {
    params: { user: userId, lockUser: locked },
  });
  return { userId, locked };
};

const changeRoleMembers = async (
  ctx: ActionContext,
  path: '/SaasManage/AddUsersAndGroupsToRole' | '/SaasManage/RemoveUsersAndGroupsFromRole',
  input: UserRoleInput
) => {
  await identityPost(ctx, path, { data: { Name: input.roleId, Users: [input.userId] } });
  return { userId: input.userId, roleId: input.roleId };
};

/** A WHERE clause matching any of the columns with LIKE, or an empty string without a search. */
const likeClause = (search: string | undefined, columns: string[]) =>
  search ? ` WHERE ${columns.map((column) => `${column} LIKE '%${search}%'`).join(' OR ')}` : '';

export const IdiraIdentity: ConnectorSpec = {
  metadata: {
    id: '.idira_identity',
    displayName: 'Idira Identity Security Platform',
    description: i18n.translate('connectorSpecs.idiraIdentity.metadata.description', {
      defaultMessage:
        'Find users and contain compromised identities in the Idira Identity Security Platform',
    }),
    // New third party connectors default to an enterprise license by policy. The floor
    // the actions plugin enforces is gold; raise this only, never lower it below gold.
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      {
        type: 'oauth_client_credentials',
        // The API expects "Authorization: Bearer <token>" whatever case the token response uses.
        defaults: { tokenEndpointAuthMethod: 'client_secret_post', tokenType: 'Bearer' },
        overrides: {
          fields: { tokenUrl: TokenUrlSchema },
          meta: {
            scope: { hidden: true },
            tokenEndpointAuthMethod: { hidden: true },
            tokenType: { hidden: true },
            tokenUrl: {
              placeholder: 'https://your-tenant-id.id.cyberark.cloud/oauth2/platformtoken',
              helpText: i18n.translate('connectorSpecs.idiraIdentity.auth.tokenUrl.helpText', {
                defaultMessage:
                  "Your Identity tenant's platform token URL: replace your-tenant-id with your tenant ID. Every action also calls the API on this tenant host. The service user needs a role with the User Management and Role Management rights.",
              }),
            },
            clientId: {
              helpText: i18n.translate('connectorSpecs.idiraIdentity.auth.clientId.helpText', {
                defaultMessage:
                  'The user name of the service user, an Identity Administration user marked as an OAuth confidential client.',
              }),
            },
          },
        },
      },
    ],
  },

  actions: {
    getUser: {
      isTool: true,
      scope: 'read',
      description:
        'Get one Identity user by unique ID: Uuid, Name (user name), DisplayName, Mail, MobileNumber, State (None for an enabled user, Disabled for a disabled one), CreateDate, LastModifiedDate and LastPasswordChangeDate. Use searchUsers first to turn the user name or email an alert carries into the ID. Needs the User Management right.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => {
        const user = await identityPost<Record<string, unknown>>(
          ctx,
          '/CDirectoryService/GetUser',
          {
            data: { ID: input.userId },
          }
        );
        // Identity answers an unknown ID with success and a null Result.
        if (!user?.Uuid) {
          throw new Error(`Idira Identity user ${input.userId} not found`);
        }
        return user;
      },
    },

    searchUsers: {
      isTool: true,
      scope: 'read',
      description:
        'Find Identity users by text matched anywhere in the user name, display name or email address, to turn what an alert carries into the user ID the other actions take. Returns one page: value (users with ID, Username, DisplayName, Email, MobileNumber and LastLogin), count (all matching users), and nextPage when another page follows; call again with page set to nextPage.',
      input: SearchUsersInputSchema,
      handler: async (ctx, input: SearchUsersInput) =>
        redrockPage(
          ctx,
          `Select ID, Username, DisplayName, Email, MobileNumber, LastLogin from User${likeClause(
            input.search,
            ['Username', 'DisplayName', 'Email']
          )} ORDER BY Username`,
          input.page ?? 1,
          input.pageSize ?? DEFAULT_PAGE_SIZE
        ),
    },

    getUserLockState: {
      isTool: true,
      scope: 'read',
      description:
        'Whether an Identity user account is locked (the lock lockUser sets), to confirm that lockUser or unlockUser took effect. Returns userId and locked. A disabled account is not a locked one: read State with getUser. State does not show a lock.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => {
        const result = await identityPost<boolean | string>(ctx, '/UserMgmt/IsUserCloudLocked', {
          params: { user: input.userId },
        });
        return { userId: input.userId, locked: String(result).toLowerCase() === 'true' };
      },
    },

    closeUserSessions: {
      // Not offered to agents: it signs a person out of every application at once.
      isTool: false,
      scope: 'destroy',
      description:
        'Sign an Identity user out of every application and portal: all of the user’s sessions and cookies are deleted and the user must sign in again. The fastest way to cut off a session that may be stolen. It does not stop a new sign-in: add disableUser or lockUser for that. Identity answers success for an ID that does not exist, so closed: true does not prove the user exists: read the user with getUser first. Returns userId and closed: true.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => {
        await identityPost(ctx, '/UserMgmt/SignOutEverywhere', { params: { id: input.userId } });
        return { userId: input.userId, closed: true };
      },
    },

    disableUser: {
      // Not offered to agents: disabling a user cuts access at once.
      isTool: false,
      scope: 'destroy',
      description:
        'Disable an Identity user account so it cannot sign in, to contain a compromised or offboarded identity. Do not rely on it to end open sessions: run closeUserSessions too. Do not disable the service user the connector signs in with: the call succeeds and the connector loses access. Returns userId and enabled: false. Reverse with enableUser.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserState(ctx, input.userId, false),
    },

    enableUser: {
      // Not offered to agents: it lifts the containment of a disabled user.
      isTool: false,
      scope: 'destroy',
      description:
        'Enable a disabled Identity user account once an investigation clears the user. It does not unlock a locked account: use unlockUser. Returns userId and enabled: true.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserState(ctx, input.userId, true),
    },

    lockUser: {
      // Not offered to agents: locking a user cuts access at once.
      isTool: false,
      scope: 'destroy',
      description:
        'Lock an Identity user account so the user cannot sign in until it is unlocked. A lock is separate from a disabled account and is lifted by unlockUser. Returns userId and locked: true. Do not rely on it to end open sessions: run closeUserSessions too.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserLock(ctx, input.userId, true),
    },

    unlockUser: {
      // Not offered to agents: it lifts the containment of a locked user.
      isTool: false,
      scope: 'destroy',
      description:
        'Unlock a locked Identity user account, to undo lockUser. Returns userId and locked: false. Confirm with getUserLockState.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => setUserLock(ctx, input.userId, false),
    },

    expirePassword: {
      // Not offered to agents: the user is made to change the password at the next sign-in.
      isTool: false,
      scope: 'destroy',
      description:
        'Make an Identity Cloud Directory user change the password at the next sign-in, to force a reset after a suspected credential leak. Do not rely on it to end open sessions or to block the current password before then: run closeUserSessions too. Returns userId and expired: true.',
      input: UserIdInputSchema,
      handler: async (ctx, input: UserIdInput) => {
        await identityPost(ctx, '/CDirectoryService/ChangeUser', {
          data: { ID: input.userId, ForcePasswordChangeNext: true },
        });
        return { userId: input.userId, expired: true };
      },
    },

    addUserToRole: {
      // Not offered to agents: a role can block or grant sign-in and rights.
      isTool: false,
      scope: 'destroy',
      description:
        'Add an Identity user to a role. Adding the user to a restricted role, one that a sign-in policy blocks, stops future sign-ins without disabling the account. Identity answers success for a user ID that does not exist or that is already in the role: read the user with getUser first. Returns userId and roleId. Needs the Role Management right. Reverse with removeUserFromRole.',
      input: UserRoleInputSchema,
      handler: async (ctx, input: UserRoleInput) =>
        changeRoleMembers(ctx, '/SaasManage/AddUsersAndGroupsToRole', input),
    },

    removeUserFromRole: {
      // Not offered to agents: it removes the role's rights, or lifts a restriction.
      isTool: false,
      scope: 'destroy',
      description:
        'Remove an Identity user from a role: restores access after a restriction, or removes standing access. Identity answers success for a user ID that does not exist or that is not in the role. Returns userId and roleId. Needs the Role Management right.',
      input: UserRoleInputSchema,
      handler: async (ctx, input: UserRoleInput) =>
        changeRoleMembers(ctx, '/SaasManage/RemoveUsersAndGroupsFromRole', input),
    },

    listRoles: {
      isTool: true,
      scope: 'read',
      description:
        'List the roles of the Identity tenant, to pick the role to restrict a user with or to check what a user has access to. Returns one page: value (roles with ID, Name and Description), count, and nextPage when another page follows; call again with page set to nextPage.',
      input: ListRolesInputSchema,
      handler: async (ctx, input: ListRolesInput) =>
        redrockPage(
          ctx,
          `Select ID, Name, Description from Role${likeClause(input.search, [
            'Name',
          ])} ORDER BY Name`,
          input.page ?? 1,
          input.pageSize ?? DEFAULT_PAGE_SIZE
        ),
    },

    listRoleMembers: {
      isTool: true,
      scope: 'read',
      description:
        'List who holds an Identity role, to audit it before changing it. Returns value (members with Guid, Name and the other fields Identity returns) and count. The API returns every member in one answer.',
      input: RoleIdInputSchema,
      handler: async (ctx, input: RoleIdInput) => {
        const result = await identityPost<Parameters<typeof toRowsPage>[0]>(
          ctx,
          '/Roles/GetRoleMembers',
          { data: { Name: input.roleId } }
        );
        const { value, count } = toRowsPage(result, 1, Number.MAX_SAFE_INTEGER);
        return { value, count: count ?? value.length };
      },
    },
  },

  skill: [
    '## Idira Identity Security Platform',
    '',
    'Identity-directory response (formerly CyberArk Identity): find a user, read their state and lock state, and list roles and their members. Vaulted privileged accounts and privileged sessions are in the Idira PAM SaaS connector.',
    '',
    '### Finding IDs',
    '- An alert carries a user name or email, not an ID. Call `searchUsers` with it as `search`, then use `value[].ID` with the other actions.',
    '- If several users match, compare `Username`, `Email` and `DisplayName`, or ask; never act on a guessed ID.',
    '- `listRoles` returns role IDs; `listRoleMembers` lists who holds a role.',
    '',
    '### Reading state',
    '- `getUser` returns `State`: `None` for an enabled user, `Disabled` for a disabled one. It never shows a lock: call `getUserLockState`, which returns `locked`. A disabled account and a locked one are separate.',
    '- `searchUsers` and `listRoles` return one page: continue with `page` set to `nextPage` until `nextPage` is absent.',
    '',
    '### Gotchas',
    '- Disabling, locking, signing out, forcing a password change and changing roles are done by a person in Identity Administration, or by a workflow: say what should be done.',
  ].join('\n'),

  test: {
    // enabled must be explicitly set to true, otherwise the "Test connector"
    // button stays disabled in the UI even though a handler is defined.
    enabled: true,
    description:
      'Gets a token and reads the service user itself, to verify the token URL, the client credentials and API access.',
    handler: async (ctx) => {
      await identityPost(ctx, '/UserMgmt/GetUserInfo');
      return { message: 'Connected to Idira Identity.' };
    },
  },
};
