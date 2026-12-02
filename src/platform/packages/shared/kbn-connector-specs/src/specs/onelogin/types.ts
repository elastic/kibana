/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

// https://developers.onelogin.com/api-docs/2/users/list-users: "limit ... maximum 50".
export const MAX_USERS_PAGE_SIZE = 50;
// https://developers.onelogin.com/api-docs/2/events/list-events: "limit ... maximum 100".
export const MAX_EVENTS_PAGE_SIZE = 100;
// The events page documents no cap on event_type_id; 100 ids keeps the query string short.
export const MAX_EVENT_TYPE_IDS = 100;
// https://developers.onelogin.com/api-docs/2/events/list-events: since and until at most a year apart.
export const MAX_EVENTS_WINDOW_DAYS = 365;
// OneLogin states no upper bound for locked_until (minutes); one year is the connector's own cap.
export const MAX_LOCK_MINUTES = 525_600;
// Email addresses are at most 320 characters (RFC 3696 erratum 1690).
const MAX_EMAIL_LENGTH = 320;
const MAX_USERNAME_LENGTH = 255;
const MAX_USER_IDS_LENGTH = 2000;
const MAX_CURSOR_LENGTH = 2048;
// OneLogin documents no maximum password length; 256 is above any realistic policy.
const MAX_PASSWORD_LENGTH = 256;

/** OneLogin account status codes (https://developers.onelogin.com/api-docs/2/users/user-resource). */
export const USER_STATUS_CODES = [0, 1, 2, 3, 4, 5, 7, 8] as const;

const CommaSeparatedIdsPattern = /^\d+(,\d+)*$/;

const UserIdSchema = lazySchema(() =>
  z
    .number()
    .int()
    .min(1)
    .max(Number.MAX_SAFE_INTEGER)
    .describe('Numeric OneLogin user id, for example 12345678. Use listUsers to find it by email.')
);

// The longest ISO 8601 form (nanoseconds plus a +hh:mm offset) is 35 characters.
const IsoDateTimeSchema = lazySchema(() => z.iso.datetime({ offset: true }).max(40));

export const GetUserInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
  })
);
export type GetUserInput = z.infer<typeof GetUserInputSchema>;

export const ListUsersInputSchema = lazySchema(() =>
  z.object({
    email: z
      .string()
      .min(1)
      .max(MAX_EMAIL_LENGTH)
      .optional()
      .describe(
        'Email address to match exactly, for example jane@example.com. Use * as a wildcard, for example jane*.'
      ),
    username: z
      .string()
      .min(1)
      .max(MAX_USERNAME_LENGTH)
      .optional()
      .describe('Username to match exactly.'),
    userIds: z
      .string()
      .max(MAX_USER_IDS_LENGTH)
      .regex(CommaSeparatedIdsPattern, 'userIds must be comma-separated numeric ids, e.g. 1,2,3')
      .optional()
      .describe('Comma-separated numeric user ids without spaces, for example 12345678,23456789.'),
    status: z
      .literal(USER_STATUS_CODES)
      .optional()
      .describe(
        'Keep only users with this account status: 0 Unactivated, 1 Active, 2 Suspended, 3 Locked, 4 Password expired, 5 Awaiting password reset, 7 Password pending, 8 Security questions required. Applied to each returned page, so a page can be short while nextCursor still points to more.'
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_USERS_PAGE_SIZE)
      .optional()
      .describe(`Users per page, 1 to ${MAX_USERS_PAGE_SIZE}.`),
    cursor: z
      .string()
      .min(1)
      .max(MAX_CURSOR_LENGTH)
      .optional()
      .describe('nextCursor from the previous page. Keep the other filters unchanged.'),
  })
);
export type ListUsersInput = z.infer<typeof ListUsersInputSchema>;

export const GetUserAppsInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
    ignoreVisibility: z
      .boolean()
      .optional()
      .describe("true also returns apps hidden from the user's portal. Defaults to false."),
  })
);
export type GetUserAppsInput = z.infer<typeof GetUserAppsInputSchema>;

export const GetUserRolesInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
  })
);
export type GetUserRolesInput = z.infer<typeof GetUserRolesInputSchema>;

