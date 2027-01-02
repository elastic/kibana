/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// WALLIX publishes no length for these values, so these limits are ours.
const MAX_TEXT_LENGTH = 255;
const MAX_ID_LENGTH = 64;
// WALLIX returns 100 results by default, and an administrator can change that number.
const MAX_LIMIT = 100;
const DEFAULT_LIMIT = 50;
const MAX_OFFSET = 1_000_000;

// The two formats of WALLIX. Before Bastion 12.1, a date that is not valid gives an HTTP 500 error.
const DATE_PATTERN =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])( ([01]\d|2[0-3]):[0-5]\d:[0-5]\d)?$/;
const MAX_DATE_LENGTH = 'yyyy-mm-dd hh:mm:ss'.length;

// Trimmed, because a YAML block ends with a line break.
const text = (description: string, maxLength = MAX_TEXT_LENGTH) =>
  z.string().trim().min(1).max(maxLength).describe(description);

const id = (description: string) => text(description, MAX_ID_LENGTH);

const filter = (description: string) =>
  text(
    `${description} WALLIX Bastion can also return values that contain this text, so compare before you act.`
  ).optional();

// WALLIX ignores case at sign-in, but a search can be case-sensitive.
const usernameFilter = (description: string) =>
  filter(
    `${description} Write it as WALLIX Bastion shows it. With other uppercase or lowercase letters, the list can be empty.`
  );

/** A value that goes into the path of a request, where `.` and `..` would lead to another route. */
const pathText = (description: string, maxLength = MAX_TEXT_LENGTH) =>
  text(description, maxLength)
    .refine((value) => value !== '.' && value !== '..', { message: 'Must not be . or ..' })
    .describe(description);

const date = (description: string) =>
  z
    .string()
    .trim()
    .max(MAX_DATE_LENGTH)
    .regex(DATE_PATTERN, { message: 'Use yyyy-mm-dd or yyyy-mm-dd hh:mm:ss.' })
    .optional()
    .describe(
      `${description}, as yyyy-mm-dd or yyyy-mm-dd hh:mm:ss, in the time zone that the Bastion uses. To cover a whole day, use 00:00:00 in fromDate and 23:59:59 in toDate.`
    );

const page = () => ({
  limit: z
    .int()
    .min(1)
    .max(MAX_LIMIT)
    .default(DEFAULT_LIMIT)
    .describe(
      `Maximum number of results in one page, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT}). When a page is full, there can be more.`
    ),
  offset: z
    .int()
    .min(0)
    .max(MAX_OFFSET)
    .default(0)
    .describe('Number of results to skip. Increase it by limit to get the next page.'),
});

export const ListSessionsInputSchema = lazySchema(() =>
  z
    .object({
      status: z
        .enum(['current', 'closed'])
        .describe('"current" for the sessions open now, "closed" for the sessions that ended.'),
      sessionId: id('Return only this session. Set status to match its state.').optional(),
      username: usernameFilter('Name of the Bastion user who opened the session.'),
      sourceIp: filter('IP address that the user connects from.'),
      targetDevice: filter('Name of the target device in WALLIX Bastion, not its IP address.'),
      targetHost: filter('Host name or IP address of the target.'),
      targetAccount: filter('Name of the account used on the target.'),
      fromDate: date('Earliest start of the session'),
      toDate: date('Latest start of the session'),
      ...page(),
    })
    .strict()
);
export type ListSessionsInput = z.infer<typeof ListSessionsInputSchema>;

export const GetSessionMetadataInputSchema = lazySchema(() =>
  z.object({ sessionId: id('The id of the session in listSessions.') }).strict()
);
export type GetSessionMetadataInput = z.infer<typeof GetSessionMetadataInputSchema>;

