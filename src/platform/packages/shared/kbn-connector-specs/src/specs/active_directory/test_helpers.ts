/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { LdapSearchPage } from '../../lib/clients/ldap/ldap_client';
import { ActiveDirectoryConnector } from './active_directory';

export const BASE_DN = 'DC=example,DC=com';
export const USER_DN = 'CN=Jane Doe,OU=Staff,DC=example,DC=com';
export const URL = 'ldaps://dc1.example.com:636';

export const withCode = (message: string, code: number) =>
  Object.assign(new Error(message), { code });

// objectSid S-1-5-21-1-2-3-1105
export const userSid = () =>
  Buffer.from('010500000000000515000000010000000200000003000000' + '51040000', 'hex');

export const page = (overrides: Partial<LdapSearchPage> = {}): LdapSearchPage => ({
  entries: [],
  hasMore: false,
  sizeLimitExceeded: false,
  url: URL,
  ...overrides,
});

const done = () => jest.fn().mockResolvedValue(undefined);

export const makeLdap = (
  overrides: Record<string, unknown> = {},
  entries: Record<string, Record<string, string | string[]>> = {}
) => ({
  url: URL,
  hasReadOnlyServers: false,
  maxResponseBytes: 1024 * 1024,
  read: jest.fn(async (...args: unknown[]) => {
    const dn = String(args[0]);
    return entries[dn] ? { dn, attributes: { distinguishedName: dn, ...entries[dn] } } : null;
  }),
  searchPage: jest.fn().mockResolvedValue(page()),
  filterAttributes: jest.fn().mockResolvedValue([]),
  modify: done(),
  modifyDN: done(),
  add: done(),
  del: done(),
  ...overrides,
});

export const makeContext = (ldap: unknown, config: Record<string, unknown> = {}) =>
  ({
    config: { domainControllerUrls: URL, baseDn: BASE_DN, ...config },
    log: { info: jest.fn(), debug: jest.fn(), error: jest.fn() },
    getClient: jest.fn().mockResolvedValue(ldap),
  }) as unknown as ActionContext;

export const run = (
  action: string,
  ldap: unknown,
  input: Record<string, unknown>,
  config: Record<string, unknown> = {}
) => {
  const spec = ActiveDirectoryConnector.actions[action];
  return spec.handler(makeContext(ldap, config), spec.input ? spec.input.parse(input) : input);
};
