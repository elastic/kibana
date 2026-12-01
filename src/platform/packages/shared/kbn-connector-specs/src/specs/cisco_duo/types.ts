/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Duo identifiers are alphanumeric strings, typically 20 characters starting
 * with a two-letter prefix (DU for users, DP for phones, DG for groups, etc.).
 * Reject dot segments and encoded separators to prevent path traversal.
 */
const DOT_SEGMENT_RE = /(?:^|\/|\\)\.\.?(?:\/|\\|$)|%2[eE]/;

const duoId = (prefix: string, desc: string) =>
  z
    .string()
    .min(1)
    .max(100)
    .refine((v) => !DOT_SEGMENT_RE.test(v), 'Must not contain dot segments or encoded separators')
    .describe(desc);

const USER_STATUS = ['active', 'bypass', 'disabled', 'locked out'] as const;
const AUTH_FACTOR = ['auto', 'push', 'passcode', 'sms', 'phone'] as const;
const SORT_ORDER = ['ts:asc', 'ts:desc'] as const;

// ---------------------------------------------------------------------------
// User actions
// ---------------------------------------------------------------------------

export const ListUsersInputSchema = lazySchema(() =>
  z
    .object({
      username: z.string().max(256).optional().describe('Filter by exact username.'),
      email: z.string().max(256).optional().describe('Filter by exact email address.'),
      status: z
        .enum(['active', 'bypass', 'disabled', 'locked out', 'pending deletion'])
        .optional()
        .describe('Filter by account status.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(300)
        .optional()
        .describe('Maximum records per page (1-300, default 100).'),
      offset: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Offset of the first record to return for pagination.'),
    })
    .strict()
);
export type ListUsersInput = z.infer<typeof ListUsersInputSchema>;

export const GetUserInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id to retrieve. Obtain via List Users.'),
    })
    .strict()
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;

export const UpdateUserInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id to update. Obtain via List Users.'),
      status: z
        .enum(USER_STATUS)
        .optional()
        .describe(
          'New account status. Use disabled to block access, bypass to allow without MFA, active to restore.'
        ),
      username: z.string().max(256).optional().describe('New username.'),
      email: z.string().max(256).optional().describe('New email address.'),
      realname: z.string().max(256).optional().describe('Full display name.'),
      notes: z.string().max(512).optional().describe('Free-form notes about the user.'),
    })
    .strict()
);
export type UpdateUserInput = z.infer<typeof UpdateUserInputSchema>;

export const DeleteUserInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id to delete permanently. Obtain via List Users.'),
    })
    .strict()
);
export type DeleteUserInput = z.infer<typeof DeleteUserInputSchema>;

// ---------------------------------------------------------------------------
// Authentication logs
// ---------------------------------------------------------------------------

export const GetAuthenticationLogsInputSchema = lazySchema(() =>
  z
    .object({
      mintime: z
        .number()
        .int()
        .describe('Start of time range as a 13-digit Unix timestamp in milliseconds.'),
      maxtime: z
        .number()
        .int()
        .optional()
        .describe('End of time range as a 13-digit Unix timestamp in milliseconds.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('Maximum records per page (1-1000, default 100).'),
      next_offset: z
        .array(z.string().max(256))
        .max(2)
        .optional()
        .describe(
          'Pagination cursor: pass the metadata.next_offset array from the previous response as-is.'
        ),
      sort: z
        .enum(SORT_ORDER)
        .optional()
        .describe('Sort order: ts:asc or ts:desc. Default ts:asc.'),
      users: z.array(z.string().max(100)).max(100).optional().describe('Filter by Duo user_ids.'),
      results: z
        .array(z.string().max(50))
        .max(10)
        .optional()
        .describe('Filter by authentication outcome: allow, deny, fraud.'),
      factors: z
        .array(z.string().max(50))
        .max(20)
        .optional()
        .describe('Filter by authentication factor: push, sms, phone, etc.'),
    })
    .strict()
);
export type GetAuthenticationLogsInput = z.infer<typeof GetAuthenticationLogsInputSchema>;

// ---------------------------------------------------------------------------
// Bypass codes
// ---------------------------------------------------------------------------

export const CreateBypassCodeInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id to create bypass codes for. Obtain via List Users.'),
      count: z
        .number()
        .int()
        .min(1)
        .max(10)
        .optional()
        .describe('Number of bypass codes to generate (1-10, default 10).'),
      valid_secs: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Seconds until codes expire. 0 means never expires (default).'),
      reuse_count: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Number of times each code may be used. 0 = unlimited. Default 1.'),
      preserve_existing: z
        .boolean()
        .optional()
        .describe(
          'If true, existing codes are preserved; if false (default), existing codes are deleted.'
        ),
    })
    .strict()
);
export type CreateBypassCodeInput = z.infer<typeof CreateBypassCodeInputSchema>;

