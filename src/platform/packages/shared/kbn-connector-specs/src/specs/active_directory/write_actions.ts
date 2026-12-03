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
import { escapeFilterValue } from '../../lib/clients/ldap/ldap_utils';
import {
  ACCOUNTDISABLE,
  actionError,
  canonicalDn,
  DONT_EXPIRE_PASSWORD,
  firstValue,
  getLdap,
  hasFlag,
  intValue,
  ldapCall,
  NEW_COMPUTER_ACCOUNT_CONTROL,
  NEW_USER_ACCOUNT_CONTROL,
  parseExcludedDns,
  readProtectedTarget,
  withFlag,
} from './ad_utils';
import type {
  AccountInput,
  AddEntryInput,
  DeleteEntryInput,
  GroupMemberInput,
  ModifyEntryInput,
  MoveEntryInput,
  ResetPasswordInput,
} from './types';

const resultCode = (err: unknown): unknown => (err as { code?: unknown } | null)?.code;

/** Sets or clears ACCOUNTDISABLE and writes the whole userAccountControl value back. */
const setAccountDisabled = async (
  ctx: ActionContext,
  action: 'disableUser' | 'enableUser',
  input: AccountInput
) => {
  const disable = action === 'disableUser';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn', [
    'userAccountControl',
  ]);
  const previous = intValue(target, 'userAccountControl');
  if (previous === undefined) {
    throw new Error(
      `${action}: the entry has no userAccountControl, so it is not a user or computer account`
    );
  }
  const next = withFlag(previous, ACCOUNTDISABLE, disable);
  if (next !== previous) {
    await ldapCall(action, () =>
      ldap.modify(target.dn, [
        { operation: 'replace', attribute: 'userAccountControl', values: [String(next)] },
      ])
    );
  }
  return {
    dn: target.dn,
    changed: next !== previous,
    accountDisabled: disable,
    userAccountControl: next,
    previousUserAccountControl: previous,
  };
};

export const disableUser = (ctx: ActionContext, input: AccountInput) =>
  setAccountDisabled(ctx, 'disableUser', input);

export const enableUser = (ctx: ActionContext, input: AccountInput) =>
  setAccountDisabled(ctx, 'enableUser', input);

export const resetPassword = async (ctx: ActionContext, input: ResetPasswordInput) => {
  const action = 'resetPassword';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn');
  // AD takes the new password as the UTF-16LE encoding of the password in double quotes.
  const value = Buffer.from(`"${input.newPassword}"`, 'utf16le');
  await ldapCall(action, () =>
    ldap.modify(target.dn, [{ operation: 'replace', attribute: 'unicodePwd', values: [value] }])
  );
  return { dn: target.dn, changed: true };
};

export const unlockAccount = async (ctx: ActionContext, input: AccountInput) => {
  const action = 'unlockAccount';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn', ['lockoutTime']);
  const lockoutTime = firstValue(target, 'lockoutTime');
  if (lockoutTime === undefined || lockoutTime === '0') return { dn: target.dn, changed: false };
  await ldapCall(action, () =>
    ldap.modify(target.dn, [{ operation: 'replace', attribute: 'lockoutTime', values: ['0'] }])
  );
  return { dn: target.dn, changed: true };
};

export const forcePasswordChange = async (ctx: ActionContext, input: AccountInput) => {
  const action = 'forcePasswordChange';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn', [
    'pwdLastSet',
    'userAccountControl',
  ]);
  if (hasFlag(intValue(target, 'userAccountControl') ?? 0, DONT_EXPIRE_PASSWORD)) {
    throw new Error(
      `${action}: the account is set to password never expires, so a change at next logon cannot be forced`
    );
  }
  if (firstValue(target, 'pwdLastSet') === '0') return { dn: target.dn, changed: false };
  await ldapCall(action, () =>
    ldap.modify(target.dn, [{ operation: 'replace', attribute: 'pwdLastSet', values: ['0'] }])
  );
  return { dn: target.dn, changed: true };
};

/** True when the member is in the group's member attribute or has the group as its primary group. */
const isGroupMember = async (
  ldap: LdapClient,
  action: string,
  group: LdapEntry,
  member: LdapEntry
): Promise<boolean> => {
  const primaryGroupId = intValue(member, 'primaryGroupID');
  if (primaryGroupId !== undefined && primaryGroupId === intValue(group, 'primaryGroupToken')) {
    return true;
  }
  const memberDn = firstValue(member, 'distinguishedName') ?? member.dn;
  const page = await ldapCall(action, () =>
    ldap.searchPage({
      baseDn: group.dn,
      filter: `(member=${escapeFilterValue(memberDn)})`,
      scope: 'base',
      attributes: ['1.1'],
      pageSize: 1,
      pagesRead: 0,
      sizeLimit: 0,
    })
  );
  return page.entries.length > 0;
};

