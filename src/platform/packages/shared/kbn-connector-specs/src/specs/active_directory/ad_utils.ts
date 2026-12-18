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
import { errorMessage } from '../../lib/clients/ldap/ldap_utils';

// userAccountControl flags (MS-ADTS 2.2.16).
export const ACCOUNTDISABLE = 0x2;
export const DONT_EXPIRE_PASSWORD = 0x10000;
// msDS-User-Account-Control-Computed flag for a locked-out account.
export const UF_LOCKOUT = 0x10;

/** True when a single-bit flag is set in a non-negative flags value such as userAccountControl. */
export const hasFlag = (value: number, flag: number): boolean => Math.floor(value / flag) % 2 === 1;

/** Sets or clears a single-bit flag and keeps every other bit. */
export const withFlag = (value: number, flag: number, on: boolean): number => {
  if (hasFlag(value, flag) === on) return value;
  return on ? value + flag : value - flag;
};

/**
 * Error for a failed LDAP operation, named after the action, with the LDAP result code and the domain
 * controller's diagnostic text. The domain controller never echoes an attribute value, so a password
 * cannot end up in it.
 */
export const actionError = (action: string, err: unknown): Error => {
  const code = (err as { code?: unknown } | null)?.code;
  const result = typeof code === 'number' ? ` (result ${code})` : '';
  return Object.assign(new Error(`${action}: ${errorMessage(err)}${result}`), { code });
};

/** Runs an LDAP call and names the action in its error. */
export const ldapCall = async <T>(action: string, call: () => Promise<T>): Promise<T> => {
  try {
    return await call();
  } catch (err) {
    throw actionError(action, err);
  }
};

export const getLdap = (ctx: ActionContext): Promise<LdapClient> => ctx.getClient('ldap');

export const firstValue = (entry: LdapEntry, name: string): string | undefined => {
  const key = Object.keys(entry.attributes).find((k) => k.toLowerCase() === name.toLowerCase());
  const value = key === undefined ? undefined : entry.attributes[key];
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined ? undefined : first.toString();
};

export const intValue = (entry: LdapEntry, name: string): number | undefined => {
  const value = firstValue(entry, name);
  return value === undefined || !/^-?\d+$/.test(value) ? undefined : Number(value);
};

export const listValue = (entry: LdapEntry, name: string): string[] => {
  const key = Object.keys(entry.attributes).find((k) => k.toLowerCase() === name.toLowerCase());
  const value = key === undefined ? undefined : entry.attributes[key];
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map((v) => v.toString());
};

/** Formats a binary objectSid as S-1-5-21-... (MS-DTYP 2.4.2.2). */
export const formatSid = (sid: Buffer): string => {
  const authority = sid.readUIntBE(2, 6);
  const subAuthorities = Array.from({ length: sid[1] }, (_, i) => sid.readUInt32LE(8 + i * 4));
  return ['S', sid[0], authority, ...subAuthorities].join('-');
};