// ---------------------------------------------------------------------------
// Phone actions
// ---------------------------------------------------------------------------

export const ListUserPhonesInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id whose phones to list. Obtain via List Users.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe('Maximum phones per page (1-500, default 100).'),
      offset: z.coerce.number().int().min(0).optional().describe('Offset for pagination.'),
    })
    .strict()
);
export type ListUserPhonesInput = z.infer<typeof ListUserPhonesInputSchema>;

export const DeleteUserPhoneInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id. Obtain via List Users.'),
      phone_id: duoId('DP', 'The phone_id to disassociate. Obtain via List User Phones.'),
    })
    .strict()
);
export type DeleteUserPhoneInput = z.infer<typeof DeleteUserPhoneInputSchema>;

export const GetPhoneInputSchema = lazySchema(() =>
  z
    .object({
      phone_id: duoId('DP', 'The Duo phone_id to retrieve. Obtain via List User Phones.'),
    })
    .strict()
);
export type GetPhoneInput = z.infer<typeof GetPhoneInputSchema>;

// ---------------------------------------------------------------------------
// Group actions
// ---------------------------------------------------------------------------

export const AddUserToGroupInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id. Obtain via List Users.'),
      group_id: duoId('DG', 'The group_id to add the user to. Obtain via List Groups.'),
    })
    .strict()
);
export type AddUserToGroupInput = z.infer<typeof AddUserToGroupInputSchema>;

export const RemoveUserFromGroupInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id. Obtain via List Users.'),
      group_id: duoId('DG', 'The group_id to remove. Obtain via List Groups.'),
    })
    .strict()
);
export type RemoveUserFromGroupInput = z.infer<typeof RemoveUserFromGroupInputSchema>;

export const ListGroupsInputSchema = lazySchema(() =>
  z
    .object({
      limit: z
        .number()
        .int()
        .min(1)
        .max(300)
        .optional()
        .describe('Maximum groups per page (1-300, default 100).'),
      offset: z.coerce.number().int().min(0).optional().describe('Offset for pagination.'),
    })
    .strict()
);
export type ListGroupsInput = z.infer<typeof ListGroupsInputSchema>;

export const ListUserGroupsInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id whose groups to list. Obtain via List Users.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe('Maximum groups per page (1-500, default 100).'),
      offset: z.coerce.number().int().min(0).optional().describe('Offset for pagination.'),
    })
    .strict()
);
export type ListUserGroupsInput = z.infer<typeof ListUserGroupsInputSchema>;

// ---------------------------------------------------------------------------
// Admin logs
// ---------------------------------------------------------------------------