export const KillSessionInputSchema = lazySchema(() =>
  z
    .object({
      sessionId: id('The id of an open session in listSessions.'),
      description: text(
        'Reason to record on the session. It becomes the description of the session and can replace an existing one.'
      ),
    })
    .strict()
);
export type KillSessionInput = z.infer<typeof KillSessionInputSchema>;

export const ListUsersInputSchema = lazySchema(() =>
  z
    .object({
      username: usernameFilter('Name of the user.'),
      email: filter('Email address of the user.'),
      ...page(),
    })
    .strict()
);
export type ListUsersInput = z.infer<typeof ListUsersInputSchema>;

/** The input of the actions that need one local user only. */
export const UserInputSchema = lazySchema(() =>
  z.object({ username: pathText('Name of the user, as in user_name of listUsers.') }).strict()
);
export type UserInput = z.infer<typeof UserInputSchema>;

export const ListUserSessionRightsInputSchema = lazySchema(() =>
  z
    .object({
      username: pathText(
        'Name of the user, as in username of listSessions. Before Bastion 12.5, the rights of an LDAP or Active Directory user can be missing.'
      ),
    })
    .strict()
);
export type ListUserSessionRightsInput = z.infer<typeof ListUserSessionRightsInputSchema>;

export const ListAuthenticationsInputSchema = lazySchema(() =>
  z
    .object({
      username: usernameFilter('Name of the user who signed in.'),
      sourceIp: filter('IP address that the user signed in from.'),
      fromDate: date('Earliest sign-in'),
      toDate: date('Latest sign-in'),
      ...page(),
    })
    .strict()
);
export type ListAuthenticationsInput = z.infer<typeof ListAuthenticationsInputSchema>;

export const ListApprovalsInputSchema = lazySchema(() =>
  z
    .object({
      approvalId: id('Return only this request: its id, or approval.id of a session.').optional(),
      username: usernameFilter('Name of the user who asked for the access.'),
      status: z
        .enum(['pending', 'accepted', 'rejected', 'cancelled', 'closed'])
        .optional()
        // Agent Builder shows an agent the description of an input, not the values it accepts.
        .describe('State of the request: pending, accepted, rejected, cancelled, or closed.'),
      ...page(),
    })
    .strict()
);
export type ListApprovalsInput = z.infer<typeof ListApprovalsInputSchema>;

const approvalId = () => id('The id of the request in listApprovals, or approval.id of a session.');

export const RejectApprovalInputSchema = lazySchema(() =>
  z
    .object({
      approvalId: approvalId(),
      comment: text(
        'Comment to record on the request. WALLIX Bastion sends it to the user, so do not mention an investigation.'
      ),
    })
    .strict()
);
export type RejectApprovalInput = z.infer<typeof RejectApprovalInputSchema>;

export const CancelApprovalInputSchema = lazySchema(() =>
  z
    .object({
      approvalId: approvalId(),
      comment: text(
        'Comment to record on the request. The user may be able to read it, so do not mention an investigation.'
      ),
    })
    .strict()
);
export type CancelApprovalInput = z.infer<typeof CancelApprovalInputSchema>;

export const ListAccountsInputSchema = lazySchema(() =>
  z
    .object({
      accountId: id('Return only the account with this id.').optional(),
      accountName: filter('Name of the account.'),
      domain: filter(
        'Name of the domain of the account, as in target_account_domain of a session.'
      ),
      device: filter('Name of the device in WALLIX Bastion, not its IP address.'),
      ...page(),
    })
    .strict()
);
export type ListAccountsInput = z.infer<typeof ListAccountsInputSchema>;

export const RotateAccountCredentialInputSchema = lazySchema(() =>
  z
    .object({
      accountId: pathText('The id of the account in listAccounts.', MAX_ID_LENGTH),
      credentialType: z
        .enum(['password', 'ssh_key'])
        .describe('Credential to replace with a generated one: password or ssh_key.'),
    })
    .strict()
);
export type RotateAccountCredentialInput = z.infer<typeof RotateAccountCredentialInputSchema>;
