/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { PAGE_SIZE_MAX } from './constants';

const uuidField = () => z.uuid().max(36);

const userIdField = () => uuidField().describe('PingOne user ID (UUID), from getUser.');

const lookupField = (what: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(256)
    .describe(
      `Exact ${what} (case as stored in PingOne). Give exactly one of userId, username, email.`
    );

const nextLinkField = (scope: string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .optional()
    .describe(
      `The next value of a previous call, sent back unchanged to read the following page ${scope}.`
    );

const limitField = (description: string) =>
  z.number().int().min(1).max(PAGE_SIZE_MAX).optional().describe(description);

const dateTimeField = (what: string) =>
  z.iso
    .datetime({ offset: true })
    .max(40)
    .optional()
    .describe(`${what}, ISO 8601 with a time zone, for example 2026-11-01T00:00:00Z.`);

export const GetUserInputSchema = lazySchema(() =>
  z
    .strictObject({
      userId: uuidField().optional().describe('PingOne user ID (UUID).'),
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

export const UnlockUserInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    unlockType: z
      .enum(['password', 'account', 'both'])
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
    groupId: uuidField().describe('PingOne group ID (UUID).'),
  })
);
export type GroupMembershipInput = z.infer<typeof GroupMembershipInputSchema>;

export const GetUserGroupsInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    limit: limitField(`Page size, 1-${PAGE_SIZE_MAX}; PingOne may return fewer.`),
    nextLink: nextLinkField("of this user's groups; give it without limit"),
  })
);
export type GetUserGroupsInput = z.infer<typeof GetUserGroupsInputSchema>;

export const ListMfaDevicesInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    limit: limitField(
      `Requested page size, 1-${PAGE_SIZE_MAX}. PingOne may not apply it, so a page can hold more devices.`
    ),
    nextLink: nextLinkField("of this user's devices; give it without limit"),
  })
);
export type ListMfaDevicesInput = z.infer<typeof ListMfaDevicesInputSchema>;

export const DeleteMfaDeviceInputSchema = lazySchema(() =>
  z.strictObject({
    userId: userIdField(),
    deviceId: uuidField().describe('MFA device ID (UUID), from listMfaDevices.'),
  })
);
export type DeleteMfaDeviceInput = z.infer<typeof DeleteMfaDeviceInputSchema>;

export const SearchAuditActivitiesInputSchema = lazySchema(() =>
  z
    .strictObject({
      startTime: dateTimeField('Start of the range (inclusive); required unless nextLink is given'),
      endTime: dateTimeField(
        'End of the range (exclusive), after startTime; required unless nextLink is given'
      ),
      actorUserId: uuidField()
        .optional()
        .describe(
          'Only events performed by this user (UUID). At most one of actorUserId, resourceId, actionType.'
        ),
      resourceId: uuidField()
        .optional()
        .describe(
          'Only events on this resource, for example a user ID (UUID). At most one of actorUserId, resourceId, actionType.'
        ),
      actionType: z
        .string()
        .trim()
        .min(1)
        .max(100)
        .optional()
        .describe(
          'Only events of this type, for example USER.ACCESS_ALLOWED or PASSWORD.UNLOCKED. At most one of actorUserId, resourceId, actionType.'
        ),
      limit: limitField(
        `Requested page size, 1-${PAGE_SIZE_MAX}. PingOne may not apply it: a page holds up to 100 activities by default.`
      ),
      nextLink: nextLinkField('of the same search; give it alone'),
    })
    .superRefine((input, refinement) => {
      if (input.nextLink !== undefined) return;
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
      const filters = [input.actorUserId, input.resourceId, input.actionType].filter(
        (value) => value !== undefined
      );
      if (filters.length > 1) {
        refinement.addIssue({
          code: 'custom',
          message: 'Give at most one of actorUserId, resourceId, actionType',
        });
      }
    })
);
export type SearchAuditActivitiesInput = z.infer<typeof SearchAuditActivitiesInputSchema>;
