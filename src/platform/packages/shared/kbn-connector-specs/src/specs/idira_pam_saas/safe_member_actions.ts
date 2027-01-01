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
  AddSafeMemberInputSchema,
  ListSafeMembersInputSchema,
  RemoveSafeMemberInputSchema,
  type AddSafeMemberInput,
  type ListSafeMembersInput,
  type RemoveSafeMemberInput,
} from './types';

const membersPath = (safeName: string) => `/Safes/${encodeURIComponent(safeName)}/Members`;

/**
 * One member of a safe. The vendor needs a trailing slash when the URL contains a dot (for
 * example jsmith@corp.example.com); without it the API answers 404.
 */
const memberPath = (safeName: string, memberName: string) =>
  `${membersPath(safeName)}/${encodeURIComponent(memberName)}${memberName.includes('.') ? '/' : ''}`;

export const safeMemberActions: ConnectorSpec['actions'] = {
  listSafeMembers: {
    isTool: true,
    scope: 'read',
    description:
      'List the members of a safe: who can reach the accounts in it. Returns one page: value (members with memberName, memberType, memberId, permissions, membershipExpirationDate and isPredefinedUser), count, and nextLink when another page follows; call again with offset set to the offset in nextLink. Use it to see who can reach the accounts of a safe and to record the permissions of a member before access changes. Needs View Safe members on the safe.',
    input: ListSafeMembersInputSchema,
    handler: async (ctx, input: ListSafeMembersInput) =>
      idiraRequest(ctx, {
        method: 'GET',
        path: membersPath(input.safeName),
        params: {
          search: input.search || undefined,
          filter: input.filter || undefined,
          sort: input.sort || undefined,
          offset: input.offset,
          limit: input.limit,
        },
      }),
  },

  addSafeMember: {
    // Not offered to agents: it grants access to the privileged credentials in a safe.
    isTool: false,
    scope: 'write',
    description:
      'Grant an existing vault or directory user, group or role access to a safe with the given permissions. Set membershipExpirationDate (epoch seconds) for just-in-time access: the vault removes the membership by itself at that time. Returns the new member record. Fails with HTTP 409 when the member is already in the safe: the membership is not changed, so compare its permissions with listSafeMembers. Needs Manage Safe members on the safe.',
    input: AddSafeMemberInputSchema,
    handler: async (ctx, { safeName, ...member }: AddSafeMemberInput) =>
      idiraRequest(ctx, { method: 'POST', path: membersPath(safeName), data: member }),
  },

  removeSafeMember: {
    // Not offered to agents: removing a member cuts production access at once.
    isTool: false,
    scope: 'destroy',
    description:
      'Remove a member, and all of its permissions, from a safe: the fastest way to cut access to the accounts in it without touching the credentials. Returns safeName and memberName. Fails with HTTP 404 when the member is not in the safe or the safe does not exist. Record the permissions with listSafeMembers first: addSafeMember restores them. Needs Manage Safe members on the safe.',
    input: RemoveSafeMemberInputSchema,
    handler: async (ctx, input: RemoveSafeMemberInput) => {
      await idiraRequest(ctx, {
        method: 'DELETE',
        path: memberPath(input.safeName, input.memberName),
      });
      return { safeName: input.safeName, memberName: input.memberName };
    },
  },
};
