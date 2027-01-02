/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { z } from '@kbn/zod/v4';
import {
  CancelApprovalInputSchema,
  GetSessionMetadataInputSchema,
  KillSessionInputSchema,
  ListAccountsInputSchema,
  ListApprovalsInputSchema,
  ListAuthenticationsInputSchema,
  ListSessionsInputSchema,
  ListUserSessionRightsInputSchema,
  ListUsersInputSchema,
  RejectApprovalInputSchema,
  RotateAccountCredentialInputSchema,
  UserInputSchema,
} from './types';

const accepts = (schema: z.ZodType, value: unknown): boolean => schema.safeParse(value).success;

const listSessions = { status: 'current' };
const killSession = { sessionId: '14778a68c391e847438224a99db1', description: 'Incident 42' };
const answerApproval = { approvalId: '18dd66bf69d3c336005056b621fb', comment: 'Not planned' };
const rotate = { accountId: '17a1b2c3', credentialType: 'password' };

interface TextInput {
  schema: z.ZodType;
  /** The other inputs that the action requires. */
  others: Record<string, unknown>;
  field: string;
  max: number;
}

const TEXT_INPUTS: TextInput[] = [
  { schema: ListSessionsInputSchema, others: listSessions, field: 'sessionId', max: 64 },
  { schema: ListSessionsInputSchema, others: listSessions, field: 'username', max: 255 },
  { schema: ListSessionsInputSchema, others: listSessions, field: 'sourceIp', max: 255 },
  { schema: ListSessionsInputSchema, others: listSessions, field: 'targetDevice', max: 255 },
  { schema: ListSessionsInputSchema, others: listSessions, field: 'targetHost', max: 255 },
  { schema: ListSessionsInputSchema, others: listSessions, field: 'targetAccount', max: 255 },
  { schema: GetSessionMetadataInputSchema, others: {}, field: 'sessionId', max: 64 },
  { schema: ListUsersInputSchema, others: {}, field: 'username', max: 255 },
  { schema: ListUsersInputSchema, others: {}, field: 'email', max: 255 },
  { schema: UserInputSchema, others: {}, field: 'username', max: 255 },
  { schema: ListUserSessionRightsInputSchema, others: {}, field: 'username', max: 255 },
  { schema: ListApprovalsInputSchema, others: {}, field: 'approvalId', max: 64 },
  { schema: ListApprovalsInputSchema, others: {}, field: 'username', max: 255 },
  { schema: ListAuthenticationsInputSchema, others: {}, field: 'username', max: 255 },
  { schema: ListAuthenticationsInputSchema, others: {}, field: 'sourceIp', max: 255 },
  { schema: ListAccountsInputSchema, others: {}, field: 'accountId', max: 64 },
  { schema: ListAccountsInputSchema, others: {}, field: 'accountName', max: 255 },
  { schema: ListAccountsInputSchema, others: {}, field: 'domain', max: 255 },
  { schema: ListAccountsInputSchema, others: {}, field: 'device', max: 255 },
  { schema: KillSessionInputSchema, others: killSession, field: 'sessionId', max: 64 },
  { schema: KillSessionInputSchema, others: killSession, field: 'description', max: 255 },
  { schema: RejectApprovalInputSchema, others: answerApproval, field: 'approvalId', max: 64 },
  { schema: RejectApprovalInputSchema, others: answerApproval, field: 'comment', max: 255 },
  { schema: CancelApprovalInputSchema, others: answerApproval, field: 'approvalId', max: 64 },
  { schema: CancelApprovalInputSchema, others: answerApproval, field: 'comment', max: 255 },
  { schema: RotateAccountCredentialInputSchema, others: rotate, field: 'accountId', max: 64 },
];