/**
 * Adds or removes a member. "Already a member" (20) and "not a member" (16) are no-ops. Active
 * Directory answers 68 and 53 instead, which can also mean another refusal, so those are no-ops
 * only when a membership read confirms the state.
 */
const changeMembership = async (
  ctx: ActionContext,
  action: 'addToGroup' | 'removeFromGroup',
  input: GroupMemberInput
) => {
  const ldap = await getLdap(ctx);
  const group = await readProtectedTarget(ctx, ldap, action, input.groupDn, 'groupDn', [
    'primaryGroupToken',
  ]);
  const member = await readProtectedTarget(ctx, ldap, action, input.memberDn, 'memberDn', [
    'primaryGroupID',
  ]);
  const add = action === 'addToGroup';
  try {
    await ldap.modify(group.dn, [
      { operation: add ? 'add' : 'delete', attribute: 'member', values: [member.dn] },
    ]);
  } catch (err) {
    const code = resultCode(err);
    const noOp = add
      ? code === 20 || (code === 68 && (await isGroupMember(ldap, action, group, member)))
      : code === 16 || (code === 53 && !(await isGroupMember(ldap, action, group, member)));
    if (noOp) return { groupDn: group.dn, memberDn: member.dn, changed: false };
    throw actionError(action, err);
  }
  return { groupDn: group.dn, memberDn: member.dn, changed: true };
};

export const addToGroup = (ctx: ActionContext, input: GroupMemberInput) =>
  changeMembership(ctx, 'addToGroup', input);

export const removeFromGroup = (ctx: ActionContext, input: GroupMemberInput) =>
  changeMembership(ctx, 'removeFromGroup', input);

export const modifyEntry = async (ctx: ActionContext, input: ModifyEntryInput) => {
  const action = 'modifyEntry';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn');
  await ldapCall(action, () =>
    ldap.modify(
      target.dn,
      input.changes.map(({ operation, attribute, values }) => ({ operation, attribute, values }))
    )
  );
  return {
    dn: target.dn,
    changed: true,
    attributes: [...new Set(input.changes.map(({ attribute }) => attribute))],
  };
};

/** The first RDN of a DN: everything before the first comma that is not escaped. */
const firstRdn = (dn: string): string => {
  const match = /^((?:[^,\\]|\\.)*)/.exec(dn);
  return match ? match[1] : dn;
};

export const moveEntry = async (ctx: ActionContext, input: MoveEntryInput) => {
  const action = 'moveEntry';
  const newParent = canonicalDn(input.newParentDn);
  if (newParent === null) throw new Error(`${action}: newParentDn is not a valid DN`);
  if (parseExcludedDns(action, ctx.config?.excludedDns).has(newParent)) {
    throw new Error(`${action}: newParentDn is on the connector's exclusion list`);
  }
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn');
  const rdn = firstRdn(target.dn);
  const newDn = `${rdn},${input.newParentDn}`;
  // Already under the new parent: nothing to move.
  if (canonicalDn(target.dn.slice(rdn.length + 1)) === newParent) {
    return { dn: target.dn, newDn: target.dn, changed: false };
  }
  await ldapCall(action, () => ldap.modifyDN(target.dn, newDn));
  return { dn: target.dn, newDn, changed: true };
};

export const addEntry = async (ctx: ActionContext, input: AddEntryInput) => {
  const action = 'addEntry';
  const ldap = await getLdap(ctx);
  const attributes: Record<string, string[]> = { objectClass: input.objectClass };
  for (const [name, value] of Object.entries(input.attributes)) {
    attributes[name] = Array.isArray(value) ? value : [value];
  }
  // A domain controller adds PASSWD_NOTREQD to a new user (546) or computer (4128), and enableUser keeps it.
  // So a new user or computer gets a safe initial userAccountControl unless the caller gave one.
  const classes = input.objectClass.map((name) => name.toLowerCase());
  const hasAccountControl = Object.keys(attributes).some(
    (name) => name.trim().toLowerCase() === 'useraccountcontrol'
  );
  if (!hasAccountControl) {
    if (classes.includes('computer')) {
      attributes.userAccountControl = [String(NEW_COMPUTER_ACCOUNT_CONTROL)];
    } else if (classes.includes('user') || classes.includes('inetorgperson')) {
      attributes.userAccountControl = [String(NEW_USER_ACCOUNT_CONTROL)];
    }
  }
  await ldapCall(action, () => ldap.add(input.dn, attributes));
  return { dn: input.dn, changed: true };
};

export const deleteEntry = async (ctx: ActionContext, input: DeleteEntryInput) => {
  const action = 'deleteEntry';
  const ldap = await getLdap(ctx);
  const target = await readProtectedTarget(ctx, ldap, action, input.dn, 'dn');
  await ldapCall(action, () => ldap.del(target.dn));
  return { dn: target.dn, changed: true };
};