/** Formats a binary objectGUID in its usual text form (MS-DTYP 2.3.4.2). */
export const formatGuid = (guid: Buffer): string => {
  const hex = guid.toString('hex');
  const swap = (part: string) => (part.match(/../g) ?? []).reverse().join('');
  return [
    swap(hex.slice(0, 8)),
    swap(hex.slice(8, 12)),
    swap(hex.slice(12, 16)),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
};

export const BINARY_ATTRIBUTES = ['objectSid', 'objectGUID'];

// Attributes that hold passwords, LAPS passwords, BitLocker recovery keys or other credential
// material. They are never requested, returned or usable in a filter, whatever the service account
// may read.
const SECRET_ATTRIBUTES = new Set(
  [
    'ms-Mcs-AdmPwd',
    'msLAPS-Password',
    'msLAPS-EncryptedPassword',
    'msLAPS-EncryptedPasswordHistory',
    'msFVE-RecoveryPassword',
    'msFVE-KeyPackage',
    'unicodePwd',
    'dBCSPwd',
    'lmPwdHistory',
    'ntPwdHistory',
    'supplementalCredentials',
    'userPassword',
    'userPKCS12',
    'msDS-ManagedPassword',
  ].map((name) => name.toLowerCase())
);

// Request selectors (all user attributes, all operational attributes, no attributes). ldapts lists
// every requested name in its result, so they are dropped from the output.
const SELECTORS = new Set(['*', '+', '1.1']);

/** The attribute name without options such as ;binary or ;range=0-1499, lower-cased. */
const baseName = (name: string): string => name.split(';')[0].trim().toLowerCase();

export const isSecretAttribute = (name: string): boolean => SECRET_ATTRIBUTES.has(baseName(name));

/** A numeric OID names an attribute too; only display names can be checked against the secret list. */
const isOid = (name: string): boolean => /^\d+(\.\d+)+$/.test(baseName(name));

/**
 * The attributes to request for a read: secret attributes are left out (and reported), an OID is
 * refused. An empty list after that asks for no attributes ('1.1'), never for all of them.
 */
export const readableAttributes = (
  action: string,
  requested: string[] | undefined
): { request: string[] | undefined; redacted: string[] } => {
  if (requested === undefined) return { request: undefined, redacted: [] };
  const oid = requested.find((name) => !SELECTORS.has(name) && isOid(name));
  if (oid !== undefined) {
    throw new Error(
      `${action}: name attributes by their LDAP display name, not by an OID (${oid})`
    );
  }
  const request = requested.filter((name) => !isSecretAttribute(name));
  return {
    request: request.length > 0 ? request : ['1.1'],
    redacted: requested.filter(isSecretAttribute),
  };
};

/** Refuses a filter that tests a secret attribute, names one by OID, or matches without an attribute. */
export const checkFilterAttributes = (action: string, names: string[]): void => {
  for (const name of names) {
    if (!name.trim()) {
      throw new Error(`${action}: an extensible match in the filter must name an attribute`);
    }
    if (isOid(name)) {
      throw new Error(
        `${action}: name attributes in the filter by their LDAP display name, not by an OID (${name})`
      );
    }
    if (isSecretAttribute(name)) {
      throw new Error(
        `${action}: the filter tests ${name}, which holds secrets the connector never reads; remove it from the filter`
      );
    }
  }
};

/** Names of the secret attributes an entry came back with (they are left out of the output). */
export const secretAttributeNames = (entry: LdapEntry): string[] =>
  Object.keys(entry.attributes).filter(isSecretAttribute);

/** Sorted names without duplicates, compared without regard to case. */
export const uniqueNames = (names: string[]): string[] =>
  [...new Map(names.map((name) => [name.toLowerCase(), name])).values()].sort();

/**
 * Attribute values as text: objectSid and objectGUID in their text form, other binary values in
 * base64. Secret attributes and request selectors are left out.
 */
export const formatAttributes = (entry: LdapEntry): Record<string, string | string[]> => {
  const format = (name: string, value: string | Buffer): string => {
    if (!Buffer.isBuffer(value)) return value;
    if (name.toLowerCase() === 'objectsid') return formatSid(value);
    if (name.toLowerCase() === 'objectguid' && value.length === 16) return formatGuid(value);
    return value.toString('base64');
  };
  return Object.fromEntries(
    Object.entries(entry.attributes)
      .filter(([name]) => !SELECTORS.has(name) && !isSecretAttribute(name))
      .map(([name, value]) => [
        name,
        Array.isArray(value)
          ? value.map((v: string | Buffer) => format(name, v))
          : format(name, value),
      ])
  );
};

/** Refuses a result whose JSON form is larger than the Actions response limit. */
export const ensureResultSize = <T>(action: string, result: T, limit: number): T => {
  const bytes = Buffer.byteLength(JSON.stringify(result));
  if (bytes > limit) {
    throw new Error(
      `${action}: the result is ${bytes} bytes, above the ${limit}-byte response limit; request fewer attributes or a smaller pageSize`
    );
  }
  return result;
};

/**
 * Each page runs the search again and skips the pages before it, so paging stops once this many
 * entries would be skipped.
 */
export const MAX_SCANNED_ENTRIES = 10000;

/** The opaque cursor is the number of pages already returned for the same search. */
export const encodeCursor = (pagesRead: number): string =>
  Buffer.from(JSON.stringify({ pagesRead })).toString('base64');

export const decodeCursor = (
  action: string,
  cursor: string | undefined,
  pageSize: number
): number => {
  if (cursor === undefined) return 0;
  let pagesRead: unknown;
  try {
    ({ pagesRead } = JSON.parse(Buffer.from(cursor, 'base64').toString('utf8')));
  } catch {
    // Reported below.
  }
  if (typeof pagesRead !== 'number' || !Number.isInteger(pagesRead) || pagesRead <= 0) {
    throw new Error(`${action}: the cursor is not valid; start the search again without a cursor`);
  }
  if (pagesRead * pageSize >= MAX_SCANNED_ENTRIES) {
    throw new Error(
      `${action}: paging stops after the first ${MAX_SCANNED_ENTRIES} entries, because every page runs the search again; narrow the filter or the base DN`
    );
  }
  return pagesRead;
};

/**
 * Reads the target of a state-changing action, with the attributes the action needs, and fails when
 * no entry exists at the DN.
 */
export const readTarget = async (
  ldap: LdapClient,
  action: string,
  dn: string,
  label: string,
  extraAttributes: string[] = []
): Promise<LdapEntry> => {
  const entry = await ldapCall(action, () =>
    ldap.read(dn, ['distinguishedName', ...extraAttributes])
  );
  if (!entry) throw new Error(`${action}: no entry exists at ${label}`);
  return entry;
};
