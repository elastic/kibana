/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { LdapClient, LdapEntry } from '../../lib/clients';
import { escapeFilterBytes, escapeFilterValue } from '../../lib/clients/ldap/ldap_utils';
import {
  ACCOUNTDISABLE,
  BINARY_ATTRIBUTES,
  checkFilterAttributes,
  decodeCursor,
  encodeCursor,
  ensureResultSize,
  firstValue,
  formatAttributes,
  getLdap,
  hasFlag,
  intValue,
  ldapCall,
  listValue,
  readableAttributes,
  secretAttributeNames,
  UF_LOCKOUT,
  uniqueNames,
} from './ad_utils';
import type { GetEntryInput, GetUserGroupsInput, SearchEntriesInput } from './types';

// LDAP_MATCHING_RULE_IN_CHAIN: walks nested group membership on the server.
const IN_CHAIN = '1.2.840.113556.1.4.1941';
const LOCKOUT_COMPUTED = 'msDS-User-Account-Control-Computed';
const USER_ACCOUNT_CONTROL = 'userAccountControl';
const DISTINGUISHED_NAME = 'distinguishedName';

const configuredBaseDn = (ctx: ActionContext): string => String(ctx.config?.baseDn ?? '');

// Active Directory returns a large memberOf in ranges (memberOf;range=0-1499); the last range ends in *.
const MEMBER_OF_RANGE = /^memberof;range=\d+-(\d+|\*)$/i;
const MAX_RANGE_READS = 20;

/** The user's direct groups (memberOf), lower-cased, with every range of a ranged memberOf read. */
const directGroupDns = async (
  ldap: LdapClient,
  action: string,
  user: LdapEntry
): Promise<Set<string>> => {
  const dns = listValue(user, 'memberOf');
  let entry: LdapEntry | null = user;
  for (let reads = 0; entry; reads++) {
    const key: string | undefined = Object.keys(entry.attributes).find((name) =>
      MEMBER_OF_RANGE.test(name)
    );
    if (key === undefined) break;
    dns.push(...listValue(entry, key));
    const end: string = (MEMBER_OF_RANGE.exec(key) as RegExpExecArray)[1];
    if (end === '*') break;
    if (reads === MAX_RANGE_READS) {
      throw new Error(
        `${action}: memberOf still has more values after ${MAX_RANGE_READS + 1} ranges, more direct group memberships than the connector reads`
      );
    }
    const range: string = `memberOf;range=${Number(end) + 1}-*`;
    entry = await ldapCall(action, (): Promise<LdapEntry | null> => ldap.read(user.dn, [range]));
  }
  return new Set(dns.map((dn) => dn.toLowerCase()));
};

/** The domain naming context of a DN: its trailing DC= parts, for example DC=example,DC=com. */
const domainOf = (dn: string): string | undefined => {
  const parts = dn.split(/(?<!\\),/).map((part) => part.trim());
  let start = parts.length;
  while (start > 0 && /^dc\s*=/i.test(parts[start - 1])) start--;
  return start < parts.length ? parts.slice(start).join(',') : undefined;
};

export const searchEntries = async (ctx: ActionContext, input: SearchEntriesInput) => {
  const action = 'searchEntries';
  const ldap = await getLdap(ctx);
  if (input.useGlobalCatalog && !ldap.hasReadOnlyServers) {
    throw new Error(
      `${action}: useGlobalCatalog needs Global Catalog URLs in the connector settings`
    );
  }
  const pagesRead = decodeCursor(action, input.cursor, input.pageSize);
  checkFilterAttributes(action, await ldapCall(action, () => ldap.filterAttributes(input.filter)));
  const { request, redacted } = readableAttributes(action, input.attributes);
  const page = await ldapCall(action, () =>
    ldap.searchPage({
      baseDn: input.baseDn ?? configuredBaseDn(ctx),
      filter: input.filter,
      scope: input.scope,
      attributes: request,
      binaryAttributes: BINARY_ATTRIBUTES,
      pageSize: input.pageSize,
      pagesRead,
      sizeLimit: input.sizeLimit,
      readOnlyServers: input.useGlobalCatalog,
    })
  );
  return ensureResultSize(
    action,
    {
      count: page.entries.length,
      hasMore: page.hasMore,
      cursor: page.hasMore ? encodeCursor(pagesRead + 1) : null,
      sizeLimitExceeded: page.sizeLimitExceeded,
      target: page.url,
      redactedAttributes: uniqueNames([...redacted, ...page.entries.flatMap(secretAttributeNames)]),
      entries: page.entries.map((entry) => ({ dn: entry.dn, attributes: formatAttributes(entry) })),
    },
    ldap.maxResponseBytes
  );
};