export const GetEventsInputSchema = lazySchema(() =>
  z
    .object({
      userId: z
        .number()
        .int()
        .min(1)
        .max(Number.MAX_SAFE_INTEGER)
        .optional()
        .describe('Only events where this numeric user id was acted upon.'),
      eventTypeId: z
        .string()
        .max(1100)
        .regex(
          CommaSeparatedIdsPattern,
          'eventTypeId must be comma-separated numeric ids, e.g. 5,13'
        )
        .refine((value) => value.split(',').length <= MAX_EVENT_TYPE_IDS, {
          message: `eventTypeId accepts at most ${MAX_EVENT_TYPE_IDS} ids`,
        })
        .optional()
        .describe(
          `Comma-separated OneLogin event type ids, at most ${MAX_EVENT_TYPE_IDS}, for example 5,13 (5 = user logged in, 13 = user created).`
        ),
      since: IsoDateTimeSchema.optional().describe(
        'Start of the time window (inclusive), ISO 8601 with a time zone, for example 2026-01-31T00:00:00Z.'
      ),
      until: IsoDateTimeSchema.optional().describe(
        `End of the time window, ISO 8601 with a time zone. At most ${MAX_EVENTS_WINDOW_DAYS} days after since.`
      ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_EVENTS_PAGE_SIZE)
        .optional()
        .describe(`Events per page, 1 to ${MAX_EVENTS_PAGE_SIZE}. Defaults to 50.`),
      afterCursor: z
        .string()
        .min(1)
        .max(MAX_CURSOR_LENGTH)
        .optional()
        .describe(
          'pagination.next_cursor from the previous page. Keep the other filters unchanged.'
        ),
    })
    .superRefine((input, refineCtx) => {
      if (input.since === undefined || input.until === undefined) {
        return;
      }
      const since = Date.parse(input.since);
      const until = Date.parse(input.until);
      if (since >= until) {
        refineCtx.addIssue({
          code: 'custom',
          path: ['until'],
          message: 'until must be later than since',
        });
      } else if (until - since > MAX_EVENTS_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
        refineCtx.addIssue({
          code: 'custom',
          path: ['until'],
          message: `since and until must be at most ${MAX_EVENTS_WINDOW_DAYS} days apart`,
        });
      }
    })
);
export type GetEventsInput = z.infer<typeof GetEventsInputSchema>;

export const LockUserInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
    lockedUntil: z
      .number()
      .int()
      .min(0)
      .max(MAX_LOCK_MINUTES)
      .describe(
        "Minutes to lock the account, 0 to 525600. 0 uses the lock period of the user's OneLogin policy; with no policy period the account stays locked until it is unlocked with unlockUser. A value below the policy's period is rejected."
      ),
  })
);
export type LockUserInput = z.infer<typeof LockUserInputSchema>;

export const UnlockUserInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
  })
);
export type UnlockUserInput = z.infer<typeof UnlockUserInputSchema>;

export const LogUserOutInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
  })
);
export type LogUserOutInput = z.infer<typeof LogUserOutInputSchema>;

export const SetPasswordCleartextInputSchema = lazySchema(() =>
  z
    .object({
      userId: UserIdSchema,
      password: z
        .string()
        .min(1)
        .max(MAX_PASSWORD_LENGTH)
        .describe(
          "The new password. It must meet the user's OneLogin password policy. It is saved with the workflow step or the API call, like every action input."
        ),
      passwordConfirmation: z
        .string()
        .min(1)
        .max(MAX_PASSWORD_LENGTH)
        .describe('The new password again. Must equal password.'),
    })
    // The message must never echo either value.
    .refine((input) => input.password === input.passwordConfirmation, {
      path: ['passwordConfirmation'],
      message: 'passwordConfirmation does not match password',
    })
);
export type SetPasswordCleartextInput = z.infer<typeof SetPasswordCleartextInputSchema>;

export const DeleteUserInputSchema = lazySchema(() =>
  z.object({
    userId: UserIdSchema,
  })
);
export type DeleteUserInput = z.infer<typeof DeleteUserInputSchema>;
