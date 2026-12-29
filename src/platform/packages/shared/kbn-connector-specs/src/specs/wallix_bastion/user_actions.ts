/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { bastionRequest, periodParams, searchQuery } from './client';
import {
  ListAuthenticationsInputSchema,
  ListUserSessionRightsInputSchema,
  ListUsersInputSchema,
  UserInputSchema,
} from './types';
import type {
  ListAuthenticationsInput,
  ListUserSessionRightsInput,
  ListUsersInput,
  UserInput,
} from './types';

// A user also has a password and public keys, which stay out of the results.
const USER_FIELDS =
  'user_name,display_name,email,profile,groups,user_auths,ip_source,is_disabled,is_locked,expiration_date';

const SESSION_RIGHT_FIELDS =
  'type,account,domain,device,device_host,application,service,service_protocol,authorization,authorization_approval';

const userPath = (username: string) => `/users/${encodeURIComponent(username)}`;

/** The Terraform provider of WALLIX says that a field left out of the request keeps its value. */
const setDisabled = async (ctx: ActionContext, { username }: UserInput, isDisabled: boolean) => {
  await bastionRequest(ctx, {
    method: 'PUT',
    path: userPath(username),
    data: { is_disabled: isDisabled },
  });
  return { username, isDisabled };
};

export const userActions: ConnectorSpec['actions'] = {
  listUsers: {
    isTool: true,
    scope: 'read',
    description:
      'Find local users of WALLIX Bastion. Returns the profile, the groups, and whether each user is disabled or locked. Users of an LDAP, Active Directory, or Entra ID domain, and users with more rights than the connector user, can be missing from the list.',
    input: ListUsersInputSchema,
    handler: async (ctx, { username, email, limit, offset }: ListUsersInput) => ({
      users: await bastionRequest(ctx, {
        method: 'GET',
        path: '/users',
        params: {
          q: searchQuery({ user_name: username, email }),
          fields: USER_FIELDS,
          sort: 'user_name',
          limit,
          offset,
        },
      }),
    }),
  },

  getUser: {
    isTool: true,
    scope: 'read',
    description:
      'Read one local user. Returns the profile, the groups, and whether the user is disabled or locked. A 404 error can also mean a user of a directory domain, or a user with more rights than the connector user.',
    input: UserInputSchema,
    handler: async (ctx, { username }: UserInput) =>
      bastionRequest(ctx, {
        method: 'GET',
        path: userPath(username),
        params: { fields: USER_FIELDS },
      }),
  },

  listUserSessionRights: {
    isTool: true,
    scope: 'read',
    description:
      'List the targets that a user can open a session on. Returns the account, device, service, and authorization of each one, and whether it needs an approval.',
    input: ListUserSessionRightsInputSchema,
    handler: async (ctx, { username }: ListUserSessionRightsInput) => ({
      sessionRights: await bastionRequest(ctx, {
        method: 'GET',
        path: `/sessionrights/${encodeURIComponent(username)}`,
        params: { fields: SESSION_RIGHT_FIELDS },
      }),
    }),
  },

  listAuthentications: {
    isTool: true,
    scope: 'read',
    description:
      'List the attempts to sign in to the RDP and SSH proxies of WALLIX Bastion, newest first. Returns the user, the source IP, and the result of each one. Sign-ins to the web interface and to the API can be missing, so an empty list does not prove that the user never signed in.',
    input: ListAuthenticationsInputSchema,
    handler: async (ctx, input: ListAuthenticationsInput) => ({
      authentications: await bastionRequest(ctx, {
        method: 'GET',
        path: '/authentications',
        params: {
          q: searchQuery({ username: input.username, source_ip: input.sourceIp }),
          ...periodParams('login', input),
          sort: '-login,id',
          limit: input.limit,
          offset: input.offset,
        },
      }),
    }),
  },

  disableUser: {
    // It locks a person out, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Disable a local user, who can then no longer sign in to WALLIX Bastion. Sessions that are already open can continue, so end them with killSession. Can fail for a user of a directory domain or a user with more rights than the connector user. Returns the requested state, so check is_disabled with getUser.',
    input: UserInputSchema,
    handler: async (ctx, input: UserInput) => setDisabled(ctx, input, true),
  },

  enableUser: {
    // It gives an access back, so it is kept for workflows.
    isTool: false,
    scope: 'destroy',
    description:
      'Enable a local user, who can then sign in to WALLIX Bastion again. Returns the requested state, so check is_disabled with getUser.',
    input: UserInputSchema,
    handler: async (ctx, input: UserInput) => setDisabled(ctx, input, false),
  },
};
