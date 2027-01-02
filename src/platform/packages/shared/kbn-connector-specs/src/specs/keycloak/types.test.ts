/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import { CREDENTIAL_ID, SESSION_ID, USER_ID } from './test_helpers';
import {
  DeleteUserCredentialInputSchema,
  GetUserGroupsInputSchema,
  ListUsersInputSchema,
  RevokeSessionInputSchema,
  SearchEventsInputSchema,
  SetRequiredActionsInputSchema,
  UserIdInputSchema,
} from './types';

const messages = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message) ?? [];
const accepts = (schema: z.ZodType, value: unknown) => schema.safeParse(value).success;

const user = { userId: USER_ID };
const MAX_INT32 = 2_147_483_647;
/** The actions that a Keycloak 26.8.4 server knows. */
const REQUIRED_ACTIONS = [
  'TERMS_AND_CONDITIONS',
  'UPDATE_PROFILE',
  'VERIFY_EMAIL',
  'CONFIGURE_TOTP',
  'UPDATE_PASSWORD',
  'delete_account',
  'UPDATE_EMAIL',
  'webauthn-register',
  'webauthn-register-passwordless',
  'VERIFY_PROFILE',
  'delete_credential',
  'idp_link',
  'CONFIGURE_RECOVERY_AUTHN_CODES',
  'update_user_locale',
];

describe('Keycloak input schemas', () => {
  it.each([
    ['listUsers', ListUsersInputSchema, { username: 'alice' }],
    ['listUsers', ListUsersInputSchema, { email: 'zoe+test@example.com', limit: 100 }],
    ['listUsers', ListUsersInputSchema, { search: '*lic*', offset: MAX_INT32, limit: 1 }],
    ['getUser', UserIdInputSchema, user],
    ['getUser', UserIdInputSchema, { userId: 'f:0f7f5d3a-ldap:alice' }],
    ['getUserGroups', GetUserGroupsInputSchema, { ...user, offset: 100, limit: 100 }],
    ['searchEvents', SearchEventsInputSchema, {}],
    [
      'searchEvents',
      SearchEventsInputSchema,
      {
        ...user,
        clientId: 'demo-app',
        ipAddress: '172.22.0.1',
        types: ['LOGIN', 'LOGIN_ERROR'],
        dateFrom: '2026-12-27T00:00:00Z',
        dateTo: '2026-12-27T23:59:59.999+01:00',
        offset: 50,
        limit: 50,
      },
    ],
    ['revokeSession', RevokeSessionInputSchema, { sessionId: SESSION_ID }],
    [
      'deleteUserCredential',
      DeleteUserCredentialInputSchema,
      { ...user, credentialId: CREDENTIAL_ID },
    ],
    ['setRequiredActions', SetRequiredActionsInputSchema, { ...user, requiredActions: [] }],
    [
      'setRequiredActions',
      SetRequiredActionsInputSchema,
      { ...user, requiredActions: [...REQUIRED_ACTIONS, 'action-of-an-extension'] },
    ],
  ])('accepts a valid %s input', (_action, schema, input) => {
    expect(messages(schema, input)).toEqual([]);
  });

  it.each([
    ['no filter', {}],
    ['two filters', { search: 'alice', username: 'bob' }],
    ['a limit only', { limit: 10 }],
  ])('refuses to list users with %s', (_label, input) => {
    expect(messages(ListUsersInputSchema, input)).toEqual([
      'Give exactly one of username, email or search.',
    ]);
  });

  it.each(['username', 'email', 'search'])('refuses an empty or too long %s', (field) => {
    expect(accepts(ListUsersInputSchema, { [field]: '' })).toBe(false);
    expect(accepts(ListUsersInputSchema, { [field]: '  ' })).toBe(false);
    expect(accepts(ListUsersInputSchema, { [field]: 'a'.repeat(255) })).toBe(true);
    expect(accepts(ListUsersInputSchema, { [field]: 'a'.repeat(256) })).toBe(false);
  });

  it('removes the spaces around a filter', () => {
    expect(ListUsersInputSchema.parse({ username: ' alice ' })).toMatchObject({
      username: 'alice',
    });
  });

  it.each([
    ['userId', UserIdInputSchema, {}, 255],
    ['sessionId', RevokeSessionInputSchema, {}, 255],
    ['credentialId', DeleteUserCredentialInputSchema, user, 36],
  ])('refuses a %s that reaches another route or is too long', (field, schema, rest, max) => {
    expect(messages(schema, { ...rest, [field]: '.' })).toEqual(['Must not be . or ..']);
    expect(messages(schema, { ...rest, [field]: '..' })).toEqual(['Must not be . or ..']);
    expect(accepts(schema, { ...rest, [field]: '' })).toBe(false);
    expect(accepts(schema, { ...rest, [field]: 'a'.repeat(max) })).toBe(true);
    expect(accepts(schema, { ...rest, [field]: 'a'.repeat(max + 1) })).toBe(false);
  });

  it.each([
    ['listUsers', ListUsersInputSchema, { search: 'alice' }, 20],
    ['getUserGroups', GetUserGroupsInputSchema, user, 100],
    ['searchEvents', SearchEventsInputSchema, {}, 50],
  ])('bounds the page of %s', (_action, schema, rest, defaultLimit) => {
    expect(schema.parse(rest)).toEqual({ ...rest, limit: defaultLimit });
    expect(accepts(schema, { ...rest, limit: 0 })).toBe(false);
    expect(accepts(schema, { ...rest, limit: 101 })).toBe(false);
    expect(accepts(schema, { ...rest, offset: -1 })).toBe(false);
    expect(accepts(schema, { ...rest, offset: MAX_INT32 + 1 })).toBe(false);
  });

  it.each([
    ['a date without a time zone', { dateFrom: '2026-12-27T00:00:00' }],
    ['a day', { dateTo: '2026-12-27' }],
    ['no type', { types: [] }],
    ['an empty type', { types: [''] }],
    ['more than 20 types', { types: Array(21).fill('LOGIN') }],
    ['a type longer than Keycloak stores', { types: ['A'.repeat(256)] }],
    ['a client ID longer than Keycloak stores', { clientId: 'a'.repeat(256) }],
    ['an address longer than Keycloak stores', { ipAddress: '1'.repeat(256) }],
  ])('refuses to search events with %s', (_label, input) => {
    expect(accepts(SearchEventsInputSchema, input)).toBe(false);
  });

  it.each([
    ['no list', {}],
    ['an empty name', { requiredActions: [''] }],
    ['a name longer than Keycloak stores', { requiredActions: ['A'.repeat(256)] }],
    ['more than 50 names', { requiredActions: Array(51).fill('UPDATE_PASSWORD') }],
  ])('refuses to set the required actions with %s', (_label, input) => {
    expect(accepts(SetRequiredActionsInputSchema, { ...user, ...input })).toBe(false);
  });

  it('refuses a field that the action does not have', () => {
    expect(accepts(UserIdInputSchema, { ...user, realm: 'master' })).toBe(false);
  });
});
