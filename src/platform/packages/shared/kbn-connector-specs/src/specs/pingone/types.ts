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
  ACTION_TYPE_MAX,
  ACTION_TYPE_PATTERN,
  DATE_TIME_MAX,
  GROUP_PAGE_MAX,
  LOOKUP_VALUE_MAX,
  NEXT_LINK_MAX,
  UUID_PATTERN,
} from './constants';

/** A PingOne ID (UUID). The value is trimmed first, then checked. */
const uuidField = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `${what} must not be blank`)
    .max(36)
    .regex(
      UUID_PATTERN,
      `${what} must be a UUID, for example 4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f`
    );

const userIdField = () => uuidField('userId').describe('PingOne user ID (UUID), from getUser.');

const lookupField = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `${what} must not be blank`)
    .max(LOOKUP_VALUE_MAX)
    .describe(
      `Exact ${what} (case as stored in PingOne). Give exactly one of userId, username, email.`
    );

const nextLinkField = (scope: string) =>
  z
    .string()
    .trim()
    .min(1, 'nextLink must not be blank')
    .max(NEXT_LINK_MAX)
    .optional()
    .describe(
      `The next value of a previous call, sent back unchanged to read the following page ${scope}.`
    );

const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})$/;

/** True for an ISO 8601 date-time with a time zone whose date and time exist (no 31 February, no hour 24). */
export const isRealDateTime = (value: string): boolean => {
  const match = ISO_DATE_TIME.exec(value);
  if (!match) return false;
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  if (hour > 23 || minute > 59 || second > 59) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    !Number.isNaN(Date.parse(value))
  );
};

const dateTimeField = (what: string) =>
  z
    .string()
    .trim()
    .max(DATE_TIME_MAX)
    .refine(
      isRealDateTime,
      'Use an ISO 8601 date-time with a time zone and at most three fractional digits (milliseconds), for example 2026-11-01T00:00:00Z'
    )
    .optional()
    .describe(
      `${what}, ISO 8601 with a time zone and at most millisecond precision, for example 2026-11-01T00:00:00Z.`
    );

export const GetUserInputSchema = lazySchema(() =>
  z
    .strictObject({
      userId: uuidField('userId').optional().describe('PingOne user ID (UUID).'),
      username: lookupField('username').optional(),
      email: lookupField('email address').optional(),
    })
    .refine(
      (input) =>
        [input.userId, input.username, input.email].filter((value) => value !== undefined)
          .length === 1,
      { message: 'Give exactly one of userId, username or email' }
    )
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;

export const UserIdInputSchema = lazySchema(() => z.strictObject({ userId: userIdField() }));
export type UserIdInput = z.infer<typeof UserIdInputSchema>;

export const UNLOCK_TYPES = ['password', 'account', 'both'] as const;

export const UnlockUserInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    unlockType: z
      .enum(UNLOCK_TYPES)
      .default('both')
      .describe(
        'password clears a password lockout from failed sign-ons; account clears an account lock; both (default) does password, then account.'
      ),
  })
);
export type UnlockUserInput = z.infer<typeof UnlockUserInputSchema>;

export const GroupMembershipInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    groupId: uuidField('groupId').describe('PingOne group ID (UUID).'),
  })
);
export type GroupMembershipInput = z.infer<typeof GroupMembershipInputSchema>;

export const GetUserGroupsInputSchema = lazySchema(() =>
  z
    .strictObject({
      userId: userIdField(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(GROUP_PAGE_MAX)
        .optional()
        .describe(`Page size, 1-${GROUP_PAGE_MAX}; PingOne may return fewer.`),
      nextLink: nextLinkField("of this user's groups; give it without limit"),
    })
    .refine((input) => !(input.nextLink !== undefined && input.limit !== undefined), {
      message: 'nextLink already carries the page size: give nextLink without limit',
    })
);
export type GetUserGroupsInput = z.infer<typeof GetUserGroupsInputSchema>;

export const ListMfaDevicesInputSchema = lazySchema(() =>
  z
    .strictObject({
      userId: userIdField(),
      limit: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          'Requested page size, a positive integer. PingOne may not apply it, so a page can hold more devices.'
        ),
      nextLink: nextLinkField("of this user's devices; give it without limit"),
    })
    .refine((input) => !(input.nextLink !== undefined && input.limit !== undefined), {
      message: 'nextLink already carries the page size: give nextLink without limit',
    })
);
export type ListMfaDevicesInput = z.infer<typeof ListMfaDevicesInputSchema>;

export const DeleteMfaDeviceInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    deviceId: uuidField('deviceId').describe('MFA device ID (UUID), from listMfaDevices.'),
  })
);
export type DeleteMfaDeviceInput = z.infer<typeof DeleteMfaDeviceInputSchema>;

const AUDIT_FILTERS = ['actorUserId', 'resourceId', 'actionType'] as const;

export const SearchAuditActivitiesInputSchema = lazySchema(() =>
  z
    .strictObject({
      startTime: dateTimeField('Start of the range (inclusive); required unless nextLink is given'),
      endTime: dateTimeField(
        'End of the range (exclusive), after startTime; required unless nextLink is given'
      ),
      actorUserId: uuidField('actorUserId')
        .optional()
        .describe(
          'Only events performed by this user (UUID). At most one of actorUserId, resourceId, actionType.'
        ),
      resourceId: uuidField('resourceId')
        .optional()
        .describe(
          'Only events on this resource, for example a user ID (UUID). At most one of actorUserId, resourceId, actionType.'
        ),
      actionType: z
        .string()
        .trim()
        .min(1, 'actionType must not be blank')
        .max(ACTION_TYPE_MAX)
        .regex(
          ACTION_TYPE_PATTERN,
          'actionType has capital letters, digits, dots and underscores only'
        )
        .optional()
        .describe(
          'Only events of this type, for example USER.ACCESS_ALLOWED or PASSWORD.UNLOCKED. At most one of actorUserId, resourceId, actionType.'
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
          'Requested page size, a positive integer. PingOne may not apply it: a page holds up to 100 activities by default.'
        ),
      nextLink: nextLinkField('of the same search; give it alone'),
    })
    .superRefine((input, refinement) => {
      if (input.nextLink !== undefined) {
        const extra = Object.entries(input).filter(
          ([key, value]) => key !== 'nextLink' && value !== undefined
        );
        if (extra.length > 0) {
          refinement.addIssue({
            code: 'custom',
            message: `nextLink already carries the search: give it alone, without ${extra
              .map(([key]) => key)
              .join(', ')}`,
          });
        }
        return;
      }
      if (input.startTime === undefined || input.endTime === undefined) {
        refinement.addIssue({
          code: 'custom',
          message: 'startTime and endTime are required unless nextLink is given',
        });
        return;
      }
      if (Date.parse(input.endTime) <= Date.parse(input.startTime)) {
        refinement.addIssue({ code: 'custom', message: 'endTime must be after startTime' });
      }
      const filters = AUDIT_FILTERS.filter((key) => input[key] !== undefined);
      if (filters.length > 1) {
        refinement.addIssue({
          code: 'custom',
          message: `Give at most one of actorUserId, resourceId, actionType (PingOne accepts one filter group per search); got ${filters.join(
            ', '
          )}`,
        });
      }
    })
);
export type SearchAuditActivitiesInput = z.infer<typeof SearchAuditActivitiesInputSchema>;
