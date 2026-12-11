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
  listWindow,
  opRequest,
  scopeParams,
  userIdRequest,
  writeResult,
  xmlEscape,
} from './client';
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
  const response = await userIdRequest(ctx, action, payload, true);
  return {
    ...writeResult(response),
    outcome: response.notFound ? ('notFound' as const) : ('unregistered' as const),
  };
};

/**
 * One spelling per address, so a filter matches however the address is written: the device lists
 * IPv6 addresses expanded (2001:db8:0:0:0:0:0:101), a caller often writes them compressed.
 */
export const canonicalIp = (ip: unknown): string => {
  const text = typeof ip === 'string' ? ip.trim() : '';
  if (!text.includes(':')) return text;
  try {
    return new URL(`http://[${text}]`).hostname;
  } catch {
    return text.toLowerCase();
  }
};

/** The registrations an op `show object registered-*` command returns, as entries. */
const registrations = async (ctx: ActionContext, action: string, cmd: string) => {
  const response = await opRequest(ctx, action, cmd, scopeParams(ctx));
  return asArray(asObject(response.result).entry).map(asObject);
};

export const tagActions: ConnectorSpec['actions'] = {
  registerIpTag: {
    isTool: false,
    scope: 'write',
    description:
      'Register one IP address to one or more tags that back a dynamic address group. Takes effect at once, no commit needed. Optional timeoutSeconds (0 = never). Reverse with unregisterIpTag.',
    input: RegisterIpTagInputSchema,
    handler: async (ctx, input: RegisterIpTagInput) => {
      const response = await userIdRequest(
        ctx,
        'registerIpTag',
        `<register><entry ip="${xmlEscape(input.ip)}">${tagXml(
          input.tags,
          input.timeoutSeconds
        )}</entry></register>`
      );
      return writeResult(response);
    },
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
      'Register a user to one or more tags that back a dynamic user group. Takes effect at once, no commit needed. The user needs an existing User-ID mapping. Optional timeoutSeconds (0 = never). Reverse with unregisterUserTag.',
    input: RegisterUserTagInputSchema,
    handler: async (ctx, input: RegisterUserTagInput) => {
      const response = await userIdRequest(
        ctx,
        'registerUserTag',
        `<register-user><entry user="${xmlEscape(input.user)}">${tagXml(
          input.tags,
          input.timeoutSeconds
        )}</entry></register-user>`
      );
      return writeResult(response);
    },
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
      'List IP-to-tag registrations (the members of dynamic address groups). Filter by tag and/or ip. Returns total, truncated and entry[] with ip and tag.member[]: at most limit entries (default 25) from offset. Use it to check registerIpTag or unregisterIpTag.',
    input: ListRegisteredIpsInputSchema,
    handler: async (ctx, input: ListRegisteredIpsInput) => {
      const filter = input.tag ? `<tag><entry name="${xmlEscape(input.tag)}"/></tag>` : '<all/>';
      const entries = await registrations(
        ctx,
        'listRegisteredIps',
        `<show><object><registered-ip>${filter}</registered-ip></object></show>`
      );
      const ip = input.ip === undefined ? undefined : canonicalIp(input.ip);
      return listWindow(
        ip === undefined ? entries : entries.filter((entry) => canonicalIp(entry.ip) === ip),
        input
      );
    },
  },

  listRegisteredUsers: {
    isTool: true,
    scope: 'read',
    description:
      'List user-to-tag registrations (the members of dynamic user groups), optionally only one user. Returns total, truncated and entry[] with user and tag.member[]: at most limit entries (default 25) from offset. Use it to check registerUserTag or unregisterUserTag.',
    input: ListRegisteredUsersInputSchema,
    handler: async (ctx, input: ListRegisteredUsersInput) => {
      const entries = await registrations(
        ctx,
        'listRegisteredUsers',
        '<show><object><registered-user><all/></registered-user></object></show>'
      );
      return listWindow(
        input.user ? entries.filter((entry) => entry.user === input.user) : entries,
        input
      );
    },
  },
};