export const getEntry = async (ctx: ActionContext, input: GetEntryInput) => {
  const action = 'getEntry';
  const ldap = await getLdap(ctx);
  const { request, redacted } = readableAttributes(action, input.attributes);
  // The account flags and the DN as stored are always read; names the caller did not ask for stay
  // out of the output.
  const asked = new Set((request ?? []).map((name) => name.toLowerCase()));
  const flags = [USER_ACCOUNT_CONTROL, LOCKOUT_COMPUTED, DISTINGUISHED_NAME].filter(
    (name) => request !== undefined && !asked.has(name.toLowerCase())
  );
  const attributes = request === undefined ? ['*', LOCKOUT_COMPUTED] : [...request, ...flags];
  const entry = await ldapCall(action, () => ldap.read(input.dn, attributes, BINARY_ATTRIBUTES));
  if (!entry) return { found: false, dn: input.dn };
  const userAccountControl = intValue(entry, USER_ACCOUNT_CONTROL);
  const computed = intValue(entry, LOCKOUT_COMPUTED);
  const extra = new Set(flags.map((name) => name.toLowerCase()));
  const output = formatAttributes(entry);
  return ensureResultSize(
    action,
    {
      found: true,
      // The server answers a read with the DN as it was typed; distinguishedName is the stored form.
      dn: firstValue(entry, DISTINGUISHED_NAME) ?? entry.dn,
      accountDisabled:
        userAccountControl === undefined ? null : hasFlag(userAccountControl, ACCOUNTDISABLE),
      lockedOut: computed === undefined ? null : hasFlag(computed, UF_LOCKOUT),
      redactedAttributes: uniqueNames([...redacted, ...secretAttributeNames(entry)]),
      attributes: Object.fromEntries(
        Object.entries(output).filter(([name]) => !extra.has(name.toLowerCase()))
      ),
    },
    ldap.maxResponseBytes
  );
};

interface Group {
  dn: string;
  name: string | null;
  direct: boolean;
  primary: boolean;
}

export const getUserGroups = async (ctx: ActionContext, input: GetUserGroupsInput) => {
  const action = 'getUserGroups';
  const ldap = await getLdap(ctx);
  const pagesRead = decodeCursor(action, input.cursor, input.pageSize);
  const user = await ldapCall(action, () =>
    ldap.read(
      input.userDn,
      ['distinguishedName', 'primaryGroupID', 'objectSid', 'memberOf'],
      ['objectSid']
    )
  );
  if (!user) throw new Error(`${action}: no entry exists at userDn`);
  const directGroups = await directGroupDns(ldap, action, user);
  const baseDn = configuredBaseDn(ctx);

  // The primary group is not in memberOf or member; it is the domain SID plus primaryGroupID.
  let primaryGroup: Group | null = null;
  const sid = user.attributes.objectSid;
  const rid = intValue(user, 'primaryGroupID');
  if (Buffer.isBuffer(sid) && sid.length >= 12 && rid !== undefined) {
    const groupSid = Buffer.from(sid);
    groupSid.writeUInt32LE(rid, groupSid.length - 4);
    // The primary group is in the user's own domain, which the configured base DN may not cover.
    const found = await ldapCall(action, () =>
      ldap.searchPage({
        baseDn: domainOf(user.dn) ?? baseDn,
        filter: `(objectSid=${escapeFilterBytes(groupSid)})`,
        scope: 'sub',
        attributes: ['distinguishedName', 'cn'],
        pageSize: 1,
        pagesRead: 0,
        sizeLimit: 1,
      })
    );
    const entry = found.entries[0];
    if (entry) {
      primaryGroup = {
        dn: entry.dn,
        name: firstValue(entry, 'cn') ?? null,
        direct: true,
        primary: true,
      };
    }
  }

  // The primary group takes the first place of the first page, so every page of the group search
  // holds one group less; with a page size of 1 the primary group fills the first page alone.
  const reserved = primaryGroup ? 1 : 0;
  const alone = input.pageSize === reserved ? 1 : 0;
  const page = await ldapCall(action, () =>
    ldap.searchPage({
      baseDn,
      filter: `(&(objectClass=group)(member:${IN_CHAIN}:=${escapeFilterValue(user.dn)}))`,
      scope: 'sub',
      attributes: ['distinguishedName', 'cn'],
      pageSize: Math.max(input.pageSize - reserved, 1),
      pagesRead: Math.max(pagesRead - alone, 0),
      sizeLimit: 0,
    })
  );
  // When the primary group fills the first page alone, the group search only tells whether more
  // pages follow.
  const groups: Group[] = (pagesRead < alone ? [] : page.entries)
    .filter((entry) => entry.dn.toLowerCase() !== primaryGroup?.dn.toLowerCase())
    .map((entry) => ({
      dn: entry.dn,
      name: firstValue(entry, 'cn') ?? null,
      direct: directGroups.has(entry.dn.toLowerCase()),
      primary: false,
    }));
  if (primaryGroup && pagesRead === 0) groups.unshift(primaryGroup);
  const hasMore =
    pagesRead < alone
      ? page.entries.some((entry) => entry.dn.toLowerCase() !== primaryGroup?.dn.toLowerCase()) ||
        page.hasMore
      : page.hasMore;

  return {
    userDn: user.dn,
    groups,
    primaryGroup,
    count: groups.length,
    hasMore,
    cursor: hasMore ? encodeCursor(pagesRead + 1) : null,
  };
};
