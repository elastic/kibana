/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  ACCOUNTDISABLE,
  DONT_EXPIRE_PASSWORD,
  hasFlag,
  NORMAL_ACCOUNT,
  PASSWD_NOTREQD,
  WORKSTATION_TRUST_ACCOUNT,
} from './ad_utils';

// Attributes modifyEntry and addEntry refuse: each is changed by a dedicated action that runs its
// own checks, or not by the connector at all.
const RESTRICTED_ATTRIBUTES: Record<string, string> = {
  unicodepwd: 'use resetPassword',
  userpassword: 'use resetPassword',
  useraccountcontrol: 'use disableUser or enableUser',
  member: 'use addToGroup or removeFromGroup',
  pwdlastset: 'use forcePasswordChange',
  lockouttime: 'use unlockAccount',
  admincount: 'the connector does not change it',
  primarygroupid: 'the connector does not change it',
};

// An initial userAccountControl for addEntry may only set these flags.
const INITIAL_ACCOUNT_CONTROL_FLAGS = [
  ACCOUNTDISABLE,
  NORMAL_ACCOUNT,
  WORKSTATION_TRUST_ACCOUNT,
  DONT_EXPIRE_PASSWORD,
];

/**
 * Why an initial userAccountControl for addEntry is refused, or undefined. It is accepted only when it
 * keeps the account disabled and password-required, so no account is created enabled or able to have
 * an empty password, and it sets no flag outside the whitelist (no delegation or preauth bits).
 */
const initialAccountControlReason = (value: string | string[] | undefined): string | undefined => {
  const given = Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value;
  const number = given !== undefined && /^\d{1,10}$/.test(given) ? Number(given) : NaN;
  if (!(number <= 0xffffffff)) {
    return 'give one whole number in decimal digits, for example 514';
  }
  if (!hasFlag(number, ACCOUNTDISABLE)) {
    return 'it must keep the account disabled (flag 2 set); use enableUser after resetPassword';
  }
  if (hasFlag(number, PASSWD_NOTREQD)) {
    return 'it must not set PASSWD_NOTREQD (flag 32), which allows an empty password';
  }
  const otherFlags = INITIAL_ACCOUNT_CONTROL_FLAGS.reduce(
    (rest, flag) => (hasFlag(number, flag) ? rest - flag : rest),
    number
  );
  if (otherFlags !== 0) {
    return 'only the flags ACCOUNTDISABLE (2), NORMAL_ACCOUNT (512), WORKSTATION_TRUST_ACCOUNT (4096) and DONT_EXPIRE_PASSWORD (65536) are accepted';
  }
  return undefined;
};

/**
 * Why modifyEntry or addEntry refuses an attribute (in any case and with options), or undefined.
 * A name that starts with a digit or OID. is a numeric OID, which could name a restricted
 * attribute (2.5.4.31 is member), so it is refused too. addEntry alone accepts a plain
 * userAccountControl (no options) with a safe initial value, which it passes as `value`.
 */
export const restrictedAttributeReason = (
  name: string,
  action: 'modifyEntry' | 'addEntry',
  value?: string | string[]
): string | undefined => {
  const base = name.split(';')[0].trim().toLowerCase();
  if (/^(oid\.)?\d/.test(base)) {
    return `${action}: name attributes by their LDAP display name, not by an OID (${name.trim()})`;
  }
  const verb = action === 'modifyEntry' ? 'changed' : 'set';
  if (action === 'addEntry' && name.trim().toLowerCase() === 'useraccountcontrol') {
    const why = initialAccountControlReason(value);
    return why === undefined
      ? undefined
      : `${name.trim()} cannot be ${verb} with ${action}; ${why}`;
  }
  const reason = RESTRICTED_ATTRIBUTES[base];
  return reason === undefined
    ? undefined
    : `${name.trim()} cannot be ${verb} with ${action}; ${reason}`;
};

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

const changeSchema = () =>
  z
    .strictObject({
      operation: z
        .enum(['add', 'replace', 'delete'])
        .describe(
          'add values, replace all values, or delete values (no values: the whole attribute)'
        ),
      attribute: attributeName()
        .superRefine((name, refinement) => {
          const reason = restrictedAttributeReason(name, 'modifyEntry');
          if (reason) refinement.addIssue({ code: 'custom', message: reason });
        })
        .describe('Attribute name, for example description'),
      values: z
        .array(z.string().max(4096))
        .max(100)
        .default([])
        .describe('Values. A replace with no values removes the attribute'),
    })
    .refine((change) => change.operation !== 'add' || change.values.length > 0, {
      message: 'operation add needs at least one value',
      path: ['values'],
    });

export const ModifyEntryInputSchema = lazySchema(() =>
  z.strictObject({
    dn: dn(ENTRY_DN),
    changes: z
      .array(changeSchema())
      .min(1)
      .max(50)
      .describe('Changes applied in order in one request'),
  })
);
export type ModifyEntryInput = z.infer<typeof ModifyEntryInputSchema>;

export const MoveEntryInputSchema = lazySchema(() =>
  z.strictObject({
    dn: dn(ENTRY_DN),
    newParentDn: dn('DN of the new parent container or OU'),
  })
);
export type MoveEntryInput = z.infer<typeof MoveEntryInputSchema>;

export const AddEntryInputSchema = lazySchema(() =>
  z.strictObject({
    dn: dn('DN of the new entry. Its parent must exist'),
    objectClass: z
      .array(attributeName())
      .min(1)
      .max(10)
      .describe('Object classes, for example top, person, organizationalPerson, user'),
    attributes: z
      .record(
        attributeName(),
        z.union([z.string().max(4096), z.array(z.string().max(4096)).min(1).max(100)])
      )
      .refine((record) => Object.keys(record).length <= 100, {
        message: 'At most 100 attributes',
      })
      .superRefine((record, refinement) => {
        for (const name of Object.keys(record)) {
          const message =
            name.trim().toLowerCase() === 'objectclass'
              ? 'Set objectClass with the objectClass input'
              : restrictedAttributeReason(name, 'addEntry', record[name]);
          if (message) refinement.addIssue({ code: 'custom', message, path: [name] });
        }
      })
      .default({})
      .describe(
        'Attribute name to a value or a list of values, for example {"sAMAccountName": "jdoe"}'
      ),
  })
);
export type AddEntryInput = z.infer<typeof AddEntryInputSchema>;

export const DeleteEntryInputSchema = lazySchema(() => z.strictObject({ dn: dn(ENTRY_DN) }));
export type DeleteEntryInput = z.infer<typeof DeleteEntryInputSchema>;