describe('WALLIX Bastion input schemas', () => {
  it.each(TEXT_INPUTS)('trims $field and takes 1 to $max characters', (input) => {
    const { schema, others, field, max } = input;
    const longest = 'x'.repeat(max);
    // A YAML block ends with a line break.
    expect(schema.parse({ ...others, [field]: `${longest}\n` })).toMatchObject({
      [field]: longest,
    });
    expect(accepts(schema, { ...others, [field]: `${longest}x` })).toBe(false);
    expect(accepts(schema, { ...others, [field]: '' })).toBe(false);
    expect(accepts(schema, { ...others, [field]: ' \n' })).toBe(false);
  });

  it.each([
    { schema: UserInputSchema, others: {}, field: 'username' },
    { schema: ListUserSessionRightsInputSchema, others: {}, field: 'username' },
    { schema: RotateAccountCredentialInputSchema, others: rotate, field: 'accountId' },
  ])('refuses a $field that would lead to another route', ({ schema, others, field }) => {
    expect(accepts(schema, { ...others, [field]: '.' })).toBe(false);
    expect(accepts(schema, { ...others, [field]: '..\n' })).toBe(false);
    expect(accepts(schema, { ...others, [field]: 'a/../b' })).toBe(true);
  });

  it.each([
    [GetSessionMetadataInputSchema, {}],
    [UserInputSchema, {}],
    [ListUserSessionRightsInputSchema, {}],
    [ListSessionsInputSchema, {}],
    [KillSessionInputSchema, { sessionId: killSession.sessionId }],
    [KillSessionInputSchema, { description: killSession.description }],
    [RejectApprovalInputSchema, { approvalId: answerApproval.approvalId }],
    [RejectApprovalInputSchema, { comment: answerApproval.comment }],
    [CancelApprovalInputSchema, { approvalId: answerApproval.approvalId }],
    [CancelApprovalInputSchema, { comment: answerApproval.comment }],
    [RotateAccountCredentialInputSchema, { accountId: rotate.accountId }],
    [RotateAccountCredentialInputSchema, { credentialType: rotate.credentialType }],
  ])('refuses a call without a required input (%#)', (schema, value) => {
    expect(accepts(schema, value)).toBe(false);
  });

  it.each([
    [ListSessionsInputSchema, listSessions],
    [ListUsersInputSchema, {}],
    [ListApprovalsInputSchema, {}],
    [ListAuthenticationsInputSchema, {}],
    [ListAccountsInputSchema, {}],
  ])('returns 50 results from the first one by default, and 100 at most (%#)', (schema, others) => {
    expect(schema.parse(others)).toEqual({ ...others, limit: 50, offset: 0 });
    expect(accepts(schema, { ...others, limit: 1, offset: 1_000_000 })).toBe(true);
    expect(accepts(schema, { ...others, limit: 100 })).toBe(true);
    // -1 would remove the limit of WALLIX.
    for (const page of [
      { limit: 0 },
      { limit: -1 },
      { limit: 101 },
      { limit: 1.5 },
      { offset: -1 },
      { offset: 1_000_001 },
    ]) {
      expect(accepts(schema, { ...others, ...page })).toBe(false);
    }
  });

  it.each([
    [ListSessionsInputSchema, 'status', ['current', 'closed'], {}],
    [
      ListApprovalsInputSchema,
      'status',
      ['pending', 'accepted', 'rejected', 'cancelled', 'closed'],
      {},
    ],
    [RotateAccountCredentialInputSchema, 'credentialType', ['password', 'ssh_key'], rotate],
  ])('takes only the known values (%#)', (schema, field, values, others) => {
    for (const value of values) {
      expect(accepts(schema, { ...others, [field]: value })).toBe(true);
    }
    expect(accepts(schema, { ...others, [field]: 'other' })).toBe(false);
  });

  it('takes no input that opens an access, reads a secret, or sets one', () => {
    // A misspelled filter would also return the sessions of every user.
    expect(accepts(ListSessionsInputSchema, { ...listSessions, user: 'jdoe' })).toBe(false);
    expect(accepts(ListUsersInputSchema, { password_hash: true })).toBe(false);
    expect(accepts(ListAccountsInputSchema, { passwords: true })).toBe(false);
    expect(accepts(GetSessionMetadataInputSchema, { sessionId: 'a', download: true })).toBe(false);
    expect(accepts(RejectApprovalInputSchema, { ...answerApproval, approved: true })).toBe(false);
    expect(accepts(RotateAccountCredentialInputSchema, { ...rotate, password: 'x' })).toBe(false);
  });
});
