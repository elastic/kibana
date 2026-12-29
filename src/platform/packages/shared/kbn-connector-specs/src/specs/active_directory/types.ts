/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

const dn = (description: string) => z.string().trim().min(1).max(2048).describe(description);

const attributeName = () => z.string().trim().min(1).max(256);

const attributeList = (description: string) =>
  z.array(attributeName()).min(1).max(100).optional().describe(description);

const pageSize = (defaultValue: number) =>
  z.number().int().min(1).max(1000).default(defaultValue).describe('Entries per page, 1 to 1000');

const cursor = () =>
  z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .optional()
    .describe('cursor from the previous page; omit for the first page');

const ENTRY_DN = 'DN of the entry, for example CN=Jane Doe,OU=Staff,DC=example,DC=com';
const ACCOUNT_DN = 'DN of the user or computer account';

export const SearchEntriesInputSchema = lazySchema(() =>
  z.strictObject({
    filter: z
      .string()
      .trim()
      .min(1)
      .max(4096)
      .describe(
        'RFC 4515 filter, for example (&(objectClass=user)(sAMAccountName=jdoe)). Escape * ( ) \\ in values as \\2a \\28 \\29 \\5c'
      ),
    baseDn: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .optional()
      .describe("Search base DN. The default is the connector's base DN"),
    scope: z
      .enum(['base', 'one', 'sub'])
      .default('sub')
      .describe('base (the entry only), one (its children) or sub (the whole subtree)'),
    attributes: attributeList(
      'Attributes to return. Omit for all (large results: name only the ones you need). A misspelled name returns no value, not an error'
    ),
    pageSize: pageSize(100),
    cursor: cursor(),
    sizeLimit: z
      .number()
      .int()
      .min(1)
      .max(10000)
      .default(1000)
      .describe('Maximum entries for the whole search, 1 to 10000'),
    useGlobalCatalog: z
      .boolean()
      .default(false)
      .describe(
        'Search the whole forest through the Global Catalog (read-only, partial attributes)'
      ),
  })
);
export type SearchEntriesInput = z.infer<typeof SearchEntriesInputSchema>;

export const GetEntryInputSchema = lazySchema(() =>
  z.strictObject({
    dn: dn(ENTRY_DN),
    attributes: attributeList(
      'Attributes to return. Omit for all (large results: name only the ones you need). A misspelled name returns no value, not an error'
    ),
  })
);
export type GetEntryInput = z.infer<typeof GetEntryInputSchema>;

export const GetUserGroupsInputSchema = lazySchema(() =>
  z.strictObject({
    userDn: dn(ACCOUNT_DN),
    pageSize: pageSize(1000),
    cursor: cursor(),
  })
);
export type GetUserGroupsInput = z.infer<typeof GetUserGroupsInputSchema>;

export const AccountInputSchema = lazySchema(() => z.strictObject({ dn: dn(ACCOUNT_DN) }));
export type AccountInput = z.infer<typeof AccountInputSchema>;

export const ResetPasswordInputSchema = lazySchema(() =>
  z.strictObject({
    dn: dn(ACCOUNT_DN),
    newPassword: z
      .string()
      .min(1)
      .max(256)
      .describe('New password. It must meet the domain password policy'),
  })
);
export type ResetPasswordInput = z.infer<typeof ResetPasswordInputSchema>;

export const GroupMemberInputSchema = lazySchema(() =>
  z.strictObject({
    groupDn: dn('DN of the group'),
    memberDn: dn('DN of the user or computer'),
  })
);
export type GroupMemberInput = z.infer<typeof GroupMemberInputSchema>;
