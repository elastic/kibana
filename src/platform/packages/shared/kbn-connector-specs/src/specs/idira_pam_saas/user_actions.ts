/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { idiraRequest } from './client';
import {
  ListUsersInputSchema,
  UserIdInputSchema,
  type ListUsersInput,
  type UserIdInput,
} from './types';

const userPath = (userId: number, suffix = '') => `/Users/${userId}${suffix}`;

export const userActions: ConnectorSpec['actions'] = {
  disableUser: {
    // Not offered to agents: disabling a vault user cuts production access at once.
    isTool: false,
    scope: 'destroy',
    description:
      'Disable a vault user by numeric user ID so it can no longer log on to the vault. Acts on vault users only, never on the Identity directory account; users managed in Identity Administration answer 403 or 404. Returns userId; confirm with getVaultUser. Reverse with enableUser.',
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      await idiraRequest(ctx, { method: 'POST', path: userPath(input.userId, '/disable') });
      return { userId: input.userId };
    },
  },

  enableUser: {
    // Not offered to agents: it lifts the containment of a disabled user.
    isTool: false,
    scope: 'destroy',
    description:
      'Enable a disabled vault user, by numeric user ID, once the investigation clears it. It does not clear a lockout after failed logons. Vault users only; users managed in Identity Administration answer 403 or 404. Returns userId; confirm with getVaultUser.',
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) => {
      await idiraRequest(ctx, { method: 'POST', path: userPath(input.userId, '/enable') });
      return { userId: input.userId };
    },
  },

  listUsers: {
    isTool: true,
    scope: 'read',
    description:
      'Find vault users, to turn the user name an alert carries into the numeric user ID that getVaultUser takes: pass search keywords (user name, first and last name), and sort. Set extendedDetails to true to also get the enabled and suspended state of each user and group memberships. Returns Users (every matching user, each with id, username, source, userType, componentUser and location) and Total. The API has no paging or other filters: it returns all matching users in one answer, so narrow with search. Vault users only, not Identity directory accounts. Needs the Audit users vault authorization.',
    input: ListUsersInputSchema,
    handler: async (ctx, input: ListUsersInput) =>
      idiraRequest(ctx, {
        method: 'GET',
        path: '/Users',
        params: {
          search: input.search || undefined,
          // The API splits the list on the comma and rejects a space after it.
          sort: input.sort?.replace(/\s*,\s*/g, ',') || undefined,
          ExtendedDetails: input.extendedDetails,
        },
      }),
  },

  getVaultUser: {
    isTool: true,
    scope: 'read',
    description:
      'Get one vault user by numeric user ID: id, username, source, userType, componentUser, location, vaultAuthorization, authenticationMethod, whether the user is enabled, and suspended (true after too many failed logons). Use it to confirm that a vault user was disabled or enabled. Vault users only, not Identity directory accounts. Needs the Audit users vault authorization.',
    input: UserIdInputSchema,
    handler: async (ctx, input: UserIdInput) =>
      idiraRequest(ctx, { method: 'GET', path: userPath(input.userId) }),
  },
};
