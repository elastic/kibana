/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ConnectorSpec } from '../../connector_spec';
import { mimecastRequest } from './client';
import type {
  AddGroupMemberInput,
  FindGroupsInput,
  ListGroupMembersInput,
  RemoveGroupMemberInput,
} from './types';
import {
  AddGroupMemberInputSchema,
  FindGroupsInputSchema,
  ListGroupMembersInputSchema,
  RemoveGroupMemberInputSchema,
} from './types';

interface GroupList {
  groups?: Array<{ id?: string }>;
  meta?: { nextPage?: string };
}

interface MemberList {
  groupMembers?: unknown[];
  meta?: { nextPage?: string };
}

interface MemberChange {
  results?: Array<{ member?: string; success?: boolean }>;
}

const groupPath = (groupId: string, route: 'members' | 'remove-members') =>
  `/directory/cloud-gateway/v1/groups/${encodeURIComponent(groupId)}/${route}`;

/** Mimecast takes a member as an email address or as a domain: a value with @ is an address. */
const memberOf = (value: string) =>
  value.includes('@') ? { emailAddress: value } : { domain: value };

/**
 * A member change that left the group as it was answers 200 with success false on the member
 * (live: adding a member that is already in the group, removing a member that is not in it).
 * It is reported as changed false, not thrown. An answer with no member result confirms nothing,
 * so it is changed false as well.
 */
const memberChangeResult = (body: MemberChange) => ({
  ...body,
  changed:
    Boolean(body.results?.length) && !body.results?.some((result) => result.success === false),
});

export const groupActions: ConnectorSpec['actions'] = {
  findGroups: {
    isTool: true,
    scope: 'read',
    description:
      'Find Mimecast groups. source cloud (groups created in Mimecast, the only ones whose members can be changed) or ldap (synchronised); query is a case-insensitive contains filter on the group description. Returns groups[] with id, description and source (id is the groupId input of listGroupMembers). One page per call (pageSize default 100, at most 100): pass nextPage back as pageToken.',
    input: FindGroupsInputSchema,
    handler: async (ctx, input: FindGroupsInput) => {
      const body = await mimecastRequest<GroupList>(ctx, 'findGroups', {
        method: 'get',
        url: '/directory/cloud-gateway/v1/groups',
        params: {
          source: input.source,
          query: input.query,
          pageSize: input.pageSize,
          pageToken: input.pageToken,
        },
      });
      // Mimecast can repeat a group within its pages, so each group id is returned once.
      const seen = new Set<string | undefined>();
      const groups = (body.groups ?? []).filter((group) => {
        if (seen.has(group.id)) return false;
        seen.add(group.id);
        return true;
      });
      return { nextPage: body.meta?.nextPage ?? null, groups };
    },
  },

  listGroupMembers: {
    isTool: true,
    scope: 'read',
    description:
      'List the members of a Mimecast group (groupId is the id from findGroups): emailAddress, name, internal, domain, type (how the entry was created, as a free-form text such as CREATED_MANUALLY) and note. Optional domain filter. One page per call (pageSize default 100, at most 100): pass nextPage back as pageToken.',
    input: ListGroupMembersInputSchema,
    handler: async (ctx, input: ListGroupMembersInput) => {
      const body = await mimecastRequest<MemberList>(ctx, 'listGroupMembers', {
        method: 'get',
        url: groupPath(input.groupId, 'members'),
        params: { domain: input.domain, pageSize: input.pageSize, pageToken: input.pageToken },
      });
      return { nextPage: body.meta?.nextPage ?? null, groupMembers: body.groupMembers ?? [] };
    },
  },

  addGroupMember: {
    isTool: false,
    scope: 'write',
    description:
      'Add one email address or domain to a Mimecast group created in Mimecast (findGroups source cloud). A value with @ is added as an email address, any other value as a domain; optional note (at most 100 characters). Returns results[] with member and success, and changed: false when Mimecast added nothing (for example the member is already in the group), so a repeated add succeeds. Synchronised (ldap) groups cannot be changed.',
    input: AddGroupMemberInputSchema,
    handler: async (ctx, input: AddGroupMemberInput) =>
      memberChangeResult(
        await mimecastRequest<MemberChange>(ctx, 'addGroupMember', {
          method: 'post',
          url: groupPath(input.groupId, 'members'),
          data: { groupMembers: [{ ...memberOf(input.value), note: input.note }] },
        })
      ),
  },

  removeGroupMember: {
    isTool: false,
    scope: 'destroy',
    description:
      'Remove one email address or domain from a Mimecast group created in Mimecast (findGroups source cloud). A value with @ is removed as an email address, any other value as a domain. Exactly one member per call. Returns results[] with member and success, and changed: false when Mimecast removed nothing (for example the member is not in the group), so a repeated remove succeeds.',
    input: RemoveGroupMemberInputSchema,
    handler: async (ctx, input: RemoveGroupMemberInput) =>
      memberChangeResult(
        await mimecastRequest<MemberChange>(ctx, 'removeGroupMember', {
          method: 'post',
          url: groupPath(input.groupId, 'remove-members'),
          data: { groupMembers: [memberOf(input.value)] },
        })
      ),
  },
};