export const GetAdministratorLogsInputSchema = lazySchema(() =>
  z
    .object({
      mintime: z
        .number()
        .int()
        .describe('Start of time range as a 13-digit Unix timestamp in milliseconds.'),
      maxtime: z
        .number()
        .int()
        .optional()
        .describe('End of time range as a 13-digit Unix timestamp in milliseconds.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('Maximum records per page (1-1000, default 100).'),
      next_offset: z
        .array(z.string().max(256))
        .max(2)
        .optional()
        .describe(
          'Pagination cursor: pass the metadata.next_offset array from the previous response as-is.'
        ),
      sort: z
        .enum(SORT_ORDER)
        .optional()
        .describe('Sort order: ts:asc or ts:desc. Default ts:asc.'),
    })
    .strict()
);
export type GetAdministratorLogsInput = z.infer<typeof GetAdministratorLogsInputSchema>;

// ---------------------------------------------------------------------------
// Auth API actions (authenticate, preauth)
// ---------------------------------------------------------------------------

export const AuthenticateInputSchema = lazySchema(() =>
  z
    .object({
      username: z
        .string()
        .max(256)
        .optional()
        .describe('Username to authenticate. Either username or user_id is required.'),
      user_id: z
        .string()
        .max(100)
        .optional()
        .describe('Duo user_id to authenticate. Either username or user_id is required.'),
      factor: z
        .enum(AUTH_FACTOR)
        .describe('Authentication method: auto, push, passcode, sms, phone.'),
      device: z
        .string()
        .max(256)
        .optional()
        .describe("Device ID or 'auto'. Required for push, sms, phone factors."),
      passcode: z
        .string()
        .max(100)
        .optional()
        .describe(
          'Required when factor is passcode. The OTP or bypass code. This value is saved with the step.'
        ),
      ipaddr: z.string().max(45).optional().describe("User's IP address for policy evaluation."),
    })
    .strict()
    .refine((d) => d.username || d.user_id, {
      message: 'Either username or user_id is required for authentication.',
      path: ['username'],
    })
    .refine((d) => d.factor !== 'passcode' || Boolean(d.passcode), {
      message: 'passcode is required when factor is passcode.',
      path: ['passcode'],
    })
);
export type AuthenticateInput = z.infer<typeof AuthenticateInputSchema>;

export const PreauthUserInputSchema = lazySchema(() =>
  z
    .object({
      username: z
        .string()
        .max(256)
        .optional()
        .describe('Username to check. Either username or user_id is required.'),
      user_id: z
        .string()
        .max(100)
        .optional()
        .describe('Duo user_id to check. Either username or user_id is required.'),
      ipaddr: z.string().max(45).optional().describe("User's IP address for policy evaluation."),
      trusted_device_token: z
        .string()
        .max(512)
        .optional()
        .describe(
          'Token from a previous authentication to bypass 2FA per remembered-device policy.'
        ),
    })
    .strict()
    .refine((d) => d.username || d.user_id, {
      message: 'Either username or user_id is required for pre-authentication.',
      path: ['username'],
    })
);
export type PreauthUserInput = z.infer<typeof PreauthUserInputSchema>;

// ---------------------------------------------------------------------------
// Telephony logs
// ---------------------------------------------------------------------------

export const GetTelephonyLogsInputSchema = lazySchema(() =>
  z
    .object({
      mintime: z
        .number()
        .int()
        .describe('Start of time range as a 13-digit Unix timestamp in milliseconds.'),
      maxtime: z
        .number()
        .int()
        .optional()
        .describe('End of time range as a 13-digit Unix timestamp in milliseconds.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe('Maximum records per page (1-1000, default 100).'),
      next_offset: z
        .array(z.string().max(256))
        .max(2)
        .optional()
        .describe(
          'Pagination cursor: pass the metadata.next_offset array from the previous response as-is.'
        ),
      sort: z
        .enum(SORT_ORDER)
        .optional()
        .describe('Sort order: ts:asc or ts:desc. Default ts:asc.'),
    })
    .strict()
);
export type GetTelephonyLogsInput = z.infer<typeof GetTelephonyLogsInputSchema>;

// ---------------------------------------------------------------------------
// Tokens
// ---------------------------------------------------------------------------

export const ListUserTokensInputSchema = lazySchema(() =>
  z
    .object({
      user_id: duoId('DU', 'The Duo user_id whose tokens to list. Obtain via List Users.'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe('Maximum tokens per page (1-500, default 100).'),
      offset: z.coerce.number().int().min(0).optional().describe('Offset for pagination.'),
    })
    .strict()
);
export type ListUserTokensInput = z.infer<typeof ListUserTokensInputSchema>;
