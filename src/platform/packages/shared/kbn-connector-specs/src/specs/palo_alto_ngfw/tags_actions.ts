/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import {
  asArray,
  asObject,
  opRequest,
  scopeParams,
  userIdRequest,
  windowResult,
  writeResult,
  xmlEscape,
} from './client';
import { DEFAULT_LIST_LIMIT } from './constants';
import {
  ListRegisteredIpsInputSchema,
  ListRegisteredUsersInputSchema,
  RegisterIpTagInputSchema,
  RegisterUserTagInputSchema,
  UnregisterIpTagInputSchema,
  UnregisterUserTagInputSchema,
} from './tags_types';
import type {
  ListRegisteredIpsInput,
  ListRegisteredUsersInput,
  RegisterIpTagInput,
  RegisterUserTagInput,
  UnregisterIpTagInput,
  UnregisterUserTagInput,
} from './tags_types';

/** `<tag><member timeout="S">T</member>...</tag>`; the timeout attribute only when given. */
const tagXml = (tags: readonly string[], timeoutSeconds?: number): string => {
  const timeout = timeoutSeconds === undefined ? '' : ` timeout="${timeoutSeconds}"`;
  return `<tag>${tags.map((tag) => `<member${timeout}>${xmlEscape(tag)}</member>`).join('')}</tag>`;
};

/** An unregister reports notFound when the device says the registration does not exist. */
const unregister = async (ctx: ActionContext, action: string, payload: string) => {
  const response = await userIdRequest(ctx, action, payload, { allowNotFound: true });
  return {
    ...writeResult(response),
    outcome: response.notFound ? ('notFound' as const) : ('unregistered' as const),
  };
};

/** The device refuses a tag that is there and does not expire: `tag X [for user U] [already] exists, ignore`. */
const ALREADY_REGISTERED = /\bexists, ignore$/;

/**
 * Registers the tags. When every entry of an error answer says that the tag exists, nothing failed:
 * the device keeps those tags and adds the other tags of the request.
 */
const register = async (
  ctx: ActionContext,
  action: string,
  payload: string,
  tags: readonly string[]
) => {
  const response = await userIdRequest(ctx, action, payload, {
    acceptEntryMessage: ALREADY_REGISTERED,
  });
  return {
    ...writeResult(response),
    outcome:
      response.entryMessages.length < new Set(tags).size
        ? ('registered' as const)
        : ('alreadyRegistered' as const),
  };
};

/** The registrations an op `show object registered-*` command returns. */
const registrations = async (ctx: ActionContext, action: string, cmd: string) => {
  const response = await opRequest(ctx, action, cmd, scopeParams(ctx));
  return asArray(asObject(response.result).entry);
};

export const tagActions: ConnectorSpec['actions'] = {
  registerIpTag: {
    isTool: false,
    scope: 'write',
    description:
      'Register one IP address to one or more tags that back a dynamic address group. Takes effect at once, no commit needed. Optional timeoutSeconds (0 = never). Returns outcome registered, or alreadyRegistered when the address already has every tag. Reverse with unregisterIpTag.',
    input: RegisterIpTagInputSchema,
    handler: async (ctx, input: RegisterIpTagInput) =>
      register(
        ctx,
        'registerIpTag',
        `<register><entry ip="${xmlEscape(input.ip)}">${tagXml(
          input.tags,
          input.timeoutSeconds
        )}</entry></register>`,
        input.tags
      ),
  },

  unregisterIpTag: {
    isTool: false,
    scope: 'destroy',
    description:
      'Unregister one IP address from one or more tags (dynamic address group membership). Takes effect at once, no commit needed. Returns outcome unregistered; the device also answers success for a tag the address does not have, so it does not prove the tag was registered.',
    input: UnregisterIpTagInputSchema,
    handler: async (ctx, input: UnregisterIpTagInput) =>
      unregister(
        ctx,
        'unregisterIpTag',
        `<unregister><entry ip="${xmlEscape(input.ip)}">${tagXml(input.tags)}</entry></unregister>`
      ),
  },

  registerUserTag: {
    isTool: false,
    scope: 'write',
    description:
      'Register a user to one or more tags that back a dynamic user group. Takes effect at once, no commit needed. The user needs an existing User-ID mapping. Optional timeoutSeconds (0 = never). Returns outcome registered, or alreadyRegistered when the user already has every tag. Reverse with unregisterUserTag.',
    input: RegisterUserTagInputSchema,
    handler: async (ctx, input: RegisterUserTagInput) =>
      register(
        ctx,
        'registerUserTag',
        `<register-user><entry user="${xmlEscape(input.user)}">${tagXml(
          input.tags,
          input.timeoutSeconds
        )}</entry></register-user>`,
        input.tags
      ),
  },

  unregisterUserTag: {
    isTool: false,
    scope: 'destroy',
    description:
      'Unregister a user from one or more tags (dynamic user group membership). Takes effect at once, no commit needed. Returns outcome unregistered or notFound.',
    input: UnregisterUserTagInputSchema,
    handler: async (ctx, input: UnregisterUserTagInput) =>
      unregister(
        ctx,
        'unregisterUserTag',
        `<unregister-user><entry user="${xmlEscape(input.user)}">${tagXml(
          input.tags
        )}</entry></unregister-user>`
      ),
  },

  listRegisteredIps: {
    isTool: true,
    scope: 'read',
    description:
      'List IP-to-tag registrations (the members of dynamic address groups). Filter by tag and/or ip. Returns truncated and entry[] with ip and tag.member[]: at most limit entries (default 25) from offset; truncated is true when more follow. Use it to check registerIpTag or unregisterIpTag.',
    input: ListRegisteredIpsInputSchema,
    handler: async (
      ctx,
      { ip, tag, offset = 0, limit = DEFAULT_LIST_LIMIT }: ListRegisteredIpsInput
    ) => {
      const filter =
        (tag ? `<tag><entry name="${xmlEscape(tag)}"/></tag>` : '') +
        (ip ? `<ip>${xmlEscape(ip)}</ip>` : '');
      // start-point counts from 1; one entry more than the limit is asked for, to tell whether more
      // follow.
      const entries = await registrations(
        ctx,
        'listRegisteredIps',
        `<show><object><registered-ip>${filter || '<all/>'}<limit>${
          limit + 1
        }</limit><start-point>${offset + 1}</start-point></registered-ip></object></show>`
      );
      return windowResult(entries, limit);
    },
  },

  listRegisteredUsers: {
    isTool: true,
    scope: 'read',
    description:
      'List user-to-tag registrations (the members of dynamic user groups), optionally only one user. PAN-OS returns only about the first 500 users; filter by user to check one. Returns truncated and entry[] with user and tag.member[]: at most limit entries (default 25) from offset; truncated is true when more follow. Use it to check registerUserTag or unregisterUserTag.',
    input: ListRegisteredUsersInputSchema,
    handler: async (
      ctx,
      { user, offset = 0, limit = DEFAULT_LIST_LIMIT }: ListRegisteredUsersInput
    ) => {
      // PAN-OS 11.2 answers a start-point above 1 with no users, so the window is cut here. The device
      // returns at most about 500 users, which stays well below the response limit.
      const filter = user ? `<user>${xmlEscape(user)}</user>` : '<all/>';
      const entries = await registrations(
        ctx,
        'listRegisteredUsers',
        `<show><object><registered-user>${filter}</registered-user></object></show>`
      );
      return windowResult(entries.slice(offset), limit);
    },
  },
};
